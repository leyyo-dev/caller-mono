import { CALL_REQUEST, defineCheck } from '@leyyo/core';
import { CALLER_CONTEXTS, callerHeaders } from '@leyyo/caller';
import { HTTP_REQUEST } from '@leyyo/server';
import { ForbiddenOriginError } from './errors/forbidden-origin.error.ts';
import { MissingOriginError } from './errors/missing-origin.error.ts';
import { originClassifier } from './origin-classifier.ts';

const def = defineCheck({
  fqn: 'leyyo.caller.CallerOriginCheck',
  contexts: CALLER_CONTEXTS,
  failure: ForbiddenOriginError,
});

def.setCallback((ctx) => {
  const settings = originClassifier.settings.current;
  if (ctx.find(CALL_REQUEST) === undefined || settings?.shouldRefuse !== true) {
    return true;
  }
  const found = originClassifier.classify(
    callerHeaders.read(ctx, 'Origin'),
    callerHeaders.read(ctx, 'Referer'),
  );
  if (found?.kind === 'forbidden') {
    throw new ForbiddenOriginError({ host: found.host });
  }
  const method = ctx.find(HTTP_REQUEST)?.method;
  if (
    found === undefined &&
    method !== undefined &&
    !settings.safeMethods.some((m) => m.toUpperCase() === method)
  ) {
    // A browser sends Origin with every call that changes something; a page that hides it
    // (Origin: null, no Referer) must not get past the check.
    throw new MissingOriginError({ method });
  }
  return true;
});

/**
 * Middleware that refuses a call from a `forbidden` host (`CALLER_ORIGIN_FORBIDDEN`, by `Origin`,
 * else `Referer`) with `ForbiddenOriginError` (403), in HTTP, GraphQL, WebSocket (the upgrade
 * request) and gRPC calls. It refuses only with `CALLER_ORIGIN_SHOULD_REFUSE=true`. An HTTP call
 * that changes something (not `CALLER_ORIGIN_SAFE_METHODS`) without a host (no `Origin` and no
 * `Referer`, or `Origin: null`) is refused too, with `MissingOriginError` (403); a safe call and a
 * call without an HTTP request (gRPC, a WebSocket message) pass without the headers. Both headers
 * are read from the request only, never from the query. `@CallerOriginCheck()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerOriginCheck))` for every call; it needs no `@CallerOrigin()`.
 * @see RFC 6454
 */
export const CallerOriginCheck = def.factory(() => def.decorate());
