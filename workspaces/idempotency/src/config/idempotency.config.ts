import { Config, DeveloperError, Field } from '@leyyo/core';

/** A header name: a token of RFC 9110. */
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/**
 * The headers never kept with an answer, in lower case: a replay would hand one caller's cookie or
 * credentials to another (caller-356).
 */
export const NEVER_KEPT_HEADERS: readonly string[] = ['set-cookie', 'authorization'];

/**
 * Idempotent routes (`@Idempotent`): how long a key is kept, how long a running call holds it, and
 * the headers it reads and keeps. `CALLER_IDEMPOTENCY=off` turns the middleware off: every call
 * runs, nothing is stored. A header name that is not a token of RFC 9110 fails the config load.
 */
@Config('leyyo.caller.CallerIdempotencyConfig', {
  prefix: 'CALLER_IDEMPOTENCY',
  switchable: true,
  validate: (values) => {
    const header = values['header'];
    const kept = values['keptHeaders'];
    const names = [
      header,
      values['cacheName'],
      ...(Array.isArray(kept) ? (kept as unknown[]) : []),
    ];
    const wrong = names.find((n) => typeof n !== 'string' || !TOKEN.test(n));
    if (wrong !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.invalid-header',
        'A header name of CALLER_IDEMPOTENCY is not a token',
        {
          header: wrong,
          hint: 'CALLER_IDEMPOTENCY_HEADER and CALLER_IDEMPOTENCY_KEPT_HEADERS name headers and CALLER_IDEMPOTENCY_CACHE_NAME a cache; each is a token of RFC 9110.',
          fix: 'Use header names such as Idempotency-Key, Location or ETag.',
        },
      );
    }
    const personal = (Array.isArray(kept) ? (kept as unknown[]) : []).filter(
      (n) => typeof n === 'string' && NEVER_KEPT_HEADERS.includes(n.toLowerCase()),
    );
    if (personal.length > 0) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.kept-header-refused',
        `CALLER_IDEMPOTENCY_KEPT_HEADERS names ${personal.join(', ')}, which a replay would hand to another caller`,
        {
          headers: personal,
          hint: 'A replayed answer goes to whoever sends the key again; a cookie or a credential of the first call (a session among them) must never be handed out twice.',
          fix: `Remove ${personal.join(', ')} from CALLER_IDEMPOTENCY_KEPT_HEADERS; a route that must set a cookie on every call is no idempotent route.`,
        },
      );
    }
    for (const field of ['ttlMs', 'leaseMs', 'retryAfterSeconds', 'maxKeyLength']) {
      const value = values[field];
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
        throw new DeveloperError(
          'leyyo.caller.idempotency.invalid-number',
          `CALLER_IDEMPOTENCY ${field} must be a whole number above 0`,
          {
            field,
            value,
            hint: 'The times, the wait and the key length of the idempotency middleware are whole numbers above 0.',
            fix: `Set ${field} to a whole number of 1 or more.`,
          },
        );
      }
    }
    return true;
  },
})
export class CallerIdempotencyConfig {
  /**
   * How long the answer of a key is kept, in milliseconds; 24 hours by default. A repeat after it
   * runs again. `@Idempotent({ ttlMs })` gives a route its own.
   */
  @Field('leyyo.core.Integer')
  ttlMs = 86_400_000;
  /**
   * The lease of a running call, in milliseconds (30 seconds), renewed every third of it while the
   * handler runs; the key of a pod that died is taken over once its lease ended.
   */
  @Field('leyyo.core.Integer')
  leaseMs = 30_000;
  /** The `Retry-After` of a 409 while the first call runs, in seconds. */
  @Field('leyyo.core.Integer')
  retryAfterSeconds = 1;
  /** The header that carries the key (IETF draft `Idempotency-Key`). */
  @Field('leyyo.core.PlainText')
  header = 'Idempotency-Key';
  /** The longest key taken; a longer one is refused with 400. */
  @Field('leyyo.core.Integer')
  maxKeyLength = 255;
  /**
   * The headers the handler set that are kept with the answer and sent again on a replay.
   * `Set-Cookie` and `Authorization` are refused here, and never kept even so: a cookie or a
   * credential of the first call, a session among them, is not handed out twice.
   */
  @Field('List<leyyo.core.PlainText>')
  keptHeaders: string[] = [
    'Location',
    'Content-Location',
    'ETag',
    'Last-Modified',
    'Link',
    'Content-Disposition',
  ];
  /** The cache name in `Cache-Status` of a replayed answer (RFC 9211). */
  @Field('leyyo.core.PlainText')
  cacheName = 'leyyo-idempotency';
  /**
   * `CALLER_IDEMPOTENCY_MEMORY_REASON`: why a memory store is fine in this environment (a demo, a
   * preview deploy). A memory store is lost on a restart and not shared by the pods; without a
   * reason it is refused outside `development` and `test`.
   */
  @Field('string | undefined')
  memoryReason?: string;
}
