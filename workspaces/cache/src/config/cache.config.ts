import { Config, DeveloperError, Field } from '@leyyo/core';
import { NEVER_KEPT_HEADERS } from '@leyyo/caller';
import { FQN } from '../leyyo/namespace.ts';

/** A header name: a token of RFC 9110. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The response cache of routes (`@CacheResponse`): how long an answer is kept, what the client is
 * told about it and which headers it keeps. `CALLER_CACHE=off` turns it off: every call runs,
 * nothing is stored or answered from the cache. A header name that is not a token of RFC 9110
 * fails the config load.
 */
@Config(FQN, {
  prefix: 'CALLER_CACHE',
  switchable: true,
  validate: (values) => {
    const kept = values['keptHeaders'];
    const names = [values['cacheName'], ...(Array.isArray(kept) ? (kept as unknown[]) : [])];
    const wrong = names.find((n) => typeof n !== 'string' || !TOKEN.test(n));
    if (wrong !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.cache.invalid-header',
        'A header name of CALLER_CACHE is not a token',
        {
          header: wrong,
          hint: 'CALLER_CACHE_KEPT_HEADERS names headers and CALLER_CACHE_CACHE_NAME a cache of the Cache-Status header; each is a token of RFC 9110.',
          fix: 'Use header names such as Content-Language or Link, and a cache name such as leyyo.',
        },
      );
    }
    const personal = (Array.isArray(kept) ? (kept as unknown[]) : []).filter(
      (n) => typeof n === 'string' && NEVER_KEPT_HEADERS.includes(n.toLowerCase()),
    );
    if (personal.length > 0) {
      throw new DeveloperError(
        'leyyo.caller.cache.kept-header-refused',
        `CALLER_CACHE_KEPT_HEADERS names ${personal.join(', ')}, which a cached answer would hand to another call`,
        {
          headers: personal,
          hint: 'A cached answer is given to every later call of its scope; a cookie or a credential of the first call (a session among them) must never be handed out twice.',
          fix: `Remove ${personal.join(', ')} from CALLER_CACHE_KEPT_HEADERS; a route that sets a cookie on every call is not cached.`,
        },
      );
    }
    for (const field of ['ttlMs', 'maxEntries']) {
      const value = values[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new DeveloperError(
          'leyyo.caller.cache.invalid-number',
          `CALLER_CACHE ${field} must be a whole number above 0`,
          {
            field,
            value,
            hint: 'The time an answer is kept and the size of the memory store are whole numbers above 0.',
            fix: `Set ${field} to a whole number of 1 or more.`,
          },
        );
      }
    }
    const maxAge = values['maxAgeSeconds'];
    if (typeof maxAge !== 'number' || !Number.isInteger(maxAge) || maxAge < 0) {
      throw new DeveloperError(
        'leyyo.caller.cache.invalid-number',
        'CALLER_CACHE maxAgeSeconds must be a whole number of 0 or more',
        {
          field: 'maxAgeSeconds',
          value: maxAge,
          hint: 'max-age tells the client how long it may use an answer without asking again; 0 makes it ask every time, with the ETag.',
          fix: 'Set maxAgeSeconds to a whole number of 0 or more.',
        },
      );
    }
    return true;
  },
})
export class CallerCacheConfig {
  /** How long an answer is kept in the store, in milliseconds (`ttlMs`, 60 s). */
  @Field('leyyo.core.Integer')
  ttlMs = 60_000;
  /**
   * How long the client may use an answer without asking again (`max-age` of `Cache-Control`), in
   * seconds; 0 by default, so it asks every time with `If-None-Match` and gets a 304 while the
   * answer did not change.
   */
  @Field('leyyo.core.Integer')
  maxAgeSeconds = 0;
  /** The answers the memory store keeps at most; the oldest goes first (`maxEntries`, 1000). */
  @Field('leyyo.core.Integer')
  maxEntries = 1_000;
  /** The name of the cache in `Cache-Status` (RFC 9211). */
  @Field('leyyo.core.PlainText')
  cacheName = 'leyyo';
  /**
   * Headers of the answer that are stored with it and given again (any case); none by default.
   * `Set-Cookie` and `Authorization` are refused.
   */
  @Field('List<leyyo.core.PlainText>')
  keptHeaders: string[] = [];
}
