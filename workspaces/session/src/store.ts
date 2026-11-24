import { logger, NotFoundError } from '@leyyo/core';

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

/**
 * The part of a document collection of `@leyyo/document` the store uses
 * (`documents.get().collection('sessions')`), so this package needs no document package.
 */
export interface SessionCollection {
  get(key: string): Promise<{ readonly value: unknown } | undefined>;
  upsert(key: string, value: Record<string, unknown>): Promise<unknown>;
  /** Replaces a document; throws `NotFoundError` of `@leyyo/core` when there is none. */
  replace(key: string, value: Record<string, unknown>): Promise<unknown>;
  /** Removes a document; a `NotFoundError` (another instance removed it first) is ignored. */
  remove(key: string): Promise<void>;
  /**
   * The documents that match `where`, at most `limit`: the sweep reads the ended sessions with it
   * (`expiresAt` less than now). Without it ended sessions are deleted only when met.
   */
  find?(query: SessionQuery): Promise<readonly { readonly key: string }[]>;
}

/** The query the sweep of the document store runs: the sessions that ended before a time. */
export interface SessionQuery {
  readonly where: readonly {
    readonly path: string;
    readonly op: 'lt';
    readonly values: readonly number[];
  }[];
  readonly select: readonly string[];
  readonly limit: number;
}

/** Makes the stores the middleware keeps sessions in. */
export interface SessionStores {
  /**
   * Sessions in the memory of the process: tests and a single instance on a developer machine.
   * At most `maxRecords` (100,000) sessions; the sweep deletes the ended ones.
   */
  memory(options?: MemorySessionOptions): MemorySessionStore;
  /**
   * Sessions in a document collection of the database (the leyyo rule: data that must survive is
   * written to the database, never to a cache only): `sessionStores.document(collection)`.
   */
  document(collection: SessionCollection): SessionStore;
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
      hint: 'Raise CALLER_SESSION_MAX_RECORDS, or keep sessions in the database: sessions.useStore(sessionStores.document(collection)).',
    });
    this._warnedAt = now;
    this._evictedSinceWarn = 0;
  }
}

class DocumentSessionStore implements SessionStore {
  constructor(private readonly _collection: SessionCollection) {
    if (_collection.find === undefined) {
      log.warn('session store cannot delete ended sessions', {
        hint: 'The collection has no find, so an ended session stays until its id is presented again; pass a collection of @leyyo/document, or let the database expire documents by expiresAt.',
      });
    }
  }

  async get(id: string): Promise<SessionRecord | undefined> {
    const found = await this._collection.get(id);
    const value = found?.value as
      { data?: unknown; expiresAt?: unknown; createdAt?: unknown } | undefined;
    if (value === undefined || typeof value.expiresAt !== 'number') {
      return undefined;
    }
    const data = typeof value.data === 'object' && value.data !== null ? value.data : {};
    return {
      data: data as Record<string, unknown>,
      expiresAt: value.expiresAt,
      ...(typeof value.createdAt === 'number' ? { createdAt: value.createdAt } : {}),
    };
  }

  async set(id: string, record: SessionRecord): Promise<void> {
    await this._collection.upsert(id, this._documentOf(record));
  }

  async update(id: string, record: SessionRecord): Promise<boolean> {
    try {
      await this._collection.replace(id, this._documentOf(record));
      return true;
    } catch (e) {
      // DocumentMissingError of @leyyo/document is a NotFoundError: the session is gone.
      if (e instanceof NotFoundError) {
        return false;
      }
      throw e;
    }
  }

  async destroy(id: string): Promise<void> {
    await this._remove(id);
  }

  async sweep(now: number, limit: number): Promise<number> {
    const find = this._collection.find?.bind(this._collection);
    if (find === undefined) {
      return 0;
    }
    const ended = await find({
      where: [{ path: 'expiresAt', op: 'lt', values: [now] }],
      select: ['expiresAt'],
      limit,
    });
    for (const { key } of ended) {
      await this._remove(key);
    }
    return ended.length;
  }

  /** The document of a session; `createdAt` only when the record has one. */
  private _documentOf(record: SessionRecord): Record<string, unknown> {
    return {
      data: record.data,
      expiresAt: record.expiresAt,
      ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
    };
  }

  /** Removes a document; one another instance removed first is gone already. */
  private async _remove(id: string): Promise<void> {
    try {
      await this._collection.remove(id);
    } catch (e) {
      if (!(e instanceof NotFoundError)) {
        throw e;
      }
    }
  }
}

class SessionStoresImpl implements SessionStores {
  memory(options: MemorySessionOptions = {}): MemorySessionStore {
    return new MemorySessionStoreImpl(options);
  }

  document(collection: SessionCollection): SessionStore {
    return new DocumentSessionStore(collection);
  }
}

/** The stores of sessions: `sessionStores.memory()`, `sessionStores.document(collection)`. */
export const sessionStores: SessionStores = new SessionStoresImpl();
