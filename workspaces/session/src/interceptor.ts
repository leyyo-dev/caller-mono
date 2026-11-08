import { defineInterceptor } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';
import { sessions } from './sessions.ts';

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
    await sessions.save(ctx, state);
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
