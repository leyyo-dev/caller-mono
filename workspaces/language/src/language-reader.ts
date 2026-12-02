import { languagePolicy } from '@leyyo/core';
import { CallerSettings, LruCache } from '@leyyo/caller';
import { CallerLanguageConfig } from './config/language.config.ts';

/**
 * Reads the language of the caller. Which tags a call may carry and how one is picked is the
 * language policy of leyyo/core (`languagePolicy`: ISO 639-1 languages by default, locales with
 * `@leyyo/i18n-locale`); this tool only knows where the caller sends it.
 * @see ISO 639-1
 */
export interface LanguageReader {
  /** Settings in code, over `CALLER_LANGUAGE_*`: `settings.configure({ header: 'Language' })`. */
  readonly settings: CallerSettings<CallerLanguageConfig>;
  /**
   * The tag a call gets for the value the caller sent (`Accept-Language`), negotiated by the
   * language policy (`languagePolicy.negotiate`); `undefined` when the middleware is off, nothing
   * was sent or the policy accepts none of it.
   */
  resolve(header: string | undefined): string | undefined;
  /**
   * The IANA time zone a caller stated (`Timezone: Europe/Istanbul`), as the runtime names it
   * (`europe/istanbul` -> `Europe/Istanbul`; an alias such as `Asia/Calcutta` as it is):
   * `Area/Location` names of letters, digits, `_`, `-` and `+`, and the single names `UTC`, `GMT`,
   * ...; at most 64 characters, and known to the runtime's time zone data (`Intl`). Offsets
   * (`+03:00`), abbreviations the data does not know and anything else give `undefined`. Results
   * are kept for the next calls.
   * @see IANA Time Zone Database
   * @see ECMA-402 6.5
   */
  timeZoneOf(value: string | undefined): string | undefined;
}

/** The shape of an IANA time zone name: `UTC`, `Europe/Istanbul`, `America/Argentina/Salta`. */
const TIME_ZONE = /^[A-Za-z][A-Za-z0-9_+-]{0,30}(\/[A-Za-z0-9_+-]{1,30}){0,2}$/;

/** The longest time zone name read. */
const MAX_TIME_ZONE_LENGTH = 64;

class LanguageReaderImpl implements LanguageReader {
  readonly settings = new CallerSettings(CallerLanguageConfig);
  /** The names checked so far; `null` for one that is not a time zone. */
  private readonly _timeZones = new LruCache<string, string | null>();

  timeZoneOf(value: string | undefined): string | undefined {
    const name = value?.trim();
    if (name === undefined || name.length > MAX_TIME_ZONE_LENGTH || !TIME_ZONE.test(name)) {
      return undefined;
    }
    return this._timeZones.get(name, (given) => this._canonical(given)) ?? undefined;
  }

  /** The runtime's name of a time zone, `null` when it knows none of that name. */
  private _canonical(name: string): string | null {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
    } catch {
      // A RangeError: the runtime's time zone data has no zone of this name.
      return null;
    }
  }

  resolve(header: string | undefined): string | undefined {
    if (this.settings.current === undefined || header === undefined || header.trim() === '') {
      return undefined;
    }
    return languagePolicy.negotiate(header);
  }
}

/** The language of the caller, also outside a call: `languageReader.resolve('tr-TR,en;q=0.8')`. */
export const languageReader: LanguageReader = new LanguageReaderImpl();
