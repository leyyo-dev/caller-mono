import { randomBytes } from 'node:crypto';
import {
  asl,
  backgroundWork,
  CommonConfig,
  config,
  DeveloperError,
  lifecycleExtensions,
  logger,
  testResets,
  token,
  type HandlerContext,
  type StopWork,
} from '@leyyo/core';
import { caller, CallerSettings, sessionChanges } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerSessionConfig } from './config/session.config.ts';
import { sessionStores, type SessionRecord, type SessionStore } from './store.ts';

/** The session of the running call. */
export interface Session {
  /** The session id; a new one after `regenerate()`. */
  readonly id: string;
  /** The session was made in this call (the request brought none, or an ended one). */
  readonly isNew: boolean;
  /**
   * When the session was made (milliseconds since the epoch); it ends `maxLifetimeMs` after it
   * however often it is used. `regenerate()` keeps it.
   */
  readonly createdAt: number;
  /** A value of the session. */
  get(key: string): unknown;
  /** Sets a value; the session is written at the end of the call. */
  set(key: string, value: unknown): void;
  /** Removes a value. */
  delete(key: string): void;
  /** Every value. */
  readonly values: Readonly<Record<string, unknown>>;
  /**
   * A new id for the same values, e.g. right after a sign-in (session fixation). The CSRF token of
   * `@leyyo/caller-csrf` is renewed for the new id on its own (`sessionChanges`).
   */
  regenerate(): void;
  /**
   * Ends the session: forgotten by the store and the cookie deleted at the end of the call. The
   * CSRF token of `@leyyo/caller-csrf` is renewed, unbound, on its own (`sessionChanges`).
   */
  destroy(): void;
}

const log = logger.named('leyyo.caller.Sessions');

/** The session of a call, kept in its handler context by the middleware. */
export const HTTP_SESSION = token<Session>('leyyo.caller.HttpSession');

/** The id this package wrote into `caller.sessionId` in the call; another value is a token's. */
const OWN_CALLER_ID = token<string | undefined>('leyyo.caller.SessionCallerId');

/**
 * The record `identify` read for the cookie's id, so `load` in the same call does not read it
 * again; `record` is `undefined` when the store had none.
 */
const IDENTIFIED = token<{ readonly id: string; readonly record: SessionRecord | undefined }>(
  'leyyo.caller.SessionIdentified',
);

/**
 * A session read in a call, for the middleware that writes it at the end.
 * @internal
 */
interface SessionState {
  readonly session: SessionImpl;
  readonly loadedId: string | undefined;
}

class SessionImpl implements Session {
  private _isChanged = false;
  private _isDestroyed = false;
  /**
   * Whether the id is in `caller.sessionId`: a loaded session from the start, a new one from its
   * first value (only then is it going to be stored) or from `regenerate()` on.
   */
  private _isPublished: boolean;

  constructor(
    private _id: string,
    readonly isNew: boolean,
    readonly createdAt: number,
    private readonly _values: Record<string, unknown>,
    /**
     * Told the id the call has from now on: a new one, or `undefined` after `destroy()`;
     * `isChange` is false when a new session only became one to store.
     */
    private readonly _onId: (id: string | undefined, isChange: boolean) => void,
  ) {
    this._isPublished = !isNew;
  }

  get id(): string {
    return this._id;
  }

  get values(): Readonly<Record<string, unknown>> {
    return { ...this._values };
  }

