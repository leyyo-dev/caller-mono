import { CALL_REQUEST } from '@leyyo/core';
import { caller, callerGatewaySwitch, defineCallerEnricher } from '@leyyo/caller';
import { ipResolver } from './ip-resolver.ts';

const def = defineCallerEnricher('leyyo.caller.CallerIp', async (ctx) => {
  const request = ctx.find(CALL_REQUEST);
  const settings = ipResolver.settings.current;
  // The address is never taken from the query: it would let a caller choose its own. Nor from
  // `request.ip`: a framework's trust-proxy setting makes it the client's own X-Forwarded-For.
  if (request?.peer === undefined || settings === undefined) {
    return;
  }
  const ip = ipResolver.resolve(request.peer, request.headers);
  if (ip === undefined) {
    return;
  }
  caller.set('ip', ip);
  // Behind the gateway its `Caller` header carries what the address tells (`@leyyo/caller-gateway`).
  if (callerGatewaySwitch.isOn(ctx)) {
    return;
  }
  const kind = ipResolver.classify(ip);
  caller.set('isKnownIp', kind.isKnown);
  caller.set('isVpn', kind.isVpn);
  if (settings.geo) {
    const location = await ipResolver.locate(ip);
    if (location?.country !== undefined) {
      caller.set('country', location.country);
    }
    // The zone the caller stated in its `Timezone` header (`@CallerLanguage`) wins over a guess.
    if (location?.timeZone !== undefined && caller.isTimeZoneStated !== true) {
      caller.set('timeZone', location.timeZone);
    }
  }
});

/**
 * Middleware that writes `caller.ip`, `caller.isKnownIp`, `caller.isVpn`, `caller.country` and
 * `caller.timeZone` (not over a zone the caller stated in `Timezone`; only `caller.ip` while `@CallerFromGateway` of `@leyyo/caller-gateway` fills the
 * others): `@CallerIp()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerIp))` for every call.
 */
export const CallerIp = def.factory(() => def.decorate());
