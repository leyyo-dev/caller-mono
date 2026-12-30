import { randomBytes } from 'node:crypto';
import {
  asl,
  auditSignal,
  backgroundWork,
  config,
  deployment,
  DeveloperError,
  developerWarnings,
  lifecycleExtensions,
  logger,
  testResets,
  token,
  type HandlerContext,
  type StopWork,
} from '@leyyo/core';
import { caller, CallerSettings, sessionChanges, userSignOut } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerSessionConfig } from './config/session.config.ts';
import {
  sessionStores,
  touched,
  type MemorySessionOptions,
  type MemorySessionStore,
  type SessionEnd,
  type SessionRecord,
  type SessionStore,
} from './store.ts';
import { FQN } from './leyyo/namespace.ts';

/** The name of the store `sessions.get()` answers without a name, the one the middleware uses. */
export const SESSION_DEFAULT_NAME = 'main';

/** How a session store is attached: the exception of a memory store. */
export interface SessionAttachOptions {
  /**
   * Lets a memory store run outside `development` and `test`, with the reason; the instances each
   * keep their own sessions and a restart loses them. `CALLER_SESSION_MEMORY_REASON` does the same
   * for every memory store.
   */
  readonly memory?: { readonly reason: string };
}

/** How a memory store is attached: its bound and the exception outside `development` and `test`. */
export interface SessionMemoryOptions extends SessionAttachOptions, MemorySessionOptions {}

/** An attached store and what sessions know of it. */
interface StoreEntry {
  readonly name: string;
  readonly store: SessionStore;
  readonly options: SessionAttachOptions;
  readonly isMemory: boolean;
  /** Whether a memory store was checked against the environment (at its first use). */
  isChecked: boolean;
}

/** A store name: lowercase kebab-case. */
const NAME = /^[a-z][a-z0-9-]{0,62}$/;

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
   * The session belongs to a signed-in user: it was regenerated (`regenerate()`) in this or an
   * earlier call, or the call has `caller.userId`. The memory store evicts the anonymous sessions
   * first when it is full.
   */
  readonly isSignedIn: boolean;
  /**
   * The user the session belongs to: `caller.userId` of the call, else the one kept with the
   * session. `userSignOut.everywhere(userId)` ends every session of a user by it.
   */
  readonly userId: string | undefined;
  /**
   * A new id for the same values, e.g. right after a sign-in (session fixation); the session
   * counts as signed in from now on (`isSignedIn`). The CSRF token of `@leyyo/caller-csrf` is
   * renewed for the new id on its own (`sessionChanges`). The old id ends also when the call then
   * fails: the session moves to the new one as it was before the call.
   */
  regenerate(): void;
  /**
   * Ends the session: forgotten by the store and the cookie deleted at the end of the call, also of
   * one that fails (`destroy(); throw new UnauthorizedError()`). The
   * CSRF token of `@leyyo/caller-csrf` is renewed, unbound, on its own (`sessionChanges`).
   */
  destroy(): void;
}

const log = logger.named(FQN.of('Sessions'));

/** The session of a call, kept in its handler context by the middleware. */
export const HTTP_SESSION = token<Session>(FQN.of('HttpSession'));

/** The id this package wrote into `caller.sessionId` in the call; another value is a token's. */
const OWN_CALLER_ID = token<string | undefined>(FQN.of('SessionCallerId'));

/**
 * The record `identify` read for the cookie's id, so `load` in the same call does not read it
 * again; `record` is `undefined` when the store had none.
 */
const IDENTIFIED = token<{ readonly id: string; readonly record: SessionRecord | undefined }>(
  FQN.of('SessionIdentified'),
);

/**
 * A session read in a call, for the middleware that writes it at the end.
 * @internal
 */
interface SessionState {
  readonly session: SessionImpl;
  readonly loadedId: string | undefined;
  /** Whether the session the call loaded was stored signed in (`SessionRecord.isSignedIn`). */
  readonly wasSignedIn: boolean;
  /** The user the store has with the loaded session, and when that ends. */
  readonly stored?: { readonly userId: string | undefined; readonly expiresAt: number };
}

