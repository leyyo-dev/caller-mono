import { createHash, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { RecordCollection, RecordConflictError, type StoreValue } from '@leyyo/record';
import type { SessionRecord, SessionStore } from '@leyyo/caller-session';
import type { CacheAside } from '@leyyo/cache-aside';

/** The namespace of the collection: the table is `{prefix}caller_sessions`. */
export const SESSION_RECORDS_NAMESPACE = 'caller';
/** The name of the collection in its namespace. */
export const SESSION_RECORDS_NAME = 'sessions';

/** A session as the collection keeps it. */
export interface SessionRecordBody extends StoreValue {
  /** The values of the session, as the middleware wrote them. */
  readonly data: Readonly<Record<string, unknown>>;
  /** When the session ends, in milliseconds since the epoch by the store's clock; the TTL field. */
  readonly expiresAt: number;
  /** When the session was made, by the store's clock; left out by a record without one. */
  readonly createdAt?: number;
}

/** Options of `recordsSessionStore`. */
export interface RecordsSessionStoreOptions {
  /** The record store the sessions live in, by name; `main` when left out. */
  readonly store?: string;
  /**
   * How long the offset to the store's clock is used before it is read again, in milliseconds
   * (`clockRefreshMs` of the collection); 10 s by default, `0` reads the store's clock every time.
   */
  readonly clockRefreshMs?: number;
  /**
   * Whether a session not found by its hashed key is looked up by its raw id too, the key of the
   * records written before the keys were hashed (up to 2.0.7); `true` by default. Such a
   * record is moved to its hashed key at its next write and removed with the session. Turn it off
   * once one session TTL (`CALLER_SESSION_TTL_MS`) passed since the upgrade: every record of a raw
   * id has ended by then.
   */
  readonly shouldReadRawIds?: boolean;
  /**
   * Reads sessions through a cache-aside of `@leyyo/cache-aside` (the leyyo `cas` rule): a session
   * and its "not found" are kept on a shared cache connection, so a call reaches the database only
   * on a miss; every write (`set`, `update`, `destroy`) forgets it after the database took it.
   * Left out, every read goes to the database. Only a shared cache: a copy per pod would keep a
   * session another pod destroyed (a sign-out) alive until its TTL.
   */
  readonly cache?: SessionCacheOptions;
}

/** The cache-aside of `RecordsSessionStoreOptions.cache`. */
export interface SessionCacheOptions {
  /** The cache connection; `main` when left out. */
  readonly connection?: string;
  /** How long a session is kept, in seconds; 600 by default. */
  readonly ttlSeconds?: number;
  /** How long a "not found" is kept, in seconds; 300 by default. */
  readonly missingTtlSeconds?: number;
  /**
   * How far the clocks of two pods may be apart, in milliseconds (`clockSkewMs` of the
   * cache-aside); 1000 by default. A read within it after a write goes to the database.
   */
  readonly clockSkewMs?: number;
}

/**
 * The durable session store on the system records of `@leyyo/record`: the collection
 * `caller.sessions` (`leyyo_caller_sessions`) on any record store. A record's key is the SHA-256
 * of the session id (`keyOf`), never the id itself, so a read-only leak of the table or a backup
 * hands over no live session: the id is in the cookie only. Its clock is the store's
 * (`now()`), so the middleware ends a session at the same moment on every pod, and its sweep is
 * the collection's `expire`.
 */
export interface RecordsSessionStore extends SessionStore {
  /** `records:{store}`, for logs. */
  readonly name: string;
  /** Never: the sessions are in the database, shared by every instance. */
  readonly isProcessLocal: false;
  /** The record collection, for a schema plan or a look at the records. */
  readonly records: RecordCollection<SessionRecordBody>;
  /**
   * The key of a session's record: `sha256:` and the SHA-256 of the id, in base64url
   * (`sha256:Xk…`, 50 characters); the prefix keeps it apart from the raw ids of older records.
   */
  keyOf(id: string): string;
  /**
   * Finds the record store and checks it has a clock and `expire` (`start()` of the record layer).
   * In development and test (`schemaSteps.isOnStart()` of `@leyyo/core`, `SCHEMA_ON_START`) it
   * makes the table and its indexes first; then it checks that they exist, so in staging and
   * production it stops until `leyyo run core.schema` (the step `records.caller.{store}`) made
   * them. Call it at bootstrap, after the record store connects, so a missing store or table
   * fails the start; the first use finds the store too, without the check.
   * @throws {DeveloperError} `leyyo.record.missing-collection`,
   * `leyyo.record.store.not-found`, `leyyo.record.store.no-capability`.
   */
  open(): Promise<void>;
  /**
   * Creates the table or collection and its indexes unless they exist (`ensure()` of the record
   * layer), never on every connect: the step `records.caller.{store}` of `leyyo run core.schema`
   * does it, and in development and test `open()`.
   */
  ensure(): Promise<void>;
  /** The store's clock, in milliseconds since the epoch. */
  now(): Promise<number>;
  /** Removes the ended sessions now; how many went (`-1` when the store does not say). */
  expire(): Promise<number>;
  /**
   * The sweep of the middleware (`CALLER_SESSION_SWEEP_INTERVAL_MS`): `expire()`, which removes
   * every ended session by the store's clock; `now` and `limit` are not needed for that.
   */
  sweep(now: number, limit: number): Promise<number>;
}

/**
 * How often a write that lost a race (another call wrote the session between the read and the
 * write) is tried in all before its `RecordConflictError` is thrown: each round one of the
 * writers wins, so this many calls of one session may write it at the same moment.
 */
const MAX_ATTEMPTS = 10;
/** The most a retry waits, in milliseconds, picked at random so the writers spread out. */
const MAX_JITTER_MS = 5;
/** The start of a hashed key; a session id (base64url) never has it, so no id reads one raw. */
const KEY_PREFIX = 'sha256:';

/** The session store on a record collection. */
class RecordsSessionStoreImpl implements RecordsSessionStore {
  readonly name: string;
  readonly isProcessLocal = false;
  readonly records: RecordCollection<SessionRecordBody>;
  private readonly _shouldReadRawIds: boolean;
  private readonly _cacheOptions: SessionCacheOptions | undefined;
  private _aside: Promise<CacheAside<SessionRecord>> | undefined;

  constructor(options: RecordsSessionStoreOptions) {
    const store = options.store ?? 'main';
    this._shouldReadRawIds = options.shouldReadRawIds ?? true;
    this._cacheOptions = options.cache;
    this.name = `records:${store}`;
    this.records = RecordCollection.define<SessionRecordBody>({
      namespace: SESSION_RECORDS_NAMESPACE,
      name: SESSION_RECORDS_NAME,
      store,
      ttl: 'expiresAt',
      ...(options.clockRefreshMs === undefined ? {} : { clockRefreshMs: options.clockRefreshMs }),
    });
  }

  open(): Promise<void> {
    return this.records.start();
  }

  ensure(): Promise<void> {
    return this.records.ensure();
  }

  now(): Promise<number> {
    return this.records.now();
  }

  keyOf(id: string): string {
    return `${KEY_PREFIX}${createHash('sha256').update(id).digest('base64url')}`;
  }

  async get(id: string): Promise<SessionRecord | undefined> {
    const key = this.keyOf(id);
    const aside = await this._asideOf();
    // The cache is keyed by the hashed key, never by the id: a look at the cache hands over no
    // live session either. A record of a raw id is read past the cache; it moves at its next write.
    const found = aside === undefined ? await this._load(key) : await aside.read(key);
    if (found !== undefined || !this._isRawReadable(id)) {
      return found;
    }
    const raw = await this.records.get(id);
    return raw === undefined ? undefined : this._recordOf(raw.value);
  }

  async set(id: string, record: SessionRecord): Promise<void> {
    const key = this.keyOf(id);
    const body = this._bodyOf(record);
    await this._retry(async () => {
      const done = await this.records.insertIfAbsent(key, body);
      if (!done.isInserted) {
        await this.records.update(key, body, done.record.revision);
      }
      return true;
    });
    await this._dropRaw(id);
    await this._forget(key);
  }

  async update(id: string, record: SessionRecord): Promise<boolean> {
    const key = this.keyOf(id);
    const body = this._bodyOf(record);
    const isDone = await this._retry(async () => {
      // Only a live record: one that ended, or another call destroyed, is never made again.
      const found = await this.records.get(key);
      if (found !== undefined) {
        await this.records.update(key, body, found.revision);
        return true;
      }
      // A live record of the raw id moves to the hashed key.
      const raw = this._isRawReadable(id) ? await this.records.get(id) : undefined;
      if (raw === undefined) {
        return false;
      }
      const done = await this.records.insertIfAbsent(key, body);
      if (!done.isInserted) {
        await this.records.update(key, body, done.record.revision);
      }
      await this._dropRaw(id);
      return true;
    });
    if (isDone) {
      await this._forget(key);
    }
    return isDone;
  }

  async destroy(id: string): Promise<void> {
    const key = this.keyOf(id);
    await this._retry(async () => {
      const found = await this.records.get(key);
      if (found !== undefined) {
        await this.records.remove(key, found.revision);
      }
      return true;
    });
    await this._dropRaw(id);
    await this._forget(key);
  }

  expire(): Promise<number> {
    return this.records.expire();
  }

  sweep(): Promise<number> {
    return this.expire();
  }

  /** The session of a hashed key in the database; `undefined` when there is none. */
  private async _load(key: string): Promise<SessionRecord | undefined> {
    const found = await this.records.get(key);
    return found === undefined ? undefined : this._recordOf(found.value);
  }

  /** The cache-aside of the sessions, made at its first use; `undefined` without `cache`. */
  private _asideOf(): Promise<CacheAside<SessionRecord>> | undefined {
    const options = this._cacheOptions;
    if (options === undefined) {
      return undefined;
    }
    this._aside ??= import('@leyyo/cache-aside').then(
      ({ CacheAside }) =>
        new CacheAside<SessionRecord>({
          name: 'caller-session',
          load: (key) => this._load(key),
          ...(options.connection === undefined ? {} : { cache: options.connection }),
          ...(options.ttlSeconds === undefined ? {} : { ttlSeconds: options.ttlSeconds }),
          ...(options.missingTtlSeconds === undefined
            ? {}
            : { missingTtlSeconds: options.missingTtlSeconds }),
          ...(options.clockSkewMs === undefined ? {} : { clockSkewMs: options.clockSkewMs }),
        }),
    );
    return this._aside;
  }

  /** Drops a session and its "not found" from the cache, after a write the database took. */
  private async _forget(key: string): Promise<void> {
    const aside = await this._asideOf();
    await aside?.forget([key]);
  }

  /** Whether `id` may be read as a raw key: while `shouldReadRawIds`, and never a hashed key. */
  private _isRawReadable(id: string): boolean {
    return this._shouldReadRawIds && !id.startsWith(KEY_PREFIX);
  }

  /** Removes the record of the raw id, when `shouldReadRawIds` and one is there. */
  private async _dropRaw(id: string): Promise<void> {
    if (!this._isRawReadable(id)) {
      return;
    }
    await this._retry(async () => {
      const found = await this.records.get(id);
      if (found !== undefined) {
        await this.records.remove(id, found.revision);
      }
      return true;
    });
  }

  /**
   * Runs a write that reads the revision it writes at; one that lost the race to another call is
   * read and written again after a short random wait, `MAX_ATTEMPTS` times in all, so the last
   * writer wins as on the other stores.
   */
  private async _retry(write: () => Promise<boolean>): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await write();
      } catch (e) {
        if (!(e instanceof RecordConflictError) || attempt >= MAX_ATTEMPTS) {
          throw e;
        }
        await sleep(randomInt(MAX_JITTER_MS + 1));
      }
    }
  }

  /** The body of a session; `createdAt` only when the record has one. */
  private _bodyOf(record: SessionRecord): SessionRecordBody {
    return {
      data: record.data,
      expiresAt: record.expiresAt,
      ...(record.createdAt === undefined ? {} : { createdAt: record.createdAt }),
    };
  }

  /** The session of a body as the collection gave it. */
  private _recordOf(body: SessionRecordBody): SessionRecord {
    const data: unknown = body.data;
    return {
      data: typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {},
      expiresAt: body.expiresAt,
      ...(typeof body.createdAt === 'number' ? { createdAt: body.createdAt } : {}),
    };
  }
}

/**
 * A new session store on the system records of a record store; `SessionRecords` makes and
 * attaches it, tests make it here. Its table is made by the step
 * `records.caller.{store}` of `leyyo run core.schema` (in development and test by `open()`); the
 * middleware's sweep removes the ended sessions.
 * @throws {DeveloperError} `leyyo.record.invalid-name` for a configured table prefix that
 * makes the name too long (at the first use).
 */
export function recordsSessionStore(options: RecordsSessionStoreOptions = {}): RecordsSessionStore {
  return new RecordsSessionStoreImpl(options);
}
