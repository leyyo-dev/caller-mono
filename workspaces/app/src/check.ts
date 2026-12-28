import { CALL_REQUEST, defineCheck } from '@leyyo/core';
import { CALLER_CONTEXTS, callerHeaders } from '@leyyo/caller';
import { HTTP_RESPONSE } from '@leyyo/server';
import { appParser } from './app-parser.ts';
import { OutdatedAppError } from './errors/outdated-app.error.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineCheck({
  fqn: FQN.of('CallerAppCheck'),
  contexts: CALLER_CONTEXTS,
  failure: OutdatedAppError,
});

def.setCallback((ctx) => {
  const settings = appParser.settings.current;
  if (ctx.find(CALL_REQUEST) === undefined || settings?.shouldRefuse !== true) {
    return true;
  }
  const value = callerHeaders.read(ctx, settings.header);
  const app = value === undefined ? undefined : appParser.parse(value);
  if (app?.isOutdated !== true || app.minimum === undefined) {
    return true;
  }
  if (settings.answerHeader !== '') {
    ctx.find(HTTP_RESPONSE)?.setHeader(settings.answerHeader, app.minimum);
  }
  throw new OutdatedAppError({
    app: app.name,
    ...(app.version === undefined ? {} : { version: app.version }),
    minimum: app.minimum,
  });
});

/**
 * Middleware that refuses a call of an app older than its minimum version (`CALLER_APP_MINIMUM`)
 * with `OutdatedAppError` (403) and tells it the version it needs in `App-Expected-Version`, in
 * HTTP, GraphQL, WebSocket and gRPC calls. It refuses only with `CALLER_APP_SHOULD_REFUSE=true`; a
 * call without the `App` header (a browser, another service) and an app without a minimum pass.
 * `@CallerAppCheck()` on a route or a controller, or `pipeline.use(registry.get(CallerAppCheck))`
 * for every call; it needs no `@CallerApp()`.
 */
export const CallerAppCheck = def.factory(() => def.decorate());
