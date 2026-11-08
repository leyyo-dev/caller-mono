import { Config, Field } from '@leyyo/core';

/**
 * Rate limiting of calls: how many calls a caller makes in a window. `CALLER_LIMIT=off` turns it
 * off: every call passes. A route gives its own limits with `@RateLimit({ ... })`.
 */
@Config('leyyo.caller.CallerLimitConfig', { prefix: 'CALLER_LIMIT', switchable: true })
export class CallerLimitConfig {
  /** Calls a caller may make in a window. */
  @Field('integer') points = 100;
  /** The window in milliseconds. */
  @Field('integer') windowMs = 60_000;
  /** Who counts as one caller: `ip` (default), `user`, `client` or `session`. */
  @Field('text') by = 'ip';
  /** Slowing down: calls after this many in a window wait; none by default. */
  @Field('integer | undefined') delayAfter: number | undefined;
  /** How long each call over `delayAfter` waits more, in milliseconds. */
  @Field('integer') delayMs = 100;
  /** The longest wait of a slowed call, in milliseconds. */
  @Field('integer') maxDelayMs = 5_000;
  /** Writes `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer. */
  @Field('boolean') hasHeaders = true;
}