/** Options of `sessions.signIn`. */
export interface SessionSignInOptions {
  /**
   * The user who signed in, when the call does not set `caller.userId`; the session then belongs
   * to the user from this call on, else from the next call that has `caller.userId`.
   */
  readonly userId?: string;
}

class SessionImpl implements Session {
  /** Whether `sessions.signIn` ran in the call: told to `auditSignal` once the session is stored. */
  isSigningIn = false;
  private _isChanged = false;
  private _isDestroyed = false;
  /**
   * Whether the id is in `caller.sessionId`: a loaded session from the start, a new one from its
   * first value (only then is it going to be stored) or from `regenerate()` on.
   */
  private _isPublished: boolean;
  /** The objects handed out, as JSON then: a change in place is a change of the session. */
  private readonly _handed = new Map<string, string | undefined>();

  constructor(
    private _id: string,
    readonly isNew: boolean,
    readonly createdAt: number,
    private readonly _values: Record<string, unknown>,
    /** Whether the stored session was signed in (`SessionRecord.isSignedIn`). */
    private _wasSignedIn: boolean,
    /** The user kept with the session (`SessionRecord.userId`). */
    private _userId: string | undefined,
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
    for (const key of Object.keys(this._values)) {
      this._hand(key);
    }
    return { ...this._values };
  }

  get isSignedIn(): boolean {
    return this._wasSignedIn || (asl.isActive && caller.userId !== undefined);
  }

  get userId(): string | undefined {
    return (asl.isActive ? caller.userId : undefined) ?? this._userId;
  }

  get isChanged(): boolean {
    return (
      this._isChanged ||
      [...this._handed].some(([key, json]) => json === undefined || json !== this._jsonOf(key))
    );
  }

  /** The values to write. */
  get data(): Readonly<Record<string, unknown>> {
    return { ...this._values };
  }

  get isDestroyed(): boolean {
    return this._isDestroyed;
  }

