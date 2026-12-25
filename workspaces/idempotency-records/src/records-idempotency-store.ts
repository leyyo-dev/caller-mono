import { DeveloperError, logger } from '@leyyo/core';
import type { EntityLoop } from '@leyyo/entity';
import { RecordCollection, RecordConflictError, type StoreValue } from '@leyyo/record';
import type { IdempotencyStore, StoredIdempotencyRecord } from '@leyyo/caller-idempotency';

/** The namespace of the collection: the table is `{prefix}caller_idempotency`. */
export const IDEMPOTENCY_RECORDS_NAMESPACE = 'caller';
/** The name of the collection in its namespace. */
export const IDEMPOTENCY_RECORDS_NAME = 'idempotency';

/** A record of a key as the collection keeps it: the value of idempotency and when it ends. */
export interface IdempotencyRecordBody extends StoreValue {
  /** The value as idempotency wrote it; never read into. */
  readonly value: Readonly<Record<string, unknown>>;
  /** When the record ends, in milliseconds since the epoch by the store's clock; the TTL field. */
  readonly expiresAt: number;
}

/** Options of `recordsIdempotencyStore`. */
export interface RecordsIdempotencyStoreOptions {
  /** The record store the records live in, by name; `main` when left out. */
  readonly store?: string;
  /**
   * How often the started store removes the ended records (`expire`), in milliseconds; 10 minutes
   * by default. An ended record reads as absent at once, so this only frees space.
   */
  readonly expireEveryMs?: number;
  /**
   * How long the offset to the store's clock is used before it is read again, in milliseconds
   * (`clockRefreshMs` of the collection); 10 s by default, `0` reads the store's clock every time.
   */
  readonly clockRefreshMs?: number;
}

/**
 * The durable store of idempotency keys on the system records of `@leyyo/record`: the
 * collection `caller.idempotency` (`leyyo_caller_idempotency`) on any record store. It is also a
 * loop of `@leyyo/entity`, added by `IdempotencyRecords.attach()`: started, it removes the ended
 * records every `expireEveryMs`; on a platform cron, each tick removes them once.
 */
export interface RecordsIdempotencyStore extends IdempotencyStore, EntityLoop {
  /** The record collection, for a schema plan or a look at the records. */
  readonly records: RecordCollection<IdempotencyRecordBody>;
  /**
   * Finds the record store and checks it has a clock and `expire` (`start()` of the record
   * layer); idempotency calls it before its first use. In development and test
   * (`schemaSteps.isOnStart()` of `@leyyo/core`, `SCHEMA_ON_START`) it makes the table and its
   * indexes first; then it checks that they exist, so in staging and production it stops until
   * `leyyo run core.schema` (the step `records.caller.{store}`) made them.
   * @throws {DeveloperError} `leyyo.record.missing-collection`,
   * `leyyo.record.store.not-found`, `leyyo.record.store.no-capability`.
   */
  open(): Promise<void>;
  /**
   * Creates the table or collection and its indexes unless they exist (`ensure()` of the record
   * layer), never on every connect: the step `records.caller.{store}` of `leyyo run core.schema`
   * does it, and in development and test the start.
   */
  ensure(): Promise<void>;
  /** Removes the ended records now; how many went (`-1` when the store does not say). */
  expire(): Promise<number>;
  /**
   * Checks the record store and its table (as `open` does, making the table first in development
   * and test) and starts removing the ended records every `expireEveryMs`; `entityLoops` calls it
   * when the application is ready. Starting twice starts once; a start that stops starts no loop.
   * @throws {DeveloperError} `leyyo.record.missing-collection`,
   * `leyyo.record.store.not-found`, `leyyo.record.store.no-capability`.
   */
  start(): Promise<void>;
  /** Stops removing the ended records and waits for a removal that runs. */
  stop(): Promise<void>;
  /**
   * Removes the ended records once, unless the store was started (it removes them itself) or
   * `deadline` passed: a tick of a platform cron (`entityLoops.tick`).
   */
  tick(deadline: Date | undefined): Promise<number | undefined>;
}

const DEFAULT_EXPIRE_EVERY_MS = 600_000;
const log = logger.named('leyyo.caller.idempotency.records');

/** The idempotency store on a record collection. */
class RecordsIdempotencyStoreImpl implements RecordsIdempotencyStore {
  readonly name: string;
  readonly records: RecordCollection<IdempotencyRecordBody>;
  private readonly _expireEveryMs: number;
  private _timer: ReturnType<typeof setInterval> | undefined;
  private _running: Promise<unknown> | undefined;

