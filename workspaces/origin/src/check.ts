import { CALL_REQUEST, defineCheck } from '@leyyo/core';
import { CALLER_CONTEXTS, callerHeaders } from '@leyyo/caller';
import { ForbiddenOriginError } from './errors.ts';
import { originClassifier } from './origin-classifier.ts';

const def = defineCheck({
  fqn: 'leyyo.caller.CallerOriginCheck',
  contexts: CALLER_CONTEXTS,
  failure: ForbiddenOriginError,
});

def.setCallback((ctx) => {
  if (
    ctx.find(CALL_REQUEST) === undefined ||
    originClassifier.settings.current?.shouldRefuse !== true
  ) {
    return true;
  }
  const found = originClassifier.classify(
    callerHeaders.read(ctx, 'Origin'),
    callerHeaders.read(ctx, 'Referer'),
  );
  if (found?.kind === 'forbidden') {
    throw new ForbiddenOriginError({ host: found.host });
  }
  return true;
});

/**
 * Middleware that refuses a call from a `forbidden` host (`CALLER_ORIGIN_FORBIDDEN`, by `Origin`,
 * else `Referer`) with `ForbiddenOriginError` (403), in HTTP, GraphQL, WebSocket (the upgrade
 * request) and gRPC calls. It refuses only with `CALLER_ORIGIN_SHOULD_REFUSE=true`; a call without
 * the headers passes. `@CallerOriginCheck()` on a route or a controller, or
 * `pipeline.use(registry.get(CallerOriginCheck))` for every call; it needs no `@CallerOrigin()`.
 */
export const CallerOriginCheck = def.factory(() => def.decorate());
