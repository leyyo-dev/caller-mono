import { callLanguage } from '@leyyo/core';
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
    // The language of the call in leyyo/core: error texts and outgoing calls use it.
    callLanguage.set(found.locale);
  }
});

/**
 * Middleware that writes `caller.language` and `caller.locale`, and the language of the call of
 * leyyo/core (`callLanguage`), so error answers come in the caller's language: `@CallerLanguage()`
 * on a controller or a route, or `pipeline.use(registry.get(CallerLanguage))` for every call.
 */
export const CallerLanguage = def.factory(() => def.decorate());