  get(key: string): unknown {
    this._hand(key);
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

  /** The session belongs to `userId` from now on. */
  assign(userId: string): void {
    this._userId = userId;
    this._isChanged = true;
  }

  regenerate(): void {
    // Another user may sign in on it: the one kept before never goes along.
    this._userId = undefined;
    // A step of the application (a sign-in), never of the client: the new id is published.
    this._id = newId();
    this._wasSignedIn = true;
    this._isChanged = true;
    this._isPublished = true;
    this._onId(this._id, true);
  }

  destroy(): void {
    this._isDestroyed = true;
    this._onId(undefined, true);
  }

  private _hand(key: string): void {
    const value = this._values[key];
    if (typeof value === 'object' && value !== null && !this._handed.has(key)) {
      this._handed.set(key, this._jsonOf(key));
    }
  }

  /** A value as JSON; `undefined` for one JSON cannot write, which then counts as changed. */
  private _jsonOf(key: string): string | undefined {
    try {
      return JSON.stringify(this._values[key]);
    } catch {
      return undefined;
    }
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
  /** The names of the attached stores. */
  readonly names: readonly string[];
  /**
   * The store of a name (`main` by default, the one the middleware uses). Without an attached
   * `main`, a memory store is made for it (at most `maxRecords` sessions).
   * @throws {DeveloperError} `leyyo.caller.session.unknown` for another name never attached.
   */
  get(name?: string): SessionStore;
  /** The store of a name, or `undefined`; makes none. */
  find(name?: string): SessionStore | undefined;
  /**
   * Adds a store; the setups of the store packages call it
   * (`SessionRecords.create(name).configure({ store }).attach()`). Only the application attaches.
   * @throws {DeveloperError} `leyyo.caller.session.name-taken` for a name attached before;
   * `leyyo.caller.session.invalid-name` for a name that is not kebab-case.
   */
  attach<S extends SessionStore>(name: string, store: S, options?: SessionAttachOptions): S;
  /**
   * Adds a memory store (`main` by default): the sessions of one process. At its first use it runs
   * in `development` and `test` with a developer warning, elsewhere only with a reason
   * (`memory: { reason }`, `CALLER_SESSION_MEMORY_REASON`); `sessions.get()` makes `main` so by
   * itself.
   * @throws {DeveloperError} the errors of `attach`.
   */
  attachMemory(name?: string, options?: SessionMemoryOptions): MemorySessionStore;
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
   * Signs the session of the call in: gives it a new id (`regenerate()`), so an id an attacker set
   * in the browser before the sign-in (session fixation) never becomes the signed-in session, and
   * marks it signed in (`isSignedIn`). Call it right after the credentials were checked, before
   * anything of the user is written into the session. With `userId` the session belongs to that
   * user at once, so `userSignOut.everywhere(userId)` ends it too.
   * @throws {DeveloperError} `leyyo.caller.session.off` when the middleware is not on the route.
   */
  signIn(ctx: HandlerContext, options?: SessionSignInOptions): Session;
  /**
   * Ends every session of a user in every attached store; answers how many there were.
   * `userSignOut.everywhere(userId)` of `@leyyo/caller` calls it and cuts the open WebSocket
   * connections too; call that one. A call of the user that runs meanwhile never brings its
   * session back.
   */
  destroyOf(userId: string): Promise<number>;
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
   * session ended by another call meanwhile stays ended. A call that changed nothing only moves its
   * end (`SessionStore.touch`), so it never writes over what another call wrote meanwhile.
   * @internal
   */
  save(ctx: HandlerContext, state: SessionState): Promise<void>;
  /**
   * What stays of a session at the end of a call that failed: a destroyed one is ended, a
   * regenerated one moves to its new id with the values it had before the call. Nothing else is
   * written.
   * @internal
   */
  saveFailed(ctx: HandlerContext, state: SessionState): Promise<void>;
  /** Forgets every store; the sweep stopped. Only for tests. */
  $testReset(): void;
}

class SessionsImpl implements Sessions {
  readonly settings = new CallerSettings(CallerSessionConfig);
  private readonly _stores = new Map<string, StoreEntry>();
  private _stopSweeps: StopWork | undefined;
  private _isSweeping = false;
  private _isClosed = false;

  get names(): readonly string[] {
    return [...this._stores.keys()];
  }

  get(name = SESSION_DEFAULT_NAME): SessionStore {
    return this._entryOf(name).store;
  }

  find(name = SESSION_DEFAULT_NAME): SessionStore | undefined {
    return this._stores.get(name)?.store;
  }

  attach<S extends SessionStore>(name: string, store: S, options: SessionAttachOptions = {}): S {
    this._add(name, store, options, false);
    return store;
  }

  attachMemory(
    name = SESSION_DEFAULT_NAME,
    options: SessionMemoryOptions = {},
  ): MemorySessionStore {
    const { memory, ...storeOptions } = options;
    const store = sessionStores.memory(storeOptions);
    this._add(name, store, memory === undefined ? {} : { memory }, true);
    return store;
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

  signIn(ctx: HandlerContext, options: SessionSignInOptions = {}): Session {
    const session = this.of(ctx);
    session.regenerate();
    if (session instanceof SessionImpl) {
      session.isSigningIn = true;
      if (options.userId !== undefined) {
        session.assign(options.userId);
      }
    }
    return session;
  }

  async destroyOf(userId: string): Promise<number> {
    let ended = 0;
    for (const { store } of this._stores.values()) {
      ended += await store.destroyOf(userId);
    }
    return ended;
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
    // The cookie is written after the handler, when a `Cache-Control` may be there already.
    cookieJar.keepPrivate(ctx);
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
        ? new SessionImpl(
            id,
            false,
            record.createdAt ?? now,
            { ...record.data },
            record.isSignedIn === true,
            record.userId,
            onId,
          )
        : new SessionImpl(newId(), true, now, {}, false, undefined, onId);
    ctx.setLocal(HTTP_SESSION, session);
    if (!session.isNew) {
      this._publish(ctx, session.id);
    }
    return {
      session,
      loadedId: isAlive ? id : undefined,
      wasSignedIn: isAlive && record.isSignedIn === true,
      ...(isAlive ? { stored: { userId: record.userId, expiresAt: record.expiresAt } } : {}),
    };
  }

  async save(ctx: HandlerContext, state: SessionState): Promise<void> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const store = this._storeOf(settings);
    const { session, loadedId, stored } = state;
    this._checkFixation(state);
    if (session.isDestroyed) {
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
        this._tell('sign-out', stored?.userId ?? session.userId);
      }
      this._clearCookie(ctx, settings.cookieName);
      return;
    }
    const hasValues = Object.keys(session.data).length > 0;
    const { isChanged } = session;
    // The first call with the user of a stored session writes who that is, for `destroyOf`.
    const isNewUser = stored !== undefined && stored.userId !== session.userId;
    if (!isChanged && !isNewUser && !(settings.isRolling && loadedId !== undefined)) {
      return;
    }
    if (session.isNew && !hasValues) {
      // An empty new session is never stored: no cookie for calls that keep nothing.
      return;
    }
    const now = await this._now(store);
    const expiresAt =
      isChanged || settings.isRolling || stored === undefined
        ? this._expiresAt(session.createdAt, settings, now)
        : stored.expiresAt;
    if (expiresAt <= now) {
      // Past its absolute lifetime while the call ran: never written again.
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
      }
      this._clearCookie(ctx, settings.cookieName);
      return;
    }
    const record: SessionRecord = {
      data: session.data,
      expiresAt,
      createdAt: session.createdAt,
      ...(session.isSignedIn ? { isSignedIn: true } : {}),
      ...(session.userId === undefined ? {} : { userId: session.userId }),
    };
    if (loadedId !== undefined && loadedId === session.id) {
      // The session the call loaded is only updated, never made again: a call that ends it (a
      // logout) at the same time wins, and a slower call cannot bring it back.
      const isThere = isChanged
        ? await store.update(session.id, record)
        : await this._touch(store, session.id, record);
      if (!isThere) {
        return;
      }
    } else {
      if (loadedId !== undefined) {
        await store.destroy(loadedId);
      }
      await store.set(session.id, record);
    }
    this._setCookie(ctx, settings.cookieName, session.id, expiresAt - now);
    if (session.isSigningIn) {
      this._tell('sign-in', session.userId);
    }
  }

