import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { ExchangeCurrencyItems } from '@leyyo/caller-geo';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

/** Every value ever published; the list may grow, never shrink. Add new values here too. */
const PUBLISHED = ['try', 'usd', 'eur', 'inr'];

describe('exchange currencies', () => {
  test('[caller-t125] every ExchangeCurrency value has a text', () => {
    const texts = en['leyyo.caller.ExchangeCurrency'] ?? {};
    for (const value of ExchangeCurrencyItems) {
      assert.equal(typeof texts[value] === 'string' && texts[value] !== '', true, value);
    }
  });

  test('[caller-t126] no published value was removed', () => {
    const items: readonly string[] = ExchangeCurrencyItems;
    for (const value of PUBLISHED) {
      assert.equal(items.includes(value), true, value);
    }
  });

  test('[caller-t127] values are lower-case ISO 4217 codes', () => {
    for (const value of ExchangeCurrencyItems) {
      assert.equal(/^[a-z]{3}$/.test(value), true, value);
    }
  });
});
