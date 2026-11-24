import { defineInterceptor, logger } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';
import { sessions } from './sessions.ts';

const log = logger.named('leyyo.caller.CallerSession');

const def = defineInterceptor({
  fqn: 'leyyo.caller.CallerSession',
  contexts: ['http'],
});

def.setCallback(async (ctx, _options, call) => {
  if (ctx.find(HTTP_REQUEST) === undefined) {
    return call();
  }
  const state = await sessions.load(ctx);
  const result: unknown = await call();
  // Written only after the handler succeeded; a failed call changes nothing.
  if (state !== undefined) {
    try {
      await sessions.save(ctx, state);
    } catch (e) {
      // The handler's work is done: a store that fails now is logged, never turned into a 5xx.
      log.error('session could not be saved after the call', e);
    }
  }
  return result;
});

/**
 * Middleware that gives the call its session (`sessions.of(ctx)`, `HTTP_SESSION`), read from its
 * cookie and the store, and writes it after the handler when it changed (or to move its end
 * forward): `@CallerSession()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerSession))` for every call.
 */
export const CallerSession = def.factory(() => def.decorate());