  constructor(options: RecordsIdempotencyStoreOptions) {
    const store = options.store ?? 'main';
    this._expireEveryMs = options.expireEveryMs ?? DEFAULT_EXPIRE_EVERY_MS;
    if (!Number.isSafeInteger(this._expireEveryMs) || this._expireEveryMs < 1) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.invalid-number',
        `expireEveryMs of the records idempotency store is a whole number of at least 1: ${String(this._expireEveryMs)}`,
        {
          name: 'expireEveryMs',
          value: this._expireEveryMs,
          hint: 'It is how often the ended records are removed, in milliseconds.',
          fix: 'Leave it out for 10 minutes, or give e.g. { expireEveryMs: 300_000 }.',
        },
      );
    }
    this.name = `records:${store}`;
    this.records = RecordCollection.define<IdempotencyRecordBody>({
      namespace: IDEMPOTENCY_RECORDS_NAMESPACE,
      name: IDEMPOTENCY_RECORDS_NAME,
      store,
      // Other pods must see a key at once, and a rollback of the caller must not forget it.
      shouldJoinTransaction: false,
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

  async get(key: string): Promise<StoredIdempotencyRecord | undefined> {
    const found = await this.records.get(key);
    return found === undefined ? undefined : { value: found.value.value, revision: found.revision };
  }

  async insert(
    key: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined> {
    const done = await this.records.insertIfAbsent(key, await this._body(value, ttlMs));
    return done.isInserted ? done.record.revision : undefined;
  }

  async update(
    key: string,
    revision: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined> {
    if (!(await this._isAt(key, revision))) {
      return undefined;
    }
    try {
      return (await this.records.update(key, await this._body(value, ttlMs), revision)).revision;
    } catch (e) {
      if (e instanceof RecordConflictError) {
        return undefined;
      }
      throw e;
    }
  }

  async remove(key: string, revision: string): Promise<boolean> {
    if (!(await this._isAt(key, revision))) {
      return false;
    }
    try {
      await this.records.remove(key, revision);
      return true;
    } catch (e) {
      if (e instanceof RecordConflictError) {
        return false;
      }
      throw e;
    }
  }

  expire(): Promise<number> {
    return this.records.expire();
  }

  async start(): Promise<void> {
    await this.records.start();
    if (this._timer !== undefined) {
      return;
    }
    this._timer = setInterval(() => {
      this._expireInLoop();
    }, this._expireEveryMs);
    this._timer.unref();
  }

  async stop(): Promise<void> {
    if (this._timer !== undefined) {
      clearInterval(this._timer);
      this._timer = undefined;
    }
    await this._running;
  }

  async tick(deadline: Date | undefined): Promise<number | undefined> {
    if (this._timer !== undefined || (deadline !== undefined && Date.now() >= deadline.getTime())) {
      return undefined;
    }
    return this.expire();
  }

  /** One removal of the started loop; one at a time, a failure logged. */
  private _expireInLoop(): void {
    if (this._running !== undefined) {
      return;
    }
    this._running = this.expire()
      .catch((e: unknown) => {
        log.warn('the ended idempotency records could not be removed', e, { store: this.name });
      })
      .finally(() => {
        this._running = undefined;
      });
  }

  /**
   * Whether the live record of `key` is at `revision`. A write by revision alone would also take
   * an ended record nobody wrote over, which the contract treats as absent.
   */
  private async _isAt(key: string, revision: string): Promise<boolean> {
    return (await this.records.get(key))?.revision === revision;
  }

  /** The body of a record living `ttlMs` from now, by the store's clock. */
  private async _body(
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<IdempotencyRecordBody> {
    return { value, expiresAt: (await this.records.now()) + ttlMs };
  }
}

/**
 * A new idempotency store on the system records of a record store; `IdempotencyRecords` makes and
 * attaches it, tests make it here. Its table is made by the step `records.caller.{store}` of
 * `leyyo run core.schema` (in development and test by the start).
 * @throws {DeveloperError} `leyyo.caller.idempotency.invalid-number` for an `expireEveryMs` below
 * 1, `leyyo.record.invalid-name` for a configured table prefix that makes the name too
 * long (at the first use).
 */
export function recordsIdempotencyStore(
  options: RecordsIdempotencyStoreOptions = {},
): RecordsIdempotencyStore {
  return new RecordsIdempotencyStoreImpl(options);
}
