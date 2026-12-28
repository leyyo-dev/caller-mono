import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * Sessions of HTTP calls: `CALLER_SESSION=off` turns the middleware off (no session is read or
 * written). The cookie gets the defaults of `@leyyo/caller-cookie` (`Secure`, `HttpOnly`, ...).
 */
@Config(FQN, { prefix: 'CALLER_SESSION', switchable: true })
export class CallerSessionConfig {
  /**
   * The name of the cookie that holds the session id. While the cookie defaults are `Secure`
   * without a `Domain` the cookie is `__Host-<name>` at `Path=/` (caller-213), so a sibling
   * subdomain cannot plant a session of its own (login CSRF); a plain `<name>` is not read then.
   */
  @Field('leyyo.core.PlainText')
  cookieName = 'sid';
  /** How long a session lives without a call, in milliseconds; one day by default. */
  @Field('leyyo.core.Integer')
  ttlMs = 86_400_000;
  /** Every call moves the end of the session forward (`ttlMs` from the call). */
  @Field('boolean')
  isRolling = true;
  /**
   * The absolute lifetime of a session, in milliseconds from its creation: it ends then however
   * often it is used (with `isRolling` a busy session would otherwise never end). Seven days by
   * default; `0` turns the limit off. `regenerate()` keeps the creation time.
   */
  @Field('leyyo.core.Integer')
  maxLifetimeMs = 604_800_000;
  /**
   * How often ended sessions are deleted from the store, in milliseconds; one minute by default,
   * `0` turns the sweep off. Read when the sweep starts (the first call with a session).
   */
  @Field('leyyo.core.Integer')
  sweepIntervalMs = 60_000;
  /**
   * How long one sweep may take, in milliseconds; 30 seconds by default. A sweep the store does
   * not answer in time is given up and logged, so the next one may start.
   */
  @Field('leyyo.core.Integer')
  sweepTimeoutMs = 30_000;
  /** The most ended sessions one sweep deletes from a database store (one query, then removes). */
  @Field('leyyo.core.Integer')
  sweepBatch = 1_000;
  /**
   * The most sessions the default memory store keeps; when full, the anonymous one written longest
   * ago is evicted, a signed-in one (`isSignedIn`) only without anonymous ones (counted and
   * logged). The records store is not bounded by it.
   */
  @Field('leyyo.core.Integer')
  maxRecords = 100_000;
  /**
   * `CALLER_SESSION_MEMORY_REASON`: why a memory store is fine in this environment (a demo, a
   * preview deploy). A memory store is not shared by the instances and a restart loses it; without
   * a reason it is refused outside `development` and `test`.
   */
  @Field('string | undefined')
  memoryReason?: string;
}
