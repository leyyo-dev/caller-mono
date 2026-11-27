import { defineCallerEnricher } from '@leyyo/caller';
import { HTTP_REQUEST } from '@leyyo/server';
import { sessions } from './sessions.ts';

const def = defineCallerEnricher('leyyo.caller.CallerSessionId', async (ctx) => {
  if (ctx.find(HTTP_REQUEST) !== undefined) {
    await sessions.identify(ctx);
  }
});

/**
 * Middleware that writes the id of the request's session cookie into `caller.sessionId` before
 * the checks run, so `@CallerCsrf()` binds its token to the session; `@CallerSession()` is an
 * interceptor and loads the session only after the checks. A session id of a token
 * (`@leyyo/security-jwt`) is never replaced. `@CallerSessionId()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerSessionId))` for every call, next to `CallerSession`.
 */
export const CallerSessionId = def.factory(() => def.decorate());
