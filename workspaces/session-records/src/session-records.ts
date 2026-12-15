import { DeveloperError } from '@leyyo/core';
import { sessions } from '@leyyo/caller-session';
import {
  recordsSessionStore,
  type RecordsSessionStore,
  type SessionCacheOptions,
} from './records-session-store.ts';

/** Where the sessions live on the system records. */
export interface SessionRecordsOptions {
  /** The record store the sessions live in, by name (`recordStores.get(store)` of `@leyyo/record`). */
  readonly store: string;
  /**
   * How long the offset to the store's clock is used before it is read again, in milliseconds
   * (`clockRefreshMs` of the collection); 10 s by default, `0` reads the store's clock every time.
   */
  readonly clockRefreshMs?: number;
  /**
   * Whether a session not found by its hashed key is looked up by its raw id too, the key of the
   * records written before the keys were hashed; `true` by default. Turn it off once one session
   * TTL (`CALLER_SESSION_TTL_MS`) passed since the upgrade.
   */
  readonly shouldReadRawIds?: boolean;
  /**
   * Reads the sessions through a cache-aside on a shared cache connection (`@leyyo/cache-aside`,
   * installed by the application); every write forgets the session. Left out, every read goes to
   * the database.
   */
  readonly cache?: SessionCacheOptions;
}

/**
 * The setup of a session store on the system records of `@leyyo/record`:
 * `SessionRecords.create().configure({ store: 'main' }).attach()`; the session middleware then
 * keeps the sessions in the collection `caller.sessions` of that record store.
 */
export class SessionRecords {
  private _options: SessionRecordsOptions | undefined;

  private constructor(private readonly _name: string) {}

  /** Starts the setup of the session store of a name (`main` by default, the one used). */
  static create(name = 'main'): SessionRecords {
    return new SessionRecords(name);
  }

  /**
   * Names the record store and the tuning of its clock.
   * @throws {DeveloperError} `leyyo.caller.session.records.configured` when called twice.
   */
  configure(options: SessionRecordsOptions): this {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.session.records.configured',
        `The session store ${this._name} is configured`,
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
   * Adds the store to `sessions`; it finds its record store at its first use (`open()` at
   * bootstrap checks the table at once).
   * @throws {DeveloperError} `leyyo.caller.session.records.not-configured` without `configure`,
   * and the errors of `sessions.attach`.
   */
  attach(): RecordsSessionStore {
    const options = this._options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.caller.session.records.not-configured',
        `The session store ${this._name} names no record store`,
        {
          name: this._name,
          fix: `SessionRecords.create('${this._name}').configure({ store: 'main' }).attach()`,
        },
      );
    }
    return sessions.attach(this._name, recordsSessionStore(options));
  }
}
