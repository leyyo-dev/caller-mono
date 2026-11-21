// leyyo-define:literal
const ITEMS = ['by-ip', 'skip', 'shared'] as const;
/**
 * What the rate limiter does with a call whose caller it cannot tell apart (the `by` field is not
 * set): `by-ip` counts it by its IP address and lets it through uncounted when that is unknown
 * too, `skip` always lets it through uncounted, `shared` counts every such call in one counter.
 */
export type RateLimitAnonymous = (typeof ITEMS)[number];
/** Every `RateLimitAnonymous`, e.g. to validate a value. */
export const RateLimitAnonymousItems: readonly [RateLimitAnonymous, ...RateLimitAnonymous[]] =
  ITEMS;
