import { defineCheck, TooManyRequestsError } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';
import { rateLimiter, type RateLimitOptions } from './rate-limiter.ts';

const def = defineCheck<RateLimitOptions | undefined>({
  fqn: 'leyyo.caller.RateLimit',
  contexts: ['http'],
  failure: TooManyRequestsError,
});

def.setCallback(async (ctx, options) => {
  if (ctx.find(HTTP_REQUEST) === undefined) {
    return true;
  }
  await rateLimiter.consume(ctx, options);
  return true;
});

/**
 * Middleware that counts the calls of each caller and refuses the ones over the limit with 429
 * (`Retry-After`), or slows them down: `@RateLimit({ points: 5, windowMs: 60_000, by: 'user' })` on
 * a route or a controller, or `pipeline.use(registry.get(RateLimit))` for every call with the
 * limits of `CALLER_LIMIT_*`. Put `@CallerIp()` before it to count by IP.
 */
export const RateLimit = def.factory((options?: RateLimitOptions) => def.decorate(options));
