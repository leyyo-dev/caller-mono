import { defineInterceptor } from '@leyyo/core';
import { CALLER_CONTEXTS } from '@leyyo/caller';
import { idempotency, type IdempotentOptions } from './idempotency.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineInterceptor<IdempotentOptions | undefined>({
  fqn: FQN.of('Idempotent'),
  // The calls of a caller, and the handlers of jobs (`queue`, `delayed`) and broker messages
  // (`event`), so a redelivered job or message runs once.
  contexts: [...CALLER_CONTEXTS, 'event', 'queue', 'delayed'],
});

def.setCallback((ctx, options, call) => idempotency.handle(ctx, options ?? {}, call));

/**
 * Makes a route idempotent by the `Idempotency-Key` header (IETF draft): the first call with a key
 * runs and its answer (a success or a 4xx the handler answers; an input that fails its checks is
 * refused before it and never kept) is kept for `ttlMs` (24 h); a repeat with the same body
 * and route parameters gets it again with `Idempotent-Replayed: true`, one with another request is
 * refused with 422, one while the first runs with 409 and `Retry-After`. A 5xx frees the key.
 * On a queue worker, a delayed job or a broker listener the key is a header of the job or message;
 * without one, on any transport, a field of the input of the format `leyyo.caller.IdempotencyKey`.
 * `@Idempotent()`, `@Idempotent({ required: true, ttlMs: 3_600_000 })` on a route or a controller.
 */
export const Idempotent = def.factory((options?: IdempotentOptions) => def.decorate(options ?? {}));
