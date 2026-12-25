import { defineCallerEnricher } from '@leyyo/caller';
import { HTTP_RESPONSE } from '@leyyo/server';
import { cookieJar, HTTP_COOKIES } from './cookie-jar.ts';

const def = defineCallerEnricher('leyyo.caller.CallerCookie', (ctx) => {
  if (cookieJar.settings.current === undefined) {
    return;
  }
  ctx.setLocal(HTTP_COOKIES, cookieJar.read(ctx));
  // Watched from here on, so a header the handler sets before its cookie is seen.
  cookieJar.keepPrivate(ctx);
  const control = ctx.find(HTTP_RESPONSE);
  if (control !== undefined) {
    ctx.setLocal(HTTP_RESPONSE, cookieJar.wrap(control));
  }
});

/**
 * Middleware that reads the cookies of the request into `HTTP_COOKIES` (plain and verified signed
 * ones) and gives the answer's `setCookie` the secure defaults of `CALLER_COOKIE_*`:
 * `@CallerCookie()` on a controller or a route, or `pipeline.use(registry.get(CallerCookie))` for
 * every call.
 */
export const CallerCookie = def.factory(() => def.decorate());
