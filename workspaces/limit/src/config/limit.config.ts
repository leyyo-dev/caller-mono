import { Config, DeveloperError, Field } from '@leyyo/core';
import { RateLimitAnonymousItems, type RateLimitAnonymous } from '../rate-limit-anonymous.ts';
import { RateLimitFieldItems, type RateLimitField } from '../rate-limit-field.ts';
import { FQN } from '../leyyo/namespace.ts';

/**
 * Rate limiting of calls: how many calls a caller makes in a window. `CALLER_LIMIT=off` turns it
 * off: every call passes. A route gives its own limits with `@RateLimit({ ... })`. An unknown
 * `CALLER_LIMIT_BY` or `CALLER_LIMIT_ANONYMOUS` fails the config load.
 */
@Config(FQN, {
  prefix: 'CALLER_LIMIT',
  switchable: true,
  // An unknown `by` or `anonymous` fails the load (or configure), never a call.
  validate: (values) => {
    const by = values['by'];
    if (typeof by !== 'string' || !(RateLimitFieldItems as readonly string[]).includes(by)) {
      throw new DeveloperError('leyyo.caller.limit.unknown-by', 'CALLER_LIMIT_BY is unknown', {
        by,
        hint: 'CALLER_LIMIT_BY names the field of caller a caller is counted by: ip, user, client or session.',
        fix: 'Set CALLER_LIMIT_BY to ip, user, client or session; a route that counts by something else gives @RateLimit({ by: (ctx) => ... }).',
      });
    }
    const anonymous = values['anonymous'];
    if (
      typeof anonymous !== 'string' ||
      !(RateLimitAnonymousItems as readonly string[]).includes(anonymous)
    ) {
      throw new DeveloperError(
        'leyyo.caller.limit.unknown-anonymous',
        'CALLER_LIMIT_ANONYMOUS is unknown',
        {
          anonymous,
          hint: 'CALLER_LIMIT_ANONYMOUS says what happens to a call whose caller cannot be told apart: by-ip, skip or shared.',
          fix: 'Set CALLER_LIMIT_ANONYMOUS to by-ip (the default), skip or shared.',
        },
      );
    }
    const ipv6Prefix = values['ipv6Prefix'];
    if (
      typeof ipv6Prefix !== 'number' ||
      !Number.isInteger(ipv6Prefix) ||
      ipv6Prefix < 1 ||
      ipv6Prefix > 128
    ) {
      throw new DeveloperError(
        'leyyo.caller.limit.invalid-ipv6-prefix',
        'CALLER_LIMIT_IPV6_PREFIX is out of range',
        {
          ipv6Prefix,
          hint: 'CALLER_LIMIT_IPV6_PREFIX is the number of leading bits of an IPv6 address one caller is counted by: 64 (the default) counts a /64 as one caller.',
          fix: 'Set CALLER_LIMIT_IPV6_PREFIX to a whole number from 1 to 128, e.g. 64 or 56; 128 counts every address apart.',
        },
      );
    }
    return true;
  },
})
export class CallerLimitConfig {
  /** Calls a caller may make in a window. */
  @Field('leyyo.core.Integer')
  points = 100;
  /** The window in milliseconds. */
  @Field('leyyo.core.Integer')
  windowMs = 60_000;
  /**
   * Who counts as one caller: `ip` (default), `user`, `client` or `session`. Calls whose field is
   * not set (no user on a login route, no `@CallerIp()` before) follow `anonymous`.
   */
  // Typed by the literal, so an unknown value fails the load at the field's check; `validate`
  // still refuses one given to `configure(...)` in code, naming CALLER_LIMIT_BY.
  @Field('leyyo.caller.RateLimitField')
  by: RateLimitField = 'ip';
  /**
   * A call whose `by` field is not set: `by-ip` (default) counts it by its IP address, and lets it
   * through uncounted when the transport knows no address either (where it knows one and no
   * `@CallerIp` read it, the call fails: `leyyo.caller.limit.no-ip-source`); `skip` lets it through uncounted; `shared`
   * counts all such calls in one counter, so one client can use up the limit of all of them (on
   * platforms that give no IP, every caller). Calls let through are warned about once a minute.
   */
  @Field('leyyo.caller.RateLimitAnonymous')
  anonymous: RateLimitAnonymous = 'by-ip';
  /**
   * How many leading bits of an IPv6 address are one caller, when a caller is counted by its IP
   * (`by: 'ip'`, or `anonymous: 'by-ip'`): 64 by default, so every address of one /64 shares a
   * counter. A /64 is one subnet whose 64-bit interface ids a host picks at will (RFC 4291
   * section 2.5.1, privacy addresses), so counting full addresses lets one host take a new
   * counter per call. `56` or `48` also group the subnets of one site (RFC 6177 delegates /48 to
   * /64 to a site), at the cost of counting its hosts together; `128` counts every address apart.
   * IPv4 addresses are always counted whole.
   * @see RFC 4291
   * @see RFC 6177
   */
  @Field('leyyo.core.Integer')
  ipv6Prefix = 64;
  /** Slowing down: calls after this many in a window wait; none by default. */
  @Field('leyyo.core.Integer | undefined')
  delayAfter: number | undefined;
  /** How long each call over `delayAfter` waits more, in milliseconds. */
  @Field('leyyo.core.Integer')
  delayMs = 100;
  /** The longest wait of a slowed call, in milliseconds. */
  @Field('leyyo.core.Integer')
  maxDelayMs = 5_000;
  /**
   * How long a counter in Redis may take, in milliseconds; one second by default, `0` waits
   * without a limit. A call Redis does not answer in time is counted by the instance instead.
   */
  @Field('leyyo.core.Integer')
  redisTimeoutMs = 1_000;
  /**
   * Writes the standard `RateLimit-Policy` and `RateLimit` headers on every answer it counted,
   * `"app";q=100;w=60` and `"app";a=99;w=42` (the IETF draft's Structured Field form).
   * @see draft-ietf-httpapi-ratelimit-headers-12
   */
  @Field('boolean')
  hasHeaders = true;
}
