import { randomBytes } from 'node:crypto';
import { asl, DeveloperError, testResets, token, type HandlerContext } from '@leyyo/core';
import { caller, CallerSettings } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerSessionConfig } from './config/session.config.ts';
import { sessionStores, type SessionStore } from './store.ts';

/** The session of the running call. */
export interface Session {
  /** The session id; a new one after `regenerate()`. */
  readonly id: string;
  /** The session was made in this call (the request brought none, or an ended one). */
  readonly isNew: boolean;
  /** A value of the session. */
  get(key: string): unknown;
  /** Sets a value; the session is written at the end of the call. */
  set(key: string, value: unknown): void;
  /** Removes a value. */
  delete(key: string): void;
  /** Every value. */
  readonly values: Readonly<Record<string, unknown>>;
  /** A new id for the same values, e.g. right after a sign-in (session fixation). */
  regenerate(): void;
  /** Ends the session: forgotten by the store and the cookie deleted at the end of the call. */
  destroy(): void;
}

/** The session of a call, kept in its handler context by the middleware. */
export const HTTP_SESSION = token<Session>('leyyo.caller.HttpSession');

/** The id this package wrote into `caller.sessionId` in the call; another value is a token's. */
const OWN_CALLER_ID = token<string | undefined>('leyyo.caller.SessionCallerId');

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

  constructor(
    private _id: string,
    readonly isNew: boolean,
    private readonly _values: Record<string, unknown>,
    /** Told the id the call has from now on: a new one, or `undefined` after `destroy()`. */
    private readonly _onId: (id: string | undefined) => void,
  ) {}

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
  }

  delete(key: string): void {
    if (Object.hasOwn(this._values, key)) {
      Reflect.deleteProperty(this._values, key);
      this._isChanged = true;
    }
  }

  regenerate(): void {
    this._id = newId();
    this._isChanged = true;
    this._onId(this._id);
  }

  destroy(): void {
    this._isDestroyed = true;
    this._onId(undefined);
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
  /** The store sessions are kept in; the memory of the process until it is called. */
  useStore(store: SessionStore): void;
  /**
   * The session of the call of `ctx`.
   * @throws {DeveloperError} `leyyo.caller.session.off` when the middleware is not on the route.
   */
  of(ctx: HandlerContext): Session;
  /**
   * Writes the id of the request's session cookie (signed when there are cookie secrets) into
   * `caller.sessionId`, before the checks run (`@CallerSessionId()`), so `@CallerCsrf()` binds its
   * token to it. A session id a token set (`@leyyo/security-jwt`) is never replaced.
   * @throws {DeveloperError} `leyyo.caller.session.cookie-off` with `CALLER_COOKIE=off`.
   * @internal
   */
  identify(ctx: HandlerContext): void;
  /**
   * Reads the session of the call from its cookie and the store (a new one when there is none);
   * an ended session it meets is deleted from the store. Its id goes into `caller.sessionId`
   * (also after `regenerate()`; cleared after `destroy()`), unless a token set it.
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
  /** Back to the memory store. Only for tests. */
  $testReset(): void;
}

class SessionsImpl implements Sessions {
  readonly settings = new CallerSettings(CallerSessionConfig);
  private _store: SessionStore = sessionStores.memory();

  useStore(store: SessionStore): void {
    this._store = store;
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

  identify(ctx: HandlerContext): void {
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const id = this._cookieId(ctx, settings.cookieName);
    if (id !== undefined) {
      this._publish(ctx, id);
    }
  }

  async load(ctx: HandlerContext): Promise<SessionState | undefined> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return undefined;
    }
    const id = this._cookieId(ctx, settings.cookieName);
    const record = id === undefined ? undefined : await this._store.get(id);
    const isAlive = record !== undefined && record.expiresAt > Date.now();
    if (id !== undefined && record !== undefined && !isAlive) {
      // An ended session is deleted when it is met, so a store without expiry does not keep it.
      await this._store.destroy(id);
    }
    const onId = (next: string | undefined): void => {
      this._publish(ctx, next);
    };
    const session =
      id !== undefined && isAlive
        ? new SessionImpl(id, false, { ...record.data }, onId)
        : new SessionImpl(newId(), true, {}, onId);
    ctx.setLocal(HTTP_SESSION, session);
    this._publish(ctx, session.id);
    return { session, loadedId: isAlive ? id : undefined };
  }

  async save(ctx: HandlerContext, state: SessionState): Promise<void> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const { session, loadedId } = state;
    if (session.isDestroyed) {
      if (loadedId !== undefined) {
        await this._store.destroy(loadedId);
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
    const record = { data: session.values, expiresAt: Date.now() + settings.ttlMs };
    if (loadedId !== undefined && loadedId === session.id) {
      // The session the call loaded is only updated, never made again: a call that ends it (a
      // logout) at the same time wins, and a slower call cannot bring it back.
      if (!(await this._store.update(session.id, record))) {
        return;
      }
    } else {
      if (loadedId !== undefined) {
        await this._store.destroy(loadedId);
      }
      await this._store.set(session.id, record);
    }
    const maxAge = Math.floor(settings.ttlMs / 1000);
    if (this._cookieSecrets().length > 0) {
      cookieJar.setSigned(ctx, settings.cookieName, session.id, { maxAge });
    } else {
      cookieJar.set(ctx, settings.cookieName, session.id, { maxAge });
    }
  }

  $testReset(): void {
    this._store = sessionStores.memory();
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
