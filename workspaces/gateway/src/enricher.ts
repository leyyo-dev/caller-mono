import { CALL_REQUEST, callLanguage, languagePolicy, pipeline, token } from '@leyyo/core';
import { caller, callerGatewaySwitch, defineCallerEnricher } from '@leyyo/caller';
import { callerGateway } from './caller-gateway.ts';
import { CARRIED_FIELDS } from './carried-fields.ts';

const FQN = 'leyyo.caller.CallerFromGateway';

/** Set in the handler context of a call `@CallerFromGateway` ran in. */
const FROM_GATEWAY = token<boolean>('leyyo.caller.FromGateway');

const def = defineCallerEnricher(FQN, (ctx) => {
  const settings = callerGateway.settings.current;
  if (settings === undefined) {
    return;
  }
  ctx.setLocal(FROM_GATEWAY, true);
  // Never through callerHeaders: a query stand-in (`?--caller=`) would pass the gateway, which
  // only removes the header.
  const value = ctx.find(CALL_REQUEST)?.headers[settings.header.toLowerCase()];
  const fields = callerGateway.read(value);
  const tag = fields.locale ?? fields.language;
  const accepted = tag === undefined ? undefined : languagePolicy.accept(tag);
  if (accepted !== undefined) {
    // The language of the call in leyyo/core, as @CallerLanguage sets it.
    callLanguage.set(accepted);
    caller.set('language', callLanguage.value);
    caller.set('locale', callLanguage.locale);
  }
  for (const field of CARRIED_FIELDS) {
    const found = fields[field.name];
    if (found !== undefined && field.name !== 'language' && field.name !== 'locale') {
      caller.set(field.name, found);
    }
  }
});

// The caller's own headers are not read while the gateway fills `caller`: in every call when
// `@CallerFromGateway` is a middleware of the whole application (whatever its place in the
// pipeline), else in the calls it ran in.
callerGatewaySwitch.useCheck(
  (ctx) =>
    callerGateway.settings.current !== undefined &&
    (ctx.find(FROM_GATEWAY) === true || pipeline.middleware.some((m) => m.def.fqn === FQN)),
);

/**
 * Middleware that writes the caller fields the gateway sent in its header (`Caller`) into
 * `caller`, and the language of the call of leyyo/core (`callLanguage`). While it is on, the
 * enrichers of `@leyyo/caller-language`, `-agent`, `-app` and `-origin` do nothing, and
 * `@leyyo/caller-ip` writes only `caller.ip`. A missing header gives no fields (logged at `debug`),
 * a broken one no fields and a warning; the call goes on. `pipeline.use(registry.get(CallerFromGateway))` for every call, or
 * `@CallerFromGateway()` on a controller or a route. Only for apps whose calls all come through
 * the gateway: a client that reaches the app directly could write the header itself.
 */
export const CallerFromGateway = def.factory(() => def.decorate());
