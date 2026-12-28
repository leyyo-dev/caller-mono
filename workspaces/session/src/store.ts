import { logger } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('SessionStore'));

/** The most sessions a memory store keeps by default. */
const DEFAULT_MAX_RECORDS = 100_000;

/** A full memory store warns at most this often, with the sessions evicted since. */
const EVICT_WARN_INTERVAL_MS = 60_000;

/**
 * A session as a store keeps it: its values, when it ends and when it was made (milliseconds
 * since the epoch). `createdAt` bounds its lifetime (`CALLER_SESSION_MAX_LIFETIME_MS`); a record
 * written by an older version has none and counts from its next write.
 */
export interface SessionRecord {
  readonly data: Readonly<Record<string, unknown>>;
  readonly expiresAt: number;
  readonly createdAt?: number;
  /**
   * The session belongs to a signed-in user: it was regenerated (`regenerate()`, the step right
   * after a sign-in) in this or an earlier call, or a call wrote it with `caller.userId` set. Left
   * out for an anonymous session. A store with a bound (the memory store) evicts the anonymous
   * sessions first; a durable store may leave it out.
   */
  readonly isSignedIn?: boolean;
  /**
   * The user the session belongs to (`caller.userId`, or the one `sessions.signIn` was given);
   * `destroyOf` finds the sessions of a user by it. Left out for a session without a user.
   */
  readonly userId?: string;
}

/** What `SessionStore.touch` writes: a session without its values. */
export type SessionEnd = Omit<SessionRecord, 'data'>;

/** Where sessions are kept; the middleware reads one per call and writes it when it changed. */
export interface SessionStore {
  /** The session of `id`; `undefined` when there is none. An ended one may be answered too. */
  get(id: string): Promise<SessionRecord | undefined>;
  /** Writes the session of `id`, replacing what was there. */
  set(id: string, record: SessionRecord): Promise<void>;
  /**
   * Writes the session of `id` only when the store still has it; answers whether it did. A
   * session another call destroyed is never made again.
   */
  update(id: string, record: SessionRecord): Promise<boolean>;
  /**
   * Moves the end of the session of `id` and leaves its values as the store has them, in one atomic
   * step; answers whether the store has it. `end` fills what the record does not say (`createdAt`;
   * `isSignedIn` and `userId` are only ever set, never taken back). A call that changed nothing uses it, so it
   * never writes over the values another call wrote meanwhile. For a store without it the
   * middleware reads the session again and writes that, which leaves a short race.
   */
  touch?(id: string, end: SessionEnd): Promise<boolean>;
  /** Forgets the session of `id`. */
  destroy(id: string): Promise<void>;
  /** Forgets every session of the user (`SessionRecord.userId`); answers how many there were. */
  destroyOf(userId: string): Promise<number>;
  /**
   * Deletes sessions that ended before `now` (milliseconds since the epoch), at most `limit` of
   * them, and answers how many it deleted; the middleware calls it every `sweepIntervalMs`. A
   * store without it keeps an ended session until its id is presented again, so it must expire
   * records itself (a TTL of the database).
   */
  sweep?(now: number, limit: number): Promise<number>;
  /**
   * The store lives in the memory of one process: sessions are not shared by the instances of
   * the service and are lost on a restart. The middleware warns once outside a local run.
   */
  readonly isProcessLocal?: boolean;
  /**
   * The store's clock, in milliseconds since the epoch. When given, the middleware takes every
   * time from it (the end of a session, its creation, whether it ended, the sweep) instead of the
   * clock of the pod, so every pod ends a session at the same moment; a store of a database
   * answers the database's clock. Without it the pod's clock (`Date.now()`) is used.
   */
  now?(): Promise<number>;
}

/** A store in the memory of the process, with its bound. */
export interface MemorySessionStore extends SessionStore {
  /** The sessions it keeps now. */
  readonly size: number;
  /** The sessions it evicted, before they ended, because it was full. */
  readonly evicted: number;
}

/** Options of `sessionStores.memory(...)`. */
export interface MemorySessionOptions {
  /**
   * The most sessions it keeps; when full, the anonymous session written longest ago (the one
   * that ends first) is evicted, and only without anonymous ones the signed-in session written
   * longest ago (`isSignedIn`), so a flood of anonymous sessions (a bot that puts something into
   * a cart) never signs the users out. Counted in `evicted` and logged at most once a minute.
   * 100,000 by default.
   */
  readonly maxRecords?: number;
}

/** Makes the stores the middleware keeps sessions in. */
export interface SessionStores {
  /**
   * Sessions in the memory of the process: tests and a single instance on a developer machine.
   * At most `maxRecords` (100,000) sessions; the sweep deletes the ended ones.
   */
  memory(options?: MemorySessionOptions): MemorySessionStore;
}

