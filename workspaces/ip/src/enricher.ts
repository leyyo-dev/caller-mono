import { caller, defineCallerEnricher } from '@leyyo/caller';
import { HTTP_REQUEST } from '@leyyo/server';
import { ipResolver } from './ip-resolver.ts';

const def = defineCallerEnricher('leyyo.caller.CallerIp', async (ctx) => {
  const request = ctx.find(HTTP_REQUEST);
  const settings = ipResolver.settings.current;
  // The address is never taken from the query: it would let a caller choose its own.
  if (request?.ip === undefined || settings === undefined) {
    return;
  }
  const ip = ipResolver.resolve(request.ip, request.headers);
  if (ip === undefined) {
    return;
  }
  caller.set('ip', ip);
  const kind = ipResolver.classify(ip);
  caller.set('isKnownIp', kind.isKnown);
  caller.set('isVpn', kind.isVpn);
  if (settings.geo) {
    const location = await ipResolver.locate(ip);
    if (location?.country !== undefined) {
      caller.set('country', location.country);
    }
    if (location?.timeZone !== undefined) {
      caller.set('timeZone', location.timeZone);
    }
  }
});

/**
 * Middleware that writes `caller.ip`, `caller.isKnownIp`, `caller.isVpn`, `caller.country` and
 * `caller.timeZone`: `@CallerIp()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerIp))` for every call.
 */
export const CallerIp = def.factory(() => def.decorate());
