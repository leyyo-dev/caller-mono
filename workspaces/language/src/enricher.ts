import { caller, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { languageMatcher } from './language-matcher.ts';

const def = defineCallerEnricher('leyyo.caller.CallerLanguage', (ctx) => {
  const header = languageMatcher.settings.current?.header;
  if (header === undefined) {
    return;
  }
  const found = languageMatcher.resolve(callerHeaders.read(ctx, header));
  if (found !== undefined) {
    caller.set('language', found.language);
    caller.set('locale', found.locale);
  }
});

/**
 * Middleware that writes `caller.language` and `caller.locale`: `@CallerLanguage()` on a
 * controller or a route, or `pipeline.use(registry.get(CallerLanguage))` for every call.
 */
export const CallerLanguage = def.factory(() => def.decorate());
