import { callerWriter, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { HTTP_RESPONSE } from '@leyyo/server';
import { appParser } from './app-parser.ts';

const def = defineCallerEnricher(
  'leyyo.caller.CallerApp',
  (ctx) => {
    const settings = appParser.settings.current;
    const value = settings === undefined ? undefined : callerHeaders.read(ctx, settings.header);
    const app = value === undefined ? undefined : appParser.parse(value);
    if (settings === undefined || app === undefined) {
      return;
    }
    callerWriter.set('appName', app.name);
    if (app.version !== undefined) {
      callerWriter.set('appVersion', app.version);
    }
    callerWriter.set('isKnownApp', app.isKnown);
    callerWriter.set('isOutdatedApp', app.isOutdated);
    if (app.isOutdated && app.minimum !== undefined && settings.answerHeader !== '') {
      ctx.find(HTTP_RESPONSE)?.setHeader(settings.answerHeader, app.minimum);
    }
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that writes `caller.appName`, `caller.appVersion`, `caller.isKnownApp` and
 * `caller.isOutdatedApp`, and tells an outdated app the version it needs in `App-Expected-Version`:
 * `@CallerApp()` on a controller or a route, or `pipeline.use(registry.get(CallerApp))` for every
 * call.
 */
export const CallerApp = def.factory(() => def.decorate());
