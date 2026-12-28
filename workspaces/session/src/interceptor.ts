import { defineInterceptor, logger } from '@leyyo/core';
import { HTTP_REQUEST } from '@leyyo/server';
import { sessions } from './sessions.ts';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('CallerSession'));

const def = defineInterceptor({
  fqn: FQN.of('CallerSession'),
  contexts: ['http'],
  // Around the whole call (caller-214): the session loads before the checks, so `caller.sessionId`
  // is set when `@CallerCsrf()` binds or checks its token, with or without `@CallerSessionId()`.
  wraps: 'call',
});

def.setCallback(async (ctx, _options, call) => {
  if (ctx.find(HTTP_REQUEST) === undefined) {
    return call();
  }
  const state = await sessions.load(ctx);
  let result: unknown;
  try {
    result = await call();
  } catch (e) {
    // A failed call writes no values, but an id it ended or gave up never stays valid.
    if (state !== undefined) {
      try {
        await sessions.saveFailed(ctx, state);
      } catch (failed) {
        log.error('session could not be ended after a failed call', failed);
      }
    }
    throw e;
  }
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
 * cookie and the store before the checks (it wraps the whole call), and writes it after the handler when it changed (or to move its end
 * forward): `@CallerSession()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerSession))` for every call.
 */
export const CallerSession = def.factory(() => def.decorate());
