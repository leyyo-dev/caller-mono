import { defineInterceptor } from '@leyyo/core';
import { CALLER_CONTEXTS } from '@leyyo/caller';
import { idempotency, type IdempotentOptions } from './idempotency.ts';

const def = defineInterceptor<IdempotentOptions | undefined>({
  fqn: 'leyyo.caller.Idempotent',
  contexts: CALLER_CONTEXTS,
});

def.setCallback((ctx, options, call) => idempotency.handle(ctx, options ?? {}, call));

/**
 * Makes a route idempotent by the `Idempotency-Key` header (IETF draft): the first call with a key
 * runs and its answer (a success or a 4xx) is kept for `ttlMs` (24 h); a repeat with the same body
 * and route parameters gets it again with `Idempotent-Replayed: true`, one with another request is
 * refused with 422, one while the first runs with 409 and `Retry-After`. A 5xx frees the key.
 * `@Idempotent()`, `@Idempotent({ required: true, ttlMs: 3_600_000 })` on a route or a controller.
 */
export const Idempotent = def.factory((options?: IdempotentOptions) => def.decorate(options ?? {}));