  get isChanged(): boolean {
    return this._isChanged;
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  get(key: string): unknown {
    return this._values[key];
  }

  set(key: string, value: unknown): void {
    this._values[key] = value;
    this._isChanged = true;
    if (!this._isPublished && !this._isDestroyed) {
      // A new session is stored only with a value: its id is the caller's from now on.
      this._isPublished = true;
      this._onId(this._id, false);
    }
  }

  delete(key: string): void {
    if (Object.hasOwn(this._values, key)) {
      Reflect.deleteProperty(this._values, key);
      this._isChanged = true;
    }
  }

  regenerate(): void {
    // A step of the application (a sign-in), never of the client: the new id is published.
    this._id = newId();
    this._isChanged = true;
    this._isPublished = true;
    this._onId(this._id, true);
  }

  destroy(): void {
    this._isDestroyed = true;
    this._onId(undefined, true);
  }
}

/** A session id: 24 random bytes, unguessable without signing. */
function newId(): string {
  return randomBytes(24).toString('base64url');
}

/** Sessions of HTTP calls: the store they are kept in and the session of a call. */
export interface Sessions {
  /** Settings in code, over `CALLER_SESSION_*`. */
  readonly settings: CallerSettings<CallerSessionConfig>;
  /**
   * The store sessions are kept in; the memory of the process until it is called (at most
   * `maxRecords` sessions, warned about once outside a local run).
   */
  useStore(store: SessionStore): void;
  /**
   * Stops the sweep of ended sessions; it does not start again. The lifecycle calls it after the
   * drain of the application, so no sweep runs on a store closed at shutdown. Its timer is
   * `unref`'d, so it never keeps the process alive without this call either.
   */
  close(): void;
  /**
   * The session of the call of `ctx`.
   * @throws {DeveloperError} `leyyo.caller.session.off` when the middleware is not on the route.
   */
  of(ctx: HandlerContext): Session;
  /**
   * Writes the id of the request's session cookie (signed when there are cookie secrets) into
   * `caller.sessionId`, before the checks run (`@CallerSessionId()`), so `@CallerCsrf()` binds its
   * token to it and `@RateLimit({ by: 'session' })` counts it. Only the id of a session the store
   * has and that has not ended is written: an id the client made up (or one of an ended session)
   * leaves the field empty, so it never gets a counter of its own. The record read is kept for
   * `load` in the same call. A session id a token set (`@leyyo/security-jwt`) is never replaced.
   * Times come from the store's clock when it has one (`SessionStore.now`).
   * @throws {DeveloperError} `leyyo.caller.session.cookie-off` with `CALLER_COOKIE=off`.
   * @internal
   */
  identify(ctx: HandlerContext): Promise<void>;
  /**
   * Reads the session of the call from its cookie and the store (a new one when there is none);
   * an ended session it meets is deleted from the store. The id of a stored session goes into
   * `caller.sessionId` (also after `regenerate()`; cleared after `destroy()`), unless a token set
   * it; the id of a new session only once a value is set into it, since only then is it stored, so
   * a call without a session cookie never counts a fresh random id (`by: 'session'` of
   * `@leyyo/caller-limit` falls back to the IP).
   * @throws {DeveloperError} `leyyo.caller.session.cookie-off` with `CALLER_COOKIE=off`.
   * @internal
   */
  load(ctx: HandlerContext): Promise<SessionState | undefined>;
  /**
   * Writes the session at the end of a call that succeeded: the store and the cookie. A session
   * the call loaded is only updated while it is still in the store (`SessionStore.update`), so a
   * session ended by another call meanwhile stays ended.
   * @internal
   */
  save(ctx: HandlerContext, state: SessionState): Promise<void>;
  /** Back to the memory store, the sweep stopped. Only for tests. */
  $testReset(): void;
}

class SessionsImpl implements Sessions {
  readonly settings = new CallerSettings(CallerSessionConfig);
  /** Made on first use, with `maxRecords` of the settings then. */
  private _store: SessionStore | undefined;
  private _stopSweeps: StopWork | undefined;
  private _isSweeping = false;
  private _isClosed = false;
  private _hasWarnedLocal = false;

  useStore(store: SessionStore): void {
    this._store = store;
  }

  close(): void {
    this._isClosed = true;
    this._stopSweep();
  }

  of(ctx: HandlerContext): Session {
    const session = ctx.find(HTTP_SESSION);
    if (session === undefined) {
      throw new DeveloperError(
        'leyyo.caller.session.off',
        'This call has no session; put @CallerSession() on the route or use it for every call',
        {
          hint: 'The session middleware loads the session of a call and keeps it in the call; sessions.of(ctx) reads it there, so the middleware must run before the handler.',
          fix: 'Put @CallerSession() on the route (or its controller), or run it for every call: pipeline.use(registry.get(CallerSession)).',
        },
      );
    }
    return session;
  }

  async identify(ctx: HandlerContext): Promise<void> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const id = this._cookieId(ctx, settings.cookieName);
    if (id === undefined) {
      return;
    }
    const store = this._storeOf(settings);
    const record = await store.get(id);
    ctx.setLocal(IDENTIFIED, { id, record });
    if (record !== undefined && this._isAlive(record, settings, await this._now(store))) {
      this._publish(ctx, id);
    }
  }

