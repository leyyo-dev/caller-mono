import { callLanguage } from '@leyyo/core';
import { caller, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
import { languageReader } from './language-reader.ts';

const def = defineCallerEnricher(
  'leyyo.caller.CallerLanguage',
  (ctx) => {
    const header = languageReader.settings.current?.header;
    if (header === undefined) {
      return;
    }
    const tag = languageReader.resolve(callerHeaders.read(ctx, header));
    if (tag !== undefined) {
      // The language of the call in leyyo/core: error texts, Content-Language and outgoing calls use it.
      callLanguage.set(tag);
    }
    caller.set('language', callLanguage.value);
    caller.set('locale', callLanguage.locale);
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that sets the language of the call of leyyo/core (`callLanguage`) to the tag the
 * language policy negotiates for `Accept-Language`, and writes it into `caller.language` and
 * `caller.locale` (the default language when the caller asks for nothing the policy accepts), so
 * error answers come in the caller's language: `@CallerLanguage()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerLanguage))` for every call.
 */
export const CallerLanguage = def.factory(() => def.decorate());
