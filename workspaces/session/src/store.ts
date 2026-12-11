import { logger } from '@leyyo/core';

const log = logger.named('leyyo.caller.SessionStore');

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
}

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
  /** Forgets the session of `id`. */
  destroy(id: string): Promise<void>;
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
   * The most sessions it keeps; when full, the session written longest ago (the one that ends
   * first) is evicted, counted in `evicted` and logged at most once a minute. 100,000 by default.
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

class MemorySessionStoreImpl implements MemorySessionStore {
  readonly isProcessLocal = true;
  /** In the order of their last write: with one `ttlMs`, the first one ends first. */
  private readonly _records = new Map<string, SessionRecord>();
  private readonly _maxRecords: number;
  private _evicted = 0;
  private _evictedSinceWarn = 0;
  private _warnedAt: number | undefined;

  constructor(options: MemorySessionOptions) {
    this._maxRecords = Math.max(1, options.maxRecords ?? DEFAULT_MAX_RECORDS);
  }

  get size(): number {
    return this._records.size;
  }

  get evicted(): number {
    return this._evicted;
  }

  get(id: string): Promise<SessionRecord | undefined> {
    return Promise.resolve(this._records.get(id));
  }

  set(id: string, record: SessionRecord): Promise<void> {
    this._write(id, record);
    return Promise.resolve();
  }

  update(id: string, record: SessionRecord): Promise<boolean> {
    if (!this._records.has(id)) {
      return Promise.resolve(false);
    }
    this._write(id, record);
    return Promise.resolve(true);
  }

  destroy(id: string): Promise<void> {
    this._records.delete(id);
    return Promise.resolve();
  }

  sweep(now: number): Promise<number> {
    // Every ended record, whatever the limit: deleting from memory costs nothing.
    let deleted = 0;
    for (const [id, record] of this._records) {
      if (record.expiresAt <= now) {
        this._records.delete(id);
        deleted++;
      }
    }
    return Promise.resolve(deleted);
  }

  /** Writes a record at the end of the order; a full store evicts the first one. */
  private _write(id: string, record: SessionRecord): void {
    this._records.delete(id);
    while (this._records.size >= this._maxRecords) {
      const first = this._records.keys().next();
      if (first.done === true) {
        break;
      }
      this._records.delete(first.value);
      this._evict();
    }
    this._records.set(id, record);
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
