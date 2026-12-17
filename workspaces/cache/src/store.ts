/**
 * Where the response cache keeps its answers: a connection of `@leyyo/cache`
 * (`responseCache.use(cache.get('main'))`) fits as it is, or a store of the application's own.
 * Values are JSON texts; a missing or expired key reads `undefined`.
 */
export interface ResponseCacheStore {
  /** The value of a key, `undefined` when it is missing or expired. */
  get(key: string): Promise<string | undefined>;
  /** Writes a value with its time to live, in seconds. */
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}
