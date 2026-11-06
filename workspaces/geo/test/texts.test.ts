import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ExchangeCurrencyItems } from '@leyyo/caller-geo';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

/** Every value ever published; the list may grow, never shrink. Add new values here too. */
const PUBLISHED = ['try', 'usd', 'eur', 'inr'];

describe('[3.1] exchange currencies', () => {
  it('[3.1.1] every ExchangeCurrency value has a text', () => {
    const texts = en['leyyo.caller.ExchangeCurrency'] ?? {};
    for (const value of ExchangeCurrencyItems) {
      expect(typeof texts[value] === 'string' && texts[value] !== '', value).toBe(true);
    }
  });

  it('[3.1.2] no published value was removed', () => {
    const items: readonly string[] = ExchangeCurrencyItems;
    for (const value of PUBLISHED) {
      expect(items.includes(value), value).toBe(true);
    }
  });

  it('[3.1.3] values are lower-case ISO 4217 codes', () => {
    for (const value of ExchangeCurrencyItems) {
      expect(/^[a-z]{3}$/.test(value), value).toBe(true);
    }
  });
});
