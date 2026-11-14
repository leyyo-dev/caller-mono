// samet-define:literal
const ITEMS = ['ip', 'user', 'client', 'session'] as const;
/** The field of `caller` a caller is counted by: `ip`, `user`, `client` or `session`. */
export type RateLimitField = (typeof ITEMS)[number];
/** Every `RateLimitField`, e.g. to validate a value. */
export const RateLimitFieldItems: readonly [RateLimitField, ...RateLimitField[]] = ITEMS;