  /** Tells an audit trail who signed in or out; the session id is a credential and stays out. */
  private _tell(kind: 'sign-in' | 'sign-out', user: string | undefined): void {
    if (kind === 'sign-out' && user === undefined) {
      // An anonymous session that ended.
      return;
    }
    auditSignal.report({ action: `user.${kind}`, kind, ...(user === undefined ? {} : { user }) });
  }

  async saveFailed(ctx: HandlerContext, state: SessionState): Promise<void> {
    const settings = this.settings.current;
    const { session, loadedId } = state;
    if (settings === undefined) {
      return;
    }
    if (session.isDestroyed) {
      await this.save(ctx, state);
      return;
    }
    if (loadedId === undefined || loadedId === session.id) {
      return;
    }
    const store = this._storeOf(settings);
    // The store is asked again, so a session another call ended meanwhile is not made again.
    const current = await store.get(loadedId);
    await store.destroy(loadedId);
    const now = await this._now(store);
    if (!this._isAlive(current, settings, now)) {
      this._clearCookie(ctx, settings.cookieName);
      return;
    }
    await store.set(session.id, current);
    this._setCookie(ctx, settings.cookieName, session.id, current.expiresAt - now);
  }

  $testReset(): void {
    this._stopSweep();
    this._stores.clear();
    this._isSweeping = false;
    this._isClosed = false;
  }

