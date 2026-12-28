import { readFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { BaseError, DeveloperError, getFqn, LanguageCodeItems } from '@leyyo/core';
import * as pkg from '@leyyo/caller-geo';
import {
  CountryCodeFormItems,
  CountryCodeItems,
  CurrencyCodeFormItems,
  CurrencyCodeItems,
  currencyCodes,
  ExchangeCurrencyItems,
  geo,
  isoCountries,
  LocaleCodeItems,
  TimeZoneItems,
} from '@leyyo/caller-geo';

const en = JSON.parse(
  readFileSync(new URL('../src/assets/i18n/en.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

/** Every value ever published; the list may grow, never shrink. Add new values here too. */
const PUBLISHED = ['TRY', 'USD', 'EUR', 'INR'];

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

  test('[caller-t127] values are currency codes (upper case, ISO 4217)', () => {
    const codes: readonly string[] = CurrencyCodeItems;
    for (const value of ExchangeCurrencyItems) {
      assert.equal(codes.includes(value), true, value);
    }
  });
});

describe('currency codes', () => {
  test('[caller-t364] CurrencyCode is every ISO 4217 code in use, in upper case', () => {
    // The data of currency-codes is of 2024-06; the three codes withdrawn since and the two new ones
    // are those of the list of SIX (2026-09-17).
    const changed = new Set(['ANG', 'BGN', 'CUC', 'XAD', 'XCG']);
    testMatch.same(
      [...CurrencyCodeItems].sort(),
      [...currencyCodes.codes().filter((c) => !changed.has(c)), 'XAD', 'XCG'].sort(),
    );
    assert.equal(CurrencyCodeItems.length, 178);
    for (const value of CurrencyCodeItems) {
      assert.equal(/^[A-Z]{3}$/.test(value), true, value);
    }
  });

  test('[caller-t496] the forms of the codes have their texts', () => {
    for (const [fqn, items] of [
      ['leyyo.caller.CountryCodeForm', CountryCodeFormItems],
      ['leyyo.caller.CurrencyCodeForm', CurrencyCodeFormItems],
    ] as const) {
      testMatch.same(Object.keys(en[fqn] ?? {}).sort(), [...items].sort());
      assert.equal(getFqn(items), fqn);
    }
  });

  test('[caller-t365] every CurrencyCode value has a text', () => {
    const texts = en['leyyo.caller.CurrencyCode'] ?? {};
    for (const value of CurrencyCodeItems) {
      assert.equal(typeof texts[value] === 'string' && texts[value] !== '', true, value);
    }
  });
});

describe('country codes', () => {
  test('[caller-t367] CountryCode is every alpha-2 code of i18n-iso-countries, in upper case', () => {
    testMatch.same([...CountryCodeItems].sort(), Object.keys(isoCountries.getAlpha2Codes()).sort());
    for (const value of CountryCodeItems) {
      assert.equal(/^[A-Z]{2}$/.test(value), true, value);
      assert.notEqual(geo.findCountry(value), undefined, value);
    }
  });

  test('[caller-t380] TimeZone is the list of IANA time zones of the engine, under its FQN', () => {
    testMatch.same([...TimeZoneItems], Intl.supportedValuesOf('timeZone'));
    assert.ok(TimeZoneItems.includes('Europe/Istanbul'));
    assert.equal(getFqn(TimeZoneItems), 'leyyo.caller.TimeZone');
  });

  test('[caller-t368] every CountryCode value has a text', () => {
    const texts = en['leyyo.caller.CountryCode'] ?? {};
    for (const value of CountryCodeItems) {
      assert.equal(typeof texts[value] === 'string' && texts[value] !== '', true, value);
    }
  });
});

describe('locales', () => {
  test('[caller-t477] LocaleCode is a LanguageCode and a CountryCode in the canonical form of BCP 47, each once', () => {
    const languages: readonly string[] = LanguageCodeItems;
    const countries: readonly string[] = CountryCodeItems;
    for (const value of LocaleCodeItems) {
      const [language = '', country = '', ...rest] = value.split('-');
      assert.ok(languages.includes(language) && countries.includes(country), value);
      assert.equal(rest.length, 0, value);
      testMatch.same(Intl.getCanonicalLocales(value), [value]);
    }
    assert.equal(new Set(LocaleCodeItems).size, LocaleCodeItems.length);
    assert.equal(getFqn(LocaleCodeItems), 'leyyo.caller.LocaleCode');
  });

  test('[caller-t478] the list keeps its 461 published values and the usual locales', () => {
    // The list may grow, never shrink: raise the number with it.
    assert.ok(LocaleCodeItems.length >= 461);
    const items: readonly string[] = LocaleCodeItems;
    for (const value of ['tr-TR', 'en-US', 'en-GB', 'de-DE', 'pt-BR', 'zh-CN', 'zh-TW', 'nb-NO']) {
      assert.ok(items.includes(value), value);
    }
  });

  test('[caller-t479] every LocaleCode value has a text', () => {
    const texts = en['leyyo.caller.LocaleCode'] ?? {};
    for (const value of LocaleCodeItems) {
      assert.equal(typeof texts[value] === 'string' && texts[value] !== value, true, value);
    }
  });
});

describe('error texts', () => {
  test('[caller-t425] every exported error class has a text', () => {
    const texts = en['leyyo.caller.error'] ?? {};
    const exported: unknown[] = Object.values(pkg);
    const errors = exported.filter(
      (v): v is typeof BaseError =>
        typeof v === 'function' &&
        v.prototype instanceof BaseError &&
        !(v.prototype instanceof DeveloperError),
    );
    testMatch.same(errors.map((e) => e.name).sort(), [
      'InvalidWideValueError',
      'WideRateMissingError',
    ]);
    for (const error of errors) {
      assert.equal(
        typeof texts[error.name] === 'string' && texts[error.name] !== '',
        true,
        error.name,
      );
    }
  });
});
