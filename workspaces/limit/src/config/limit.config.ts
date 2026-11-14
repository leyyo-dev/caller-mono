import { Config, DeveloperError, Field } from '@leyyo/core';
import { RateLimitFieldItems, type RateLimitField } from '../rate-limit-field.ts';

/**
 * Rate limiting of calls: how many calls a caller makes in a window. `CALLER_LIMIT=off` turns it
 * off: every call passes. A route gives its own limits with `@RateLimit({ ... })`. An unknown
 * `CALLER_LIMIT_BY` fails the config load.
 */
@Config('leyyo.caller.CallerLimitConfig', {
  prefix: 'CALLER_LIMIT',
  switchable: true,
  // An unknown `by` fails the load (or configure), never a call.
  validate: (values) => {
    const by = values['by'];
    if (typeof by !== 'string' || !(RateLimitFieldItems as readonly string[]).includes(by)) {
      throw new DeveloperError('leyyo.caller.limit.unknown-by', 'CALLER_LIMIT_BY is unknown', {
        by,
        hint: 'CALLER_LIMIT_BY names the field of caller a caller is counted by: ip, user, client or session.',
        fix: 'Set CALLER_LIMIT_BY to ip, user, client or session; a route that counts by something else gives @RateLimit({ by: (ctx) => ... }).',
      });
    }
    return true;
  },
})
export class CallerLimitConfig {
  /** Calls a caller may make in a window. */
  @Field('integer') points = 100;
  /** The window in milliseconds. */
  @Field('integer') windowMs = 60_000;
  /**
   * Who counts as one caller: `ip` (default), `user`, `client` or `session`. Calls whose field is
   * not set (no user on a login route, no `@CallerIp()` before) are counted together as one
   * caller, `anonymous`.
   */
  // A text checked by `validate`, so an unknown value names CALLER_LIMIT_BY in its error.
  @Field('text') by: RateLimitField = 'ip';
  /** Slowing down: calls after this many in a window wait; none by default. */
  @Field('integer | undefined') delayAfter: number | undefined;
  /** How long each call over `delayAfter` waits more, in milliseconds. */
  @Field('integer') delayMs = 100;
  /** The longest wait of a slowed call, in milliseconds. */
  @Field('integer') maxDelayMs = 5_000;
  /** Writes `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` on every answer. */
  @Field('boolean') hasHeaders = true;
}