  /**
   * The store `main`, a memory one made on first use (with `maxRecords` of the settings then);
   * checks a memory store against the environment at its first use and starts the sweep of ended
   * sessions.
   * @throws {DeveloperError} `leyyo.caller.session.memory-refused`.
   */
  private _storeOf(settings: Readonly<CallerSessionConfig>): SessionStore {
    const entry =
      this._stores.get(SESSION_DEFAULT_NAME) ??
      this._add(
        SESSION_DEFAULT_NAME,
        sessionStores.memory({ maxRecords: settings.maxRecords }),
        {},
        true,
      );
    if (entry.isMemory && !entry.isChecked) {
      this._checkMemory(entry, settings);
    }
    const store = entry.store;
    if (this._stopSweeps === undefined && !this._isClosed && settings.sweepIntervalMs > 0) {
      this._stopSweeps = backgroundWork.every(
        'leyyo.caller.Sessions.sweep',
        settings.sweepIntervalMs,
        () => this._sweep(),
        // The stop waits for a sweep still deleting before the store closes.
        { isPending: true },
      );
    }
    return store;
  }

  /** The entry of a name; the memory `main` is made when none is attached. */
  private _entryOf(name: string): StoreEntry {
    const found = this._stores.get(name);
    if (found !== undefined) {
      return found;
    }
    if (name !== SESSION_DEFAULT_NAME) {
      throw new DeveloperError('leyyo.caller.session.unknown', `No session store ${name}`, {
        name,
        known: this.names,
        fix: `Attach it at start, e.g. SessionRecords.create('${name}').configure({ store: 'main' }).attach() of @leyyo/caller-session-records.`,
      });
    }
    const maxRecords = this.settings.current?.maxRecords;
    return this._add(
      name,
      sessionStores.memory(maxRecords === undefined ? {} : { maxRecords }),
      {},
      true,
    );
  }

  private _add(
    name: string,
    store: SessionStore,
    options: SessionAttachOptions,
    isMemory: boolean,
  ): StoreEntry {
    if (!NAME.test(name)) {
      throw new DeveloperError(
        'leyyo.caller.session.invalid-name',
        `The session store name ${name} is not kebab-case`,
        { name, fix: "Name it in lowercase kebab-case, e.g. 'main'." },
      );
    }
    if (this._stores.has(name)) {
      throw new DeveloperError(
        'leyyo.caller.session.name-taken',
        `The session store ${name} is attached already`,
        {
          name,
          hint: 'One store keeps the sessions of a name, so every instance reads the same one.',
          fix: 'Attach each store once, with a name of its own, in the setup of the application.',
        },
      );
    }
    const entry: StoreEntry = { name, store, options, isMemory, isChecked: false };
    this._stores.set(name, entry);
    return entry;
  }

  /**
   * Warns once when a call signed a user in on the session it brought: the session was stored
   * anonymous, the call ends with `caller.userId` and the id did not change, so whoever set that
   * id in the browser (session fixation) now holds the signed-in session. A new session is never
   * reported: its id was made in this call.
   */
  private _checkFixation(state: SessionState): void {
    const { session, loadedId, wasSignedIn } = state;
    if (
      loadedId === undefined ||
      wasSignedIn ||
      session.isDestroyed ||
      session.id !== loadedId ||
      !asl.isActive ||
      caller.userId === undefined
    ) {
      return;
    }
    developerWarnings.warn(
      'leyyo.caller.session.fixation',
      'A user was signed in on the session the request brought, without a new session id',
      {
        hint: 'An id set in the browser before the sign-in (a link, a subdomain, a shared machine) stays valid and is now a signed-in session: session fixation (OWASP).',
        fix: 'Give the session a new id at the sign-in, right after the credentials were checked: sessions.signIn(ctx) (or sessions.of(ctx).regenerate()).',
      },
    );
  }

