import { callLanguage } from '@leyyo/core';
import { callerWriter, callerHeaders, defineCallerEnricher } from '@leyyo/caller';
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
    callerWriter.set('language', callLanguage.value);
    callerWriter.set('locale', callLanguage.locale);
    const settings = languageReader.settings.current;
    if (settings?.hasTimeZone === true) {
      const timeZone = languageReader.timeZoneOf(callerHeaders.read(ctx, settings.timeZoneHeader));
      if (timeZone !== undefined) {
        // The caller's own word wins over the zone of its IP (`@CallerIp`), in any order.
        callerWriter.set('timeZone', timeZone);
        callerWriter.set('isTimeZoneStated', true);
      }
    }
  },
  { isReplacedByGateway: true },
);

/**
 * Middleware that sets the language of the call of leyyo/core (`callLanguage`) to the tag the
 * language policy negotiates for `Accept-Language`, and writes it into `caller.language` and
 * `caller.locale` (the default language when the caller asks for nothing the policy accepts), so
 * error answers come in the caller's language. A `Timezone` header with an IANA name
 * (`Europe/Istanbul`, `languageReader.timeZoneOf`) goes into `caller.timeZone`, with
 * `caller.isTimeZoneStated`, so the zone of the IP (`@CallerIp`) never replaces it; a name that is
 * not a time zone is ignored. `@CallerLanguage()` on a controller or a route, or
 * `pipeline.use(registry.get(CallerLanguage))` for every call.
 * @see IANA Time Zone Database
 */
export const CallerLanguage = def.factory(() => def.decorate());
