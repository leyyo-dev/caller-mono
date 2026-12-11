import { DeveloperError } from '@leyyo/core';
import { entityLoops } from '@leyyo/entity';
import { idempotency } from '@leyyo/caller-idempotency';
import {
  recordsIdempotencyStore,
  type RecordsIdempotencyStore,
} from './records-idempotency-store.ts';

/** Where the idempotency keys live on the system records, and how often ended ones are removed. */
export interface IdempotencyRecordsOptions {
  /** The record store the records live in, by name (`recordStores.get(store)` of `@leyyo/record`). */
  readonly store: string;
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
 * The setup of an idempotency store on the system records of `@leyyo/record`:
 * `IdempotencyRecords.create().configure({ store: 'main' }).attach()`; `@Idempotent` routes then
 * keep their keys in the collection `caller.idempotency` of that record store. The store joins
 * `entityLoops` of `@leyyo/entity`, which starts it with the application (its table checked, the
 * ended records removed every `expireEveryMs`).
 */
export class IdempotencyRecords {
  private _options: IdempotencyRecordsOptions | undefined;

  private constructor(private readonly _name: string) {}

  /** Starts the setup of the idempotency store of a name (`main` by default, the one used). */
  static create(name = 'main'): IdempotencyRecords {
    return new IdempotencyRecords(name);
  }

  /**
   * Names the record store and the tuning of the expiry.
   * @throws {DeveloperError} `leyyo.caller.idempotency.records.configured` when called twice.
   */
  configure(options: IdempotencyRecordsOptions): this {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.records.configured',
        `The idempotency store ${this._name} is configured`,
        {
          name: this._name,
          fix: 'Call configure once per setup.',
        },
      );
    }
    this._options = options;
    return this;
  }

  /**
   * Adds the store to `idempotency` and to `entityLoops`; it opens with the application.
   * @throws {DeveloperError} `leyyo.caller.idempotency.records.not-configured` without
   * `configure`, `leyyo.caller.idempotency.invalid-number` for an `expireEveryMs` below 1, and the
   * errors of `idempotency.attach`.
   */
  attach(): RecordsIdempotencyStore {
    const options = this._options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.records.not-configured',
        `The idempotency store ${this._name} names no record store`,
        {
          name: this._name,
          fix: `IdempotencyRecords.create('${this._name}').configure({ store: 'main' }).attach()`,
        },
      );
    }
    const store = idempotency.attach(this._name, recordsIdempotencyStore(options));
    return entityLoops.add(store);
  }
}
