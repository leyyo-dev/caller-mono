import { callerWriter, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { originClassifier } from './origin-classifier.ts';

const def = defineCallerEnricher(
  'leyyo.caller.CallerOrigin',
  (ctx) => {
    const found = originClassifier.classify(
      callerHeaders.read(ctx, 'Origin'),
      callerHeaders.read(ctx, 'Referer'),
    );
    if (found !== undefined) {
      callerWriter.set('originHost', found.host);
      callerWriter.set('originKind', found.kind);
    }
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that writes `caller.originHost` and `caller.originKind`; it only marks the call,
 * it never refuses one: `@CallerOrigin()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerOrigin))` for every call.
 */
export const CallerOrigin = def.factory(() => def.decorate());
