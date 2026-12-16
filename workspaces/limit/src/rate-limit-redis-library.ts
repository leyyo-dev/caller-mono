// leyyo-define:literal
const ITEMS = ['ioredis', 'node-redis', 'upstash'] as const;
/**
 * The library of the Redis client the counters are kept in: `ioredis`, `node-redis` (the `redis`
 * package) or `upstash` (`@upstash/redis`, Upstash Redis over REST). It says which API the client
 * has, not how the servers stand (one server, a cluster, a proxy).
 */
export type RateLimitRedisLibrary = (typeof ITEMS)[number];
/** Every `RateLimitRedisLibrary`, e.g. to validate a value. */
export const RateLimitRedisLibraryItems: readonly [
  RateLimitRedisLibrary,
  ...RateLimitRedisLibrary[],
] = ITEMS;
