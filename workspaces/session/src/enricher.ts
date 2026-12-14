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
 * the checks run, where the session itself is not loaded: `@RateLimit({ by: 'session' })` counts it
 * and `@CallerCsrf()` binds its token to it. `@CallerSession()` wraps the whole call, so it needs
 * no `@CallerSessionId()` next to it. A session id of a token
 * (`@leyyo/security-jwt`) is never replaced. `@CallerSessionId()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerSessionId))` for every call, next to `CallerSession`.
 */
export const CallerSessionId = def.factory(() => def.decorate());
