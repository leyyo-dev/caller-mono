/** A record as a store gives it back: its value and the revision a guarded write names. */
export interface StoredIdempotencyRecord {
  /** The value as it was written; the store never reads into it. */
  readonly value: Readonly<Record<string, unknown>>;
  /** Changes with every write; `update` and `remove` take effect only while it is the same. */
  readonly revision: string;
}

/**
 * Where the records of idempotency keys are kept. The application attaches one
 * (`IdempotencyRecords.create().configure({ store: 'main' }).attach()` of
 * `@leyyo/caller-idempotency-records`, or `idempotency.attach(name, store)`); the memory store is
 * `idempotency.attachMemory()`. The contract is small on purpose, so any store of records with a
 * revision and an expiry can carry it (a durable store of the database, never a cache only).
 *
 * - Keys are lower-case hex SHA-256 digests (64 characters); values are plain JSON objects.
 * - Every write is atomic for its key, also across pods: of many `insert`s of one key, one
 *   succeeds.
 * - A record lives `ttlMs` from its last write, by the clock of the store; an ended record is
 *   absent for every method (`get` answers `undefined`, `insert` writes over it).
 */
export interface IdempotencyStore {
  /** For logs: `memory`, `records:main`. */
  readonly name: string;
  /** Resolves what the store is plugged into and checks it; called once, before the first use. */
  open(): Promise<void>;
  /** The clock of the store, in milliseconds since the epoch. */
  now(): Promise<number>;
  /** The record of `key`, or `undefined` when there is none or it ended. */
  get(key: string): Promise<StoredIdempotencyRecord | undefined>;
  /**
   * Writes the record of `key` when there is none (an ended one counts as none): its revision, or
   * `undefined` when a live record is there.
   */
  insert(
    key: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined>;
  /**
   * Replaces the record of `key` while its revision is `revision`, living `ttlMs` from now: the
   * new revision, or `undefined` when the record changed, ended or is gone.
   */
  update(
    key: string,
    revision: string,
    value: Readonly<Record<string, unknown>>,
    ttlMs: number,
  ): Promise<string | undefined>;
  /** Removes the record of `key` while its revision is `revision`; whether it did. */
  remove(key: string, revision: string): Promise<boolean>;
}
