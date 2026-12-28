import { defineInterceptor } from '@leyyo/core';
import { responseCache, type CacheResponseOptions } from './response-cache.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineInterceptor<CacheResponseOptions | undefined>({
  fqn: FQN.of('CacheResponse'),
  contexts: ['http'],
});

def.setCallback((ctx, options, call) => responseCache.handle(ctx, options ?? {}, call));

/**
 * Keeps the answer of a GET route (cache-7), as `CacheInterceptor`, `@CacheKey` and `@CacheTTL` of
 * NestJS do: by route, parameters, query, `Accept`, `Accept-Language` and the headers of `vary`,
 * and the caller's isolation (the tenant, and the caller unless `isShared`). A later call of the
 * same scope gets it without the handler; `ETag` and `If-None-Match` answer 304, `Cache-Control`
 * says how long the client may use it. Only 200 answers that set no cookie are kept, never a
 * stream or an error. `@CacheResponse()`, `@CacheResponse({ ttlMs: 300_000, isShared: true })` on
 * a route or a controller.
 */
export const CacheResponse = def.factory((options?: CacheResponseOptions) =>
  def.decorate(options ?? {}),
);
