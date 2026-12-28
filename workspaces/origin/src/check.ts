import { CALL_REQUEST, defineCheck, deployment } from '@leyyo/core';
import { CALLER_CONTEXTS, callerHeaders } from '@leyyo/caller';
import { HTTP_REQUEST } from '@leyyo/server';
import { ForbiddenOriginError } from './errors/forbidden-origin.error.ts';
import { MissingOriginError } from './errors/missing-origin.error.ts';
import { originClassifier, type OriginInfo } from './origin-classifier.ts';
import { UnknownOriginError } from './errors/unknown-origin.error.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineCheck({
  fqn: FQN.of('CallerOriginCheck'),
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
  // A browser opens a WebSocket with the site's cookies from any page and sends its Origin; the
  // upgrade is a GET, so only the host keeps another site from riding the user's session
  // (cross-site WebSocket hijacking). A client that is no browser sends none and passes.
  const isUpgrade = ctx.context === 'ws';
  if (found !== undefined && (isUpgrade || settings.shouldAllowOnlyKnown) && !isAllowed(found)) {
    throw new UnknownOriginError({ host: found.host });
  }
  // The page of a WebSocket that hides its host (Origin: null, a sandboxed iframe) is a browser too.
  if (isUpgrade && found === undefined && callerHeaders.read(ctx, 'Origin') !== undefined) {
    throw new MissingOriginError({ method: 'WebSocket' });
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
 * Whether a host may call when only our own may: a `known` one, and a `dev` one only in
 * `development` and `test`, so a page on `localhost` of a user's machine never reaches production.
 */
function isAllowed(found: OriginInfo): boolean {
  if (found.kind === 'known') {
    return true;
  }
  const environment = deployment.environment;
  return found.kind === 'dev' && (environment === 'development' || environment === 'test');
}

/**
 * Middleware that refuses a call from a `forbidden` host (`CALLER_ORIGIN_FORBIDDEN`, by `Origin`,
 * else `Referer`) with `ForbiddenOriginError` (403), in HTTP, GraphQL, WebSocket (the upgrade
 * request) and gRPC calls. It refuses only with `CALLER_ORIGIN_SHOULD_REFUSE=true`. An HTTP call
 * that changes something (not `CALLER_ORIGIN_SAFE_METHODS`) without a host (no `Origin` and no
 * `Referer`, or `Origin: null`) is refused too, with `MissingOriginError` (403); a safe call and a
 * call without an HTTP request (gRPC, a WebSocket message) pass without the headers. Both headers
 * are read from the request only, never from the query. With `CALLER_ORIGIN_SHOULD_ALLOW_ONLY_KNOWN`
 * a host that is not `known` is refused too (`UnknownOriginError`, 403; a `dev` host passes in
 * `development` and `test`). A WebSocket (its upgrade request, read again for each message) is
 * always held to that: a browser opens one from any page with the site's cookies, so a host that
 * is not ours is refused (cross-site WebSocket hijacking); one that hides
 * its host (`Origin: null`) with `MissingOriginError`; one without `Origin` (a client that is no
 * browser) passes. `@CallerOriginCheck()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerOriginCheck))` for every call; it needs no `@CallerOrigin()`.
 * @see RFC 6454
 */
export const CallerOriginCheck = def.factory(() => def.decorate());
