import { CallerSettings } from '@leyyo/caller';
import { match } from '@formatjs/intl-localematcher';
import { CallerLanguageConfig } from './config/language.config.ts';

/** The language and locale chosen for a caller. */
export interface LanguageMatch {
  /** Language subtag, `tr`. */
  readonly language: string;
  /** Full tag, `tr-TR`. */
  readonly locale: string;
}

/** Finds the language of the caller from `Accept-Language`. */
export interface LanguageMatcher {
  /** Settings in code, over `CALLER_LANGUAGE_*`: `settings.configure({ available: ['en', 'tr'] })`. */
  readonly settings: CallerSettings<CallerLanguageConfig>;
  /**
   * The tags of an `Accept-Language` value, best first (by `q`, then by order), canonical
   * (`tr-tr` → `tr-TR`); malformed tags, `*` and `q=0` are left out.
   */
  parse(header: string): readonly string[];
  /**
   * The language for an `Accept-Language` value with the settings in effect; the default
   * language when the value is empty or nothing matches. `undefined` when the middleware is off.
   */
  resolve(header: string | undefined): LanguageMatch | undefined;
}

class LanguageMatcherImpl implements LanguageMatcher {
  readonly settings = new CallerSettings(CallerLanguageConfig);

  parse(header: string): readonly string[] {
    const tags: { tag: string; q: number; order: number }[] = [];
    header.split(',').forEach((part, order) => {
      const [rawTag = '', ...params] = part.split(';').map((p) => p.trim());
      const q = params.find((p) => p.startsWith('q='));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      const tag = this._canonical(rawTag);
      if (tag !== undefined && Number.isFinite(weight) && weight > 0) {
        tags.push({ tag, q: weight, order });
      }
    });
    return tags.sort((a, b) => b.q - a.q || a.order - b.order).map((t) => t.tag);
  }

  resolve(header: string | undefined): LanguageMatch | undefined {
    const settings = this.settings.current;
    if (settings === undefined) {
      return undefined;
    }
    const requested = (header === undefined ? [] : this.parse(header))
      .map((tag) => this._canonical(settings.replace[tag.toLowerCase()] ?? tag))
      .filter((tag) => tag !== undefined);
    const fallback = this._canonical(settings.default) ?? 'en';
    if (settings.available.length === 0) {
      const tag = requested[0] ?? fallback;
      return { language: this._languageOf(tag), locale: tag };
    }
    const matched = match(requested, settings.available, fallback);
    // `tr` of the available list keeps the region the caller asked for: `tr-TR`.
    const locale = requested.find((tag) => tag === matched || tag.startsWith(`${matched}-`));
    return { language: this._languageOf(matched), locale: locale ?? matched };
  }

  private _languageOf(tag: string): string {
    return tag.split('-')[0] ?? tag;
  }

  private _canonical(tag: string): string | undefined {
    if (tag === '' || tag === '*') {
      return undefined;
    }
    try {
      return Intl.getCanonicalLocales(tag)[0];
    } catch {
      return undefined;
    }
  }
}

/** The language of the caller, also outside a call: `languageMatcher.resolve('tr-TR,en;q=0.8')`. */
export const languageMatcher: LanguageMatcher = new LanguageMatcherImpl();
