import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import { Field, parseInput, ValidationError } from '@leyyo/core';
import {
  countriesAndTimezones,
  countryToCurrency,
  currencyCodes,
  geo,
  IsCountry,
  IsCurrency,
  IsTimeZone,
  isoCountries,
} from '@leyyo/caller-geo';

type FieldDecorator = (value: undefined, context: ClassFieldDecoratorContext) => void;

/** Whether `value` passes `rule` in the input pipeline of leyyo/core. */
function passes(rule: FieldDecorator, value: unknown): boolean {
  class Probe {
    @Field('unknown') @rule value: unknown;
  }
  try {
    parseInput<Probe>({ value }, Probe);
    return true;
  } catch (e) {
    if (e instanceof ValidationError) {
      return false;
    }
    throw e;
  }
}

describe('[1.1] countries', () => {
  test('[1.1.1] finds a country by alpha-2, alpha-3 or numeric code, in any case', () => {
    const turkey = geo.findCountry('tr');
    testMatch.like(turkey, { code: 'TR', alpha3: 'TUR', numeric: '792', currency: 'TRY' });
    assert.ok(turkey?.timeZones.includes('Europe/Istanbul'));
    assert.equal(geo.findCountry('TUR')?.code, 'TR');
    assert.equal(geo.findCountry('792')?.code, 'TR');
    assert.equal(geo.findCountry('XX'), undefined);
  });

  test('[1.1.2] lists every country and names it in a language', () => {
    assert.ok(geo.countries().length > 240);
    assert.equal(geo.countryName('DE', 'tr'), 'Almanya');
    assert.equal(geo.countryName('DE', 'en'), 'Germany');
    assert.equal(geo.countryName('XX', 'en'), undefined);
  });
});

describe('[1.2] currencies', () => {
  test('[1.2.1] finds a currency by alpha or numeric code with the countries that use it', () => {
    const euro = geo.findCurrency('eur');
    testMatch.like(euro, { code: 'EUR', numeric: '978', digits: 2, name: 'Euro' });
    assert.ok(euro?.countries.includes('DE'));
    assert.equal(geo.findCurrency('949')?.code, 'TRY');
    assert.equal(geo.findCurrency('XYZ'), undefined);
    assert.ok(geo.currencies().length > 150);
  });
});

describe('[1.3] time zones', () => {
  test('[1.3.1] finds a time zone with its offsets and countries, aliases included', () => {
    testMatch.like(geo.findTimeZone('Europe/Istanbul'), {
      countries: ['TR'],
      utcOffsetMinutes: 180,
      dstOffsetMinutes: 180,
      aliasOf: undefined,
    });
    assert.equal(geo.findTimeZone('Asia/Istanbul')?.aliasOf, 'Europe/Istanbul');
    assert.equal(geo.findTimeZone('Mars/Base'), undefined);
    assert.ok(geo.timeZones().length > 300);
  });
});

describe('[1.4] validators', () => {
  test('[1.4.1] IsCountry takes upper-case alpha-2 codes only', () => {
    assert.equal(passes(IsCountry(), 'TR'), true);
    assert.equal(passes(IsCountry(), 'tr'), false);
    assert.equal(passes(IsCountry(), 'TUR'), false);
    assert.equal(passes(IsCountry(), 'XX'), false);
  });

  test('[1.4.2] IsCurrency takes upper-case alpha codes only', () => {
    assert.equal(passes(IsCurrency(), 'TRY'), true);
    assert.equal(passes(IsCurrency(), 'try'), false);
    assert.equal(passes(IsCurrency(), 949), false);
  });

  test('[1.4.3] IsTimeZone takes IANA names', () => {
    assert.equal(passes(IsTimeZone(), 'Europe/Istanbul'), true);
    assert.equal(passes(IsTimeZone(), 'GMT+3'), false);
  });
});

describe('[1.5] libraries', () => {
  test('[1.5.1] re-exports the wrapped libraries', () => {
    assert.equal(isoCountries.alpha2ToAlpha3('TR'), 'TUR');
    assert.equal(currencyCodes.code('TRY')?.digits, 2);
    assert.equal(countryToCurrency.TR, 'TRY');
    assert.ok(countriesAndTimezones.getCountry('TR').timezones.includes('Europe/Istanbul'));
  });
});