  /**
   * A warning in `development` and `test`, a reason everywhere else (`docs/stores.md`); the entry
   * is marked as checked once it passed, so it is checked, and logged, once.
   */
  private _checkMemory(entry: StoreEntry, settings: Readonly<CallerSessionConfig>): void {
    const environment = deployment.environment;
    if (environment === 'development' || environment === 'test') {
      developerWarnings.warn(
        'leyyo.caller.session.memory',
        `The session store ${entry.name} keeps the sessions in memory`,
        {
          name: entry.name,
          hint: 'Other instances of the service do not see them and a restart loses them; outside development and test it needs a reason.',
          fix: `Keep them in the database: SessionRecords.create('${entry.name}').configure({ store: 'main' }).attach() of @leyyo/caller-session-records.`,
        },
      );
      entry.isChecked = true;
      return;
    }
    if (!config.isLoaded) {
      // Before the config stage the variable cannot be read (`settings` are the defaults then): the
      // check waits for the next call with a session.
      return;
    }
    // The option first, the variable second; an empty text of one never hides the other.
    const reason = [entry.options.memory?.reason, settings.memoryReason].find(
      (i) => typeof i === 'string' && i.trim() !== '',
    );
    if (reason === undefined) {
      throw new DeveloperError(
        'leyyo.caller.session.memory-refused',
        `The session store ${entry.name} would keep the sessions in memory in ${environment}`,
        {
          name: entry.name,
          environment,
          hint: 'A memory store is not shared by the instances of the service and a restart loses it, so it runs outside development and test only with a stated reason.',
          fix: `For an application that runs one pod, state why memory is fine; one line is enough:\nCALLER_SESSION_MEMORY_REASON='one pod'\n(or sessions.attachMemory('${entry.name}', { memory: { reason: 'one pod' } })). With several pods, attach a shared store: SessionRecords.create('${entry.name}').configure({ store: 'main' }).attach().`,
        },
      );
    }
    developerWarnings.warn(
      'leyyo.caller.session.memory.exception',
      `The session store ${entry.name} keeps the sessions in memory in ${environment}`,
      {
        name: entry.name,
        environment,
        reason,
        hint: 'The reason is taken as given and cannot be checked. A memory store is not shared by the instances of the service and a restart loses it.',
      },
    );
    entry.isChecked = true;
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
    const store = this._stores.get(SESSION_DEFAULT_NAME)?.store;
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

  /** Moves the end of a session; a store without `touch` gets what it holds now with the new end. */
  private async _touch(store: SessionStore, id: string, end: SessionEnd): Promise<boolean> {
    if (store.touch !== undefined) {
      return store.touch(id, end);
    }
    const current = await store.get(id);
    return current !== undefined && store.update(id, touched(current, end));
  }

  /** Sets the session cookie, signed when there are cookie secrets, for `lifeMs`. */
  private _setCookie(ctx: HandlerContext, cookieName: string, id: string, lifeMs: number): void {
    const cookie = cookieJar.hostCookie(cookieName);
    const options = { ...cookie.options, maxAge: Math.max(1, Math.floor(lifeMs / 1000)) };
    if (this._cookieSecrets().length > 0) {
      cookieJar.setSigned(ctx, cookie.name, id, options);
    } else {
      cookieJar.set(ctx, cookie.name, id, options);
    }
  }

  /** Deletes the session cookie in the browser, under the name and path it was set with. */
  private _clearCookie(ctx: HandlerContext, cookieName: string): void {
    const cookie = cookieJar.hostCookie(cookieName);
    cookieJar.clear(ctx, cookie.name, cookie.options);
  }

  /** The id of the request's session cookie; with secrets only a signed one counts. */
  private _cookieId(ctx: HandlerContext, cookieName: string): string | undefined {
    const cookies = cookieJar.read(ctx);
    // `__Host-sid` when the cookie defaults allow it (caller-213): a sibling subdomain cannot
    // plant one, and a planted plain `sid` is never read.
    const name = cookieJar.hostCookie(cookieName).name;
    // With secrets only a signed id counts; without them the random id is trusted as it is.
    return this._cookieSecrets().length > 0 ? cookies.signed[name] : cookies.plain[name];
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

/** Sessions of HTTP calls: `sessions.of(ctx).set('cart', items)`, `sessions.attach(name, store)`. */
export const sessions: Sessions = new SessionsImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.caller.sessions', () => {
  sessions.$testReset();
});

// `userSignOut.everywhere(userId)` ends the user's sessions first, then the open connections.
userSignOut.onSignOut('sessions', (userId) => sessions.destroyOf(userId));

// After the drain the sweep stops, before the stores close at shutdown (the leyyo `prv.2.8` rule).
lifecycleExtensions.add({
  name: 'leyyo.caller.sessions',
  attach: () => () => {
    sessions.close();
  },
});
