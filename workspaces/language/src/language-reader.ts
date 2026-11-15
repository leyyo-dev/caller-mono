import { languagePolicy } from '@leyyo/core';
import { CallerSettings } from '@leyyo/caller';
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
}

class LanguageReaderImpl implements LanguageReader {
  readonly settings = new CallerSettings(CallerLanguageConfig);

  resolve(header: string | undefined): string | undefined {
    if (this.settings.current === undefined || header === undefined || header.trim() === '') {
      return undefined;
    }
    return languagePolicy.negotiate(header);
  }
}

/** The language of the caller, also outside a call: `languageReader.resolve('tr-TR,en;q=0.8')`. */
export const languageReader: LanguageReader = new LanguageReaderImpl();
