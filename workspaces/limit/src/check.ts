import { CALL_REQUEST, defineCheck, TooManyRequestsError } from '@leyyo/core';
import { CALLER_CONTEXTS } from '@leyyo/caller';
import { rateLimiter, type RateLimitOptions } from './rate-limiter.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineCheck<RateLimitOptions | undefined>({
  fqn: FQN.of('RateLimit'),
  contexts: CALLER_CONTEXTS,
  failure: TooManyRequestsError,
});

def.setCallback(async (ctx, options) => {
  if (ctx.find(CALL_REQUEST) === undefined) {
    return true;
  }
  await rateLimiter.consume(ctx, options);
  return true;
});

/**
 * Middleware that counts the calls of each caller and refuses the ones over the limit with 429
 * (`Retry-After` on HTTP; `retryAfterSeconds` in the error everywhere), or slows them down, in
 * HTTP, GraphQL, WebSocket and gRPC calls: `@RateLimit({ points: 5, windowMs: 60_000, by: 'user' })` on
 * a route or a controller, or `pipeline.use(registry.get(RateLimit))` for every call with the
 * limits of `CALLER_LIMIT_*` (bucket `app`). On a route it counts in the route's own bucket, also
 * without options. Put `@CallerIp()` before it to count by IP: a call whose caller is not known
 * is counted by its IP, and let through uncounted (warned once a minute) without one
 * (`CALLER_LIMIT_ANONYMOUS`).
 */
export const RateLimit = def.factory((options?: RateLimitOptions) => def.decorate(options ?? {}));
