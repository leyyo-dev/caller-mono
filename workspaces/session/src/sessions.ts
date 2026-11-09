import { randomBytes } from 'node:crypto';
import { DeveloperError, testResets, token, type HandlerContext } from '@leyyo/core';
import { CallerSettings } from '@leyyo/caller';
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
  }

  destroy(): void {
    this._isDestroyed = true;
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
   * Reads the session of the call from its cookie and the store (a new one when there is none).
   * @internal
   */
  load(ctx: HandlerContext): Promise<SessionState | undefined>;
  /**
   * Writes the session at the end of a call that succeeded: the store and the cookie.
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

  async load(ctx: HandlerContext): Promise<SessionState | undefined> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return undefined;
    }
    const cookies = cookieJar.read(ctx);
    const hasSecrets = (cookieJar.settings.current?.secrets.length ?? 0) > 0;
    // With secrets only a signed id counts; without them the random id is trusted as it is.
    const id = hasSecrets
      ? cookies.signed[settings.cookieName]
      : cookies.plain[settings.cookieName];
    const record = id === undefined ? undefined : await this._store.get(id);
    const isAlive = record !== undefined && record.expiresAt > Date.now();
    const session =
      id !== undefined && isAlive
        ? new SessionImpl(id, false, { ...record.data })
        : new SessionImpl(newId(), true, {});
    ctx.setLocal(HTTP_SESSION, session);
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
    if (loadedId !== undefined && loadedId !== session.id) {
      await this._store.destroy(loadedId);
    }
    await this._store.set(session.id, {
      data: session.values,
      expiresAt: Date.now() + settings.ttlMs,
    });
    const maxAge = Math.floor(settings.ttlMs / 1000);
    if ((cookieJar.settings.current?.secrets.length ?? 0) > 0) {
      cookieJar.setSigned(ctx, settings.cookieName, session.id, { maxAge });
    } else {
      cookieJar.set(ctx, settings.cookieName, session.id, { maxAge });
    }
  }

  $testReset(): void {
    this._store = sessionStores.memory();
  }
}

/** Sessions of HTTP calls: `sessions.of(ctx).set('cart', items)`, `sessions.useStore(...)`. */
export const sessions: Sessions = new SessionsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.caller.sessions', () => {
  sessions.$testReset();
});