  async load(ctx: HandlerContext): Promise<SessionState | undefined> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return undefined;
    }
    const store = this._storeOf(settings);
    const id = this._cookieId(ctx, settings.cookieName);
    const identified = ctx.find(IDENTIFIED);
    const record =
      id === undefined
        ? undefined
        : identified?.id === id
          ? identified.record
          : await store.get(id);
    const now = await this._now(store);
    const isAlive = this._isAlive(record, settings, now);
    if (id !== undefined && record !== undefined && !isAlive) {
      // An ended session is deleted when it is met too, not only by the sweep.
      await store.destroy(id);
    }
    const onId = (next: string | undefined, isChange: boolean): void => {
      this._publish(ctx, next);
      if (isChange) {
        // After caller.sessionId moved: a listener (the CSRF token) binds to the new id.
        sessionChanges.notify(ctx, { sessionId: next });
      }
    };
    const session =
      id !== undefined && record !== undefined && isAlive
        ? new SessionImpl(id, false, record.createdAt ?? now, { ...record.data }, onId)
        : new SessionImpl(newId(), true, now, {}, onId);
    ctx.setLocal(HTTP_SESSION, session);
    if (!session.isNew) {
      this._publish(ctx, session.id);
    }
    return { session, loadedId: isAlive ? id : undefined };
  }

  async save(ctx: HandlerContext, state: SessionState): Promise<void> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const store = this._storeOf(settings);
    const { session, loadedId } = state;
    if (session.isDestroyed) {
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
      }
      cookieJar.clear(ctx, settings.cookieName);
      return;
    }
    const hasValues = Object.keys(session.values).length > 0;
    if (!session.isChanged && !(settings.isRolling && loadedId !== undefined)) {
      return;
    }
    if (session.isNew && !hasValues) {
      // An empty new session is never stored: no cookie for calls that keep nothing.
      return;
    }
    const now = await this._now(store);
    const expiresAt = this._expiresAt(session.createdAt, settings, now);
    if (expiresAt <= now) {
      // Past its absolute lifetime while the call ran: never written again.
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
      }
      cookieJar.clear(ctx, settings.cookieName);
      return;
    }
    const record = { data: session.values, expiresAt, createdAt: session.createdAt };
    if (loadedId !== undefined && loadedId === session.id) {
      // The session the call loaded is only updated, never made again: a call that ends it (a
      // logout) at the same time wins, and a slower call cannot bring it back.
      if (!(await store.update(session.id, record))) {
        return;
      }
    } else {
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
      }
      await store.set(session.id, record);
    }
    const maxAge = Math.max(1, Math.floor((expiresAt - now) / 1000));
    if (this._cookieSecrets().length > 0) {
      cookieJar.setSigned(ctx, settings.cookieName, session.id, { maxAge });
    } else {
      cookieJar.set(ctx, settings.cookieName, session.id, { maxAge });
    }
  }

  $testReset(): void {
    this._stopSweep();
    this._store = undefined;
    this._isSweeping = false;
    this._isClosed = false;
    this._hasWarnedLocal = false;
  }

  /**
   * The store, made on first use; starts the sweep of ended sessions and warns once when the
   * sessions live in the memory of one process outside a local run.
   */
  private _storeOf(settings: Readonly<CallerSessionConfig>): SessionStore {
    this._store ??= sessionStores.memory({ maxRecords: settings.maxRecords });
    const store = this._store;
    if (store.isProcessLocal === true && !this._hasWarnedLocal) {
      this._hasWarnedLocal = true;
      const isLocal = config.isLoaded && config.get(CommonConfig).isLocal;
      if (!isLocal) {
        log.warn('sessions are kept in the memory of the process', {
          hint: 'Other instances of the service do not see them and a restart loses them.',
          fix: 'Keep them in the database: sessions.useStore(recordsSessionStore()) of @leyyo/caller-session-records.',
        });
      }
    }
    if (this._stopSweeps === undefined && !this._isClosed && settings.sweepIntervalMs > 0) {
      this._stopSweeps = backgroundWork.every(
        'leyyo.caller.Sessions.sweep',
        settings.sweepIntervalMs,
        () => {
          // Deferred work: the stop waits for a sweep still deleting before the store closes.
          const work = this._sweep();
          backgroundWork.defer(work);
          return work;
        },
      );
    }
    return store;
  }

  /**
   * When a session made at `createdAt` ends if written `now`: `ttlMs` from now, never after
   * `maxLifetimeMs` from its creation (`0` turns that limit off).
   */
  private _expiresAt(
    createdAt: number,
    settings: Readonly<CallerSessionConfig>,
    now: number,
  ): number {
    const idle = now + settings.ttlMs;
    return settings.maxLifetimeMs > 0 ? Math.min(idle, createdAt + settings.maxLifetimeMs) : idle;
  }

  /** Whether `record` is a session that has not ended: before its end and its absolute lifetime. */
  private _isAlive(
    record: SessionRecord | undefined,
    settings: Readonly<CallerSessionConfig>,
    now: number,
  ): record is SessionRecord {
    return (
      record !== undefined &&
      record.expiresAt > now &&
      !this._isPastLifetime(record.createdAt, settings, now)
    );
  }

  /**
   * Whether a stored session is past its absolute lifetime now (the setting may have shrunk since
   * it was written). A record of an older version without `createdAt` counts from its next write.
   */
  private _isPastLifetime(
    createdAt: number | undefined,
    settings: Readonly<CallerSessionConfig>,
    now: number,
  ): boolean {
    return (
      createdAt !== undefined &&
      settings.maxLifetimeMs > 0 &&
      createdAt + settings.maxLifetimeMs <= now
    );
  }

  /**
   * Deletes the ended sessions of the store in use; one sweep at a time. A sweep that takes
   * longer than `sweepTimeoutMs` is given up (logged): the next one may start, so a store that
   * hangs once never stops the sweeps for good. Its late answer (or failure) is ignored.
   */
  private async _sweep(): Promise<void> {
    const store = this._store;
    if (store?.sweep === undefined || this._isSweeping) {
      return;
    }
    const settings = this.settings.current;
    const batch = settings?.sweepBatch ?? 1_000;
    const timeoutMs = settings?.sweepTimeoutMs ?? 30_000;
    this._isSweeping = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timedOut = new Promise<'timed-out'>((resolve) => {
        timer = setTimeout(() => {
          resolve('timed-out');
        }, timeoutMs);
        timer.unref();
      });
      const sweep = store.sweep.bind(store);
      const deleted = await Promise.race([
        this._now(store).then((now) => sweep(now, batch)),
        timedOut,
      ]);
      if (deleted === 'timed-out') {
        log.warn('session sweep timed out; the next sweep starts again', {
          timeoutMs,
          hint: 'The store did not answer the sweep in CALLER_SESSION_SWEEP_TIMEOUT_MS; check the database.',
        });
      } else if (deleted >= batch) {
        log.debug('session sweep reached its batch; the rest waits for the next sweep', {
          deleted,
        });
      }
    } catch (e) {
      log.warn('session sweep failed', e);
    } finally {
      clearTimeout(timer);
      this._isSweeping = false;
    }
  }

  /** The time now: the store's clock when it has one, else the pod's. */
  private _now(store: SessionStore): Promise<number> {
    return store.now === undefined ? Promise.resolve(Date.now()) : store.now();
  }

  private _stopSweep(): void {
    this._stopSweeps?.();
    this._stopSweeps = undefined;
  }

  /** The id of the request's session cookie; with secrets only a signed one counts. */
  private _cookieId(ctx: HandlerContext, cookieName: string): string | undefined {
    const cookies = cookieJar.read(ctx);
    // With secrets only a signed id counts; without them the random id is trusted as it is.
    return this._cookieSecrets().length > 0
      ? cookies.signed[cookieName]
      : cookies.plain[cookieName];
  }

  /**
   * Writes `id` into `caller.sessionId` (`undefined` clears it), unless the field holds an id this
   * package did not write: the session of a token (`@leyyo/security-jwt`) wins.
   */
  private _publish(ctx: HandlerContext, id: string | undefined): void {
    if (!asl.isActive) {
      return;
    }
    const current = caller.sessionId;
    if (current !== undefined && current !== ctx.find(OWN_CALLER_ID)) {
      return;
    }
    if (id === undefined) {
      asl.set(caller.tokens.sessionId, undefined as unknown as string);
    } else {
      caller.set('sessionId', id);
    }
    ctx.setLocal(OWN_CALLER_ID, id);
  }

  /**
   * The secrets that sign the id. Sessions never fall back to unsigned ids because the cookie
   * section is switched off: its secrets are not read then, so that is a developer error.
   */
  private _cookieSecrets(): readonly string[] {
    const cookies = cookieJar.settings.current;
    if (cookies === undefined) {
      throw new DeveloperError(
        'leyyo.caller.session.cookie-off',
        'Sessions need the cookie settings; CALLER_COOKIE is off',
        {
          hint: 'The session id travels in a cookie signed with CALLER_COOKIE_SECRETS; with CALLER_COOKIE=off the secrets are not read, and sessions would silently take unsigned ids.',
          fix: 'Turn CALLER_COOKIE on (remove CALLER_COOKIE=off), or turn sessions off with CALLER_SESSION=off.',
        },
      );
    }
    return cookies.secrets;
  }
}

/** Sessions of HTTP calls: `sessions.of(ctx).set('cart', items)`, `sessions.useStore(...)`. */
export const sessions: Sessions = new SessionsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.caller.sessions', () => {
  sessions.$testReset();
});

// After the drain the sweep stops, before the stores close at shutdown (the leyyo `prv.2.8` rule).
lifecycleExtensions.add({
  name: 'leyyo.caller.sessions',
  attach: () => () => {
    sessions.close();
  },
});
