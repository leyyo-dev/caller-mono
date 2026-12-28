import {
  CALL_REQUEST,
  callLanguage,
  languagePolicy,
  logger,
  pipeline,
  token,
  type HandlerContext,
} from '@leyyo/core';
import { callerWriter, callerGatewaySwitch, defineCallerEnricher } from '@leyyo/caller';
import { callerGateway } from './caller-gateway.ts';
import { CARRIED_FIELDS } from './carried-fields.ts';
import { FQN } from './leyyo/namespace.ts';

const GATEWAY_FQN = FQN.of('CallerFromGateway');

const log = logger.named(GATEWAY_FQN);

/** How often an ignored header of an untrusted peer is warned about, at most. */
const IGNORED_WARN_MS = 60_000;

/** Set in the handler context of a call `@CallerFromGateway` ran in and believed. */
const FROM_GATEWAY = token<boolean>(FQN.of('FromGateway'));

/** When the last ignored header was warned about, and how many were ignored since. */
const ignored = { at: Number.NEGATIVE_INFINITY, count: 0 };

/**
 * Whether the call came from a gateway of `CALLER_GATEWAY_TRUSTED_PROXIES`: by the peer, the
 * connection's own address, never `ip`, which a framework's trust-proxy setting takes from the
 * client's `X-Forwarded-For`.
 */
const isFromTrusted = (ctx: HandlerContext): boolean =>
  callerGateway.isTrusted(ctx.find(CALL_REQUEST)?.peer);

const def = defineCallerEnricher(GATEWAY_FQN, (ctx) => {
  const settings = callerGateway.settings.current;
  if (settings === undefined) {
    return;
  }
  const request = ctx.find(CALL_REQUEST);
  // Never through callerHeaders: a query stand-in (`?--caller=`) would pass the gateway, which
  // only removes the header.
  const value = request?.headers[settings.header.toLowerCase()];
  if (!isFromTrusted(ctx)) {
    // The peer could have written the header itself: the call is read as if there were no
    // gateway, so the caller middleware read their own headers and the address its own lists.
    if (value !== undefined) {
      const now = Date.now();
      if (now - ignored.at >= IGNORED_WARN_MS) {
        log.warn(
          'the caller header of a peer that is not a trusted gateway is ignored',
          undefined,
          {
            header: settings.header,
            ...(ignored.count === 0 ? {} : { ignoredSince: ignored.count }),
          },
        );
        ignored.at = now;
        ignored.count = 0;
      } else {
        ignored.count++;
      }
    }
    return;
  }
  ctx.setLocal(FROM_GATEWAY, true);
  const fields = callerGateway.read(value);
  const tag = fields.locale ?? fields.language;
  const accepted = tag === undefined ? undefined : languagePolicy.accept(tag);
  if (accepted !== undefined) {
    // The language of the call in leyyo/core, as @CallerLanguage sets it.
    callLanguage.set(accepted);
    callerWriter.set('language', callLanguage.value);
    callerWriter.set('locale', callLanguage.locale);
  }
  for (const field of CARRIED_FIELDS) {
    const found = fields[field.name];
    if (found !== undefined && field.name !== 'language' && field.name !== 'locale') {
      callerWriter.set(field.name, found);
    }
  }
});

// The caller's own headers are not read while the gateway fills `caller`: in every call from a
// trusted gateway when `@CallerFromGateway` is a middleware of the whole application (whatever its
// place in the pipeline), else in the calls it ran in and believed.
callerGatewaySwitch.useCheck(
  (ctx) =>
    callerGateway.settings.current !== undefined &&
    (ctx.find(FROM_GATEWAY) === true ||
      (pipeline.middleware.some((m) => m.def.fqn === GATEWAY_FQN) && isFromTrusted(ctx))),
);

/**
 * Middleware that writes the caller fields the gateway sent in its header (`Caller`) into
 * `caller`, and the language of the call of leyyo/core (`callLanguage`). While it is on, the
 * enrichers of `@leyyo/caller-language`, `-agent`, `-app` and `-origin` do nothing, and
 * `@leyyo/caller-ip` writes only `caller.ip`. A missing header gives no fields (logged at `debug`),
 * a broken one no fields and a warning; the call goes on. `pipeline.use(registry.get(CallerFromGateway))` for every call, or
 * `@CallerFromGateway()` on a controller or a route. The header is believed only from the
 * addresses of `CALLER_GATEWAY_TRUSTED_PROXIES` (none by default): a call from any other peer is
 * read as if there were no gateway (its header ignored, warned at most once a minute), so a
 * client that reaches the app directly cannot write the fields itself.
 */
export const CallerFromGateway = def.factory(() => def.decorate());