/** `record` with the end moved: what `SessionStore.touch` writes. */
export function touched(record: SessionRecord, end: SessionEnd): SessionRecord {
  const createdAt = record.createdAt ?? end.createdAt;
  const userId = end.userId ?? record.userId;
  return {
    data: record.data,
    expiresAt: end.expiresAt,
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(record.isSignedIn === true || end.isSignedIn === true ? { isSignedIn: true } : {}),
    ...(userId === undefined ? {} : { userId }),
  };
}

class MemorySessionStoreImpl implements MemorySessionStore {
  readonly isProcessLocal = true;
  /**
   * The anonymous sessions, in the order of their last write: with one `ttlMs`, the first one
   * ends first. Evicted before any of `_signedIn`.
   */
  private readonly _anonymous = new Map<string, SessionRecord>();
  /** The signed-in sessions (`isSignedIn`), in the order of their last write. */
  private readonly _signedIn = new Map<string, SessionRecord>();
  private readonly _maxRecords: number;
  private _evicted = 0;
  private _evictedSinceWarn = 0;
  private _warnedAt: number | undefined;

  constructor(options: MemorySessionOptions) {
    this._maxRecords = Math.max(1, options.maxRecords ?? DEFAULT_MAX_RECORDS);
  }

  get size(): number {
    return this._anonymous.size + this._signedIn.size;
  }

  get evicted(): number {
    return this._evicted;
  }

  get(id: string): Promise<SessionRecord | undefined> {
    return Promise.resolve(this._signedIn.get(id) ?? this._anonymous.get(id));
  }

  set(id: string, record: SessionRecord): Promise<void> {
    this._write(id, record);
    return Promise.resolve();
  }

  update(id: string, record: SessionRecord): Promise<boolean> {
    if (!this._anonymous.has(id) && !this._signedIn.has(id)) {
      return Promise.resolve(false);
    }
    this._write(id, record);
    return Promise.resolve(true);
  }

  touch(id: string, end: SessionEnd): Promise<boolean> {
    const found = this._signedIn.get(id) ?? this._anonymous.get(id);
    if (found === undefined) {
      return Promise.resolve(false);
    }
    this._write(id, touched(found, end));
    return Promise.resolve(true);
  }

  destroy(id: string): Promise<void> {
    this._anonymous.delete(id);
    this._signedIn.delete(id);
    return Promise.resolve();
  }

  destroyOf(userId: string): Promise<number> {
    let deleted = 0;
    for (const records of [this._anonymous, this._signedIn]) {
      for (const [id, record] of records) {
        if (record.userId === userId) {
          records.delete(id);
          deleted++;
        }
      }
    }
    return Promise.resolve(deleted);
  }

  sweep(now: number): Promise<number> {
    // Every ended record, whatever the limit: deleting from memory costs nothing.
    let deleted = 0;
    for (const records of [this._anonymous, this._signedIn]) {
      for (const [id, record] of records) {
        if (record.expiresAt <= now) {
          records.delete(id);
          deleted++;
        }
      }
    }
    return Promise.resolve(deleted);
  }

  /**
   * Writes a record at the end of the order of its kind; a full store evicts the first anonymous
   * one, and the first signed-in one only when there is no anonymous one.
   */
  private _write(id: string, record: SessionRecord): void {
    this._anonymous.delete(id);
    this._signedIn.delete(id);
    while (this.size >= this._maxRecords) {
      const records = this._anonymous.size > 0 ? this._anonymous : this._signedIn;
      const first = records.keys().next();
      if (first.done === true) {
        break;
      }
      records.delete(first.value);
      this._evict();
    }
    (record.isSignedIn === true ? this._signedIn : this._anonymous).set(id, record);
  }

  /** Counts an evicted session; warns at most once a minute, with the count since. */
  private _evict(): void {
    this._evicted++;
    this._evictedSinceWarn++;
    const now = Date.now();
    if (this._warnedAt !== undefined && now - this._warnedAt < EVICT_WARN_INTERVAL_MS) {
      return;
    }
    log.warn('session store full, sessions evicted', {
      evicted: this._evictedSinceWarn,
      maxRecords: this._maxRecords,
      hint: "Raise CALLER_SESSION_MAX_RECORDS, or keep sessions in the database: SessionRecords.create().configure({ store: 'main' }).attach() of @leyyo/caller-session-records.",
    });
    this._warnedAt = now;
    this._evictedSinceWarn = 0;
  }
}

class SessionStoresImpl implements SessionStores {
  memory(options: MemorySessionOptions = {}): MemorySessionStore {
    return new MemorySessionStoreImpl(options);
  }
}

/**
 * The stores of sessions: `sessionStores.memory()`, a memory store not attached (a store suite, a
 * wrapper in a test); `sessions.attachMemory()` attaches one. The durable store, on the system
 * records of a record store, is attached by `SessionRecords` of `@leyyo/caller-session-records`.
 */
export const sessionStores: SessionStores = new SessionStoresImpl();
