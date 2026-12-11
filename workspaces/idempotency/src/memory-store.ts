import type { IdempotencyStore, StoredIdempotencyRecord } from './store.ts';

/** A clock in milliseconds since the epoch; a test moves a fake one to end records. */
export interface IdempotencyClock {
  now(): number;
}

/** Options of `memoryIdempotencyStore`. */
export interface MemoryIdempotencyStoreOptions {
  /** The clock of the store; `Date.now` by default. */
  readonly clock?: IdempotencyClock;
  /**
   * The most records it keeps (10,000 by default); when full, the one written longest ago goes,
   * so a test that runs long never grows the process without end.
   */
  readonly maxRecords?: number;
}

/** The store of one process, in memory, with what a test reads of it. */
export interface MemoryIdempotencyStore extends IdempotencyStore {
  /** The live records it keeps now. */
  readonly size: number;
  /** The keys of the live records. */
  keys(): string[];
  /** The value of a live record as it is stored (to check what reaches the store). */
  peek(key: string): Readonly<Record<string, unknown>> | undefined;
}

/** A record as the store keeps it. */
interface Entry {
  readonly value: Readonly<Record<string, unknown>>;
  readonly revision: string;
  readonly expiresAt: number;
}

const systemClock: IdempotencyClock = { now: () => Date.now() };

/**
 * The store of one process, in memory, for tests and scripts: the pods of an application would
 * each keep their own keys and a restart loses them, so a service never runs on it. Values are
 * copied in and out (`structuredClone`), as a database would.
 */
class MemoryIdempotencyStoreImpl implements MemoryIdempotencyStore {
  readonly name = 'memory';
  private readonly _clock: IdempotencyClock;
  private readonly _maxRecords: number;
  private readonly _records = new Map<string, Entry>();
  private _revision = 0;

  constructor(options: MemoryIdempotencyStoreOptions) {
    this._clock = options.clock ?? systemClock;
    this._maxRecords = Math.max(1, options.maxRecords ?? 10_000);
  }

  get size(): number {
    const now = this._clock.now();
    return [...this._records.values()].filter((e) => e.expiresAt > now).length;
  }

  open(): Promise<void> {
    return Promise.resolve();
  }

  now(): Promise<number> {
    return Promise.resolve(this._clock.now());
  }

  keys(): string[] {
    return [...this._records.keys()].filter((k) => this._live(k) !== undefined);
  }

  peek(key: string): Readonly<Record<string, unknown>> | undefined {
    const entry = this._live(key);
    return entry === undefined ? undefined : structuredClone(entry.value);
  }

  get(key: string): Promise<StoredIdempotencyRecord | undefined> {
    const entry = this._live(key);
    return Promise.resolve(
      entry === undefined
        ? undefined
        : { value: structuredClone(entry.value), revision: entry.revision },
    );
  }

  insert(
    key: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined> {
    if (this._live(key) !== undefined) {
      return Promise.resolve(undefined);
    }
    return Promise.resolve(this._write(key, value, ttlMs));
  }

  update(
    key: string,
    revision: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined> {
    if (this._live(key)?.revision !== revision) {
      return Promise.resolve(undefined);
    }
    return Promise.resolve(this._write(key, value, ttlMs));
  }

  remove(key: string, revision: string): Promise<boolean> {
    if (this._live(key)?.revision !== revision) {
      return Promise.resolve(false);
    }
    this._records.delete(key);
    return Promise.resolve(true);
  }

  /** The record of `key` while it lives; an ended one is dropped. */
  private _live(key: string): Entry | undefined {
    const entry = this._records.get(key);
    if (entry !== undefined && entry.expiresAt <= this._clock.now()) {
      this._records.delete(key);
      return undefined;
    }
    return entry;
  }

  /** Writes a record at the end of the order; a full store drops the first one. */
  private _write(key: string, value: Readonly<Record<string, unknown>>, ttlMs: number): string {
    this._records.delete(key);
    while (this._records.size >= this._maxRecords) {
      const first = this._records.keys().next();
      if (first.done === true) {
        break;
      }
      this._records.delete(first.value);
    }
    this._revision++;
    const revision = String(this._revision);
    this._records.set(key, {
      value: structuredClone(value),
      revision,
      expiresAt: this._clock.now() + ttlMs,
    });
    return revision;
  }
}

/**
 * A new store in memory, for a store suite or a test that reads it; `idempotency.attachMemory()`
 * attaches one.
 */
export function memoryIdempotencyStore(
  options: MemoryIdempotencyStoreOptions = {},
): MemoryIdempotencyStore {
  return new MemoryIdempotencyStoreImpl(options);
}
