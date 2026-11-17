import { Config, Field } from '@leyyo/core';

/**
 * Sessions of HTTP calls: `CALLER_SESSION=off` turns the middleware off (no session is read or
 * written). The cookie gets the defaults of `@leyyo/caller-cookie` (`Secure`, `HttpOnly`, ...).
 */
@Config('leyyo.caller.CallerSessionConfig', { prefix: 'CALLER_SESSION', switchable: true })
export class CallerSessionConfig {
  /** The name of the cookie that holds the session id. */
  @Field('leyyo.core.PlainText') cookieName = 'sid';
  /** How long a session lives without a call, in milliseconds; one day by default. */
  @Field('leyyo.core.Integer') ttlMs = 86_400_000;
  /** Every call moves the end of the session forward (`ttlMs` from the call). */
  @Field('boolean') isRolling = true;
  /**
   * How often ended sessions are deleted from the store, in milliseconds; one minute by default,
   * `0` turns the sweep off. Read when the sweep starts (the first call with a session).
   */
  @Field('leyyo.core.Integer') sweepIntervalMs = 60_000;
  /** The most ended sessions one sweep deletes from a database store (one query, then removes). */
  @Field('leyyo.core.Integer') sweepBatch = 1_000;
  /**
   * The most sessions the default memory store keeps; when full, the one written longest ago is
   * evicted (counted and logged). The document store is not bounded by it.
   */
  @Field('leyyo.core.Integer') maxRecords = 100_000;
}
