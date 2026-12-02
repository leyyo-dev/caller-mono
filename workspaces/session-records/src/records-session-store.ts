import { randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { StoreValue } from '@leyyo/entity';
import { RecordCollection, RecordConflictError } from '@leyyo/entity-records';
import type { SessionRecord, SessionStore } from '@leyyo/caller-session';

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
  /** The entity store the sessions live in, by name; `main` when left out. */
  readonly store?: string;
  /**
   * How long the offset to the store's clock is used before it is read again, in milliseconds
   * (`clockRefreshMs` of the collection); 10 s by default, `0` reads the store's clock every time.
   */
  readonly clockRefreshMs?: number;
}

/**
 * The durable session store on the system records of `@leyyo/entity-records`: the collection
 * `caller.sessions` (`leyyo_caller_sessions`) on any entity store. Its clock is the store's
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
   * Finds the entity store and checks it has a clock and `expire` (`start()` of the record layer).
   * In development and test (`schemaSteps.isOnStart()` of `@leyyo/core`, `SCHEMA_ON_START`) it
   * makes the table and its indexes first; then it checks that they exist, so in staging and
   * production it stops until `leyyo run core.schema` (the step `records.caller.{store}`) made
   * them. Call it at bootstrap, after the entity store connects, so a missing store or table
   * fails the start; the first use finds the store too, without the check.
   * @throws {DeveloperError} `leyyo.entity.records.missing-collection`,
   * `leyyo.entity.store.not-found`, `leyyo.entity.store.no-capability`.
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

/** The session store on a record collection. */
class RecordsSessionStoreImpl implements RecordsSessionStore {
  readonly name: string;
  readonly isProcessLocal = false;
  readonly records: RecordCollection<SessionRecordBody>;

  constructor(options: RecordsSessionStoreOptions) {
    const store = options.store ?? 'main';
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

  async get(id: string): Promise<SessionRecord | undefined> {
    const found = await this.records.get(id);
    return found === undefined ? undefined : this._recordOf(found.value);
  }

  async set(id: string, record: SessionRecord): Promise<void> {
    const body = this._bodyOf(record);
    await this._retry(async () => {
      const done = await this.records.insertIfAbsent(id, body);
      if (!done.isInserted) {
        await this.records.update(id, body, done.record.revision);
      }
      return true;
    });
  }

  update(id: string, record: SessionRecord): Promise<boolean> {
    const body = this._bodyOf(record);
    return this._retry(async () => {
      // Only a live record: one that ended, or another call destroyed, is never made again.
      const found = await this.records.get(id);
      if (found === undefined) {
        return false;
      }
      await this.records.update(id, body, found.revision);
      return true;
    });
  }

  async destroy(id: string): Promise<void> {
    await this._retry(async () => {
      const found = await this.records.get(id);
      if (found !== undefined) {
        await this.records.remove(id, found.revision);
      }
      return true;
    });
  }

  expire(): Promise<number> {
    return this.records.expire();
  }

  sweep(): Promise<number> {
    return this.expire();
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
 * A new session store on the system records of an entity store:
 * `sessions.useStore(recordsSessionStore({ store: 'main' }))`. Its table is made by the step
 * `records.caller.{store}` of `leyyo run core.schema` (in development and test by `open()`); the
 * middleware's sweep removes the ended sessions.
 * @throws {DeveloperError} `leyyo.entity.records.invalid-name` for a configured table prefix that
 * makes the name too long (at the first use).
 */
export function recordsSessionStore(options: RecordsSessionStoreOptions = {}): RecordsSessionStore {
  return new RecordsSessionStoreImpl(options);
}
