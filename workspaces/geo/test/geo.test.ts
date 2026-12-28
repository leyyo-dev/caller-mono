import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Field, parseInput, ValidationError } from '@leyyo/core';
import {
  countriesAndTimezones,
  CountryCodeFormItems,
  CountryCodeItems,
  countryToCurrency,
  currencyCodes,
  CurrencyCodeItems,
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
    @Field('unknown')
    @rule
    value: unknown;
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

describe('countries', () => {
  test('[caller-t116] finds a country by alpha-2, alpha-3 or numeric code, in any case', () => {
    const turkey = geo.findCountry('tr');
    testMatch.like(turkey, { code: 'TR', alpha3: 'TUR', numeric: '792', currency: 'TRY' });
    assert.ok(turkey?.timeZones.includes('Europe/Istanbul'));
    assert.equal(geo.findCountry('TUR')?.code, 'TR');
    assert.equal(geo.findCountry('792')?.code, 'TR');
    assert.equal(geo.findCountry('XX'), undefined);
  });

  test('[caller-t117] lists every country and names it in a language', () => {
    assert.ok(geo.countries().length > 240);
    assert.equal(geo.countryName('DE', 'tr'), 'Almanya');
    assert.equal(geo.countryName('DE', 'en'), 'Germany');
    assert.equal(geo.countryName('XX', 'en'), undefined);
  });
});

describe('currencies', () => {
  test('[caller-t118] finds a currency by alpha or numeric code with the countries that use it', () => {
    const euro = geo.findCurrency('eur');
    testMatch.like(euro, { code: 'EUR', numeric: '978', digits: 2, name: 'Euro' });
    assert.ok(euro?.countries.includes('DE'));
    assert.equal(geo.findCurrency('949')?.code, 'TRY');
    assert.equal(geo.findCurrency('XYZ'), undefined);
    assert.ok(geo.currencies().length > 150);
  });

  test('[caller-t492] a withdrawn currency is found for old records and is not listed; its number goes to the one in use', () => {
    testMatch.like(geo.findCurrency('bgn'), {
      code: 'BGN',
      numeric: '975',
      withdrawnOn: '2026-01',
    });
    assert.equal(geo.findCurrency('975')?.code, 'BGN');
    testMatch.like(geo.findCurrency('XCG'), {
      numeric: '532',
      digits: 2,
      withdrawnOn: undefined,
      countries: ['CW', 'SX'],
    });
    assert.equal(geo.findCurrency('ANG')?.withdrawnOn, '2025-03');
    assert.equal(geo.findCurrency('532')?.code, 'XCG');
    assert.equal(geo.findCurrency('396')?.code, 'XAD');
    testMatch.same(
      geo
        .currencies()
        .map((c) => c.code)
        .sort(),
      [...CurrencyCodeItems].sort(),
    );
  });
});

describe('time zones', () => {
  test('[caller-t119] finds a time zone with its offsets and countries, aliases included', () => {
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

describe('validators', () => {
  test('[caller-t120] IsCountry takes the form its option names, alpha-2 without one, in upper case only', () => {
    assert.equal(passes(IsCountry(), 'TR'), true);
    assert.equal(passes(IsCountry(), 'tr'), false);
    assert.equal(passes(IsCountry(), 'TUR'), false);
    assert.equal(passes(IsCountry(), 'XX'), false);
    assert.equal(passes(IsCountry({ code: 'alpha-2' }), 'TR'), true);
    const given = ['TR', 'TUR', '792', '008', '8', 'tur', 'XXX', '999', ' TUR', 792];
    const passing = (code: 'alpha-3' | 'numeric'): unknown[] =>
      given.filter((v) => passes(IsCountry({ code }), v));
    testMatch.same(passing('alpha-3'), ['TUR']);
    testMatch.same(passing('numeric'), ['792', '008']);
  });

  test('[caller-t493] every country passes in each form with its own code', () => {
    assert.equal(CountryCodeItems.length, geo.countries().length);
    for (const country of geo.countries()) {
      const codes = {
        'alpha-2': country.code,
        'alpha-3': country.alpha3,
        numeric: country.numeric,
      };
      for (const code of CountryCodeFormItems) {
        assert.equal(passes(IsCountry({ code }), codes[code]), true, `${country.code} ${code}`);
      }
    }
  });

  test('[caller-t494] an unknown form is a developer error where the rule is used', () => {
    const wrong = 'alpha2' as 'alpha-2';
    assert.equal(
      testTool.codeOf(() => IsCountry({ code: wrong })),
      'leyyo.caller.invalid-code-form',
    );
    assert.equal(
      testTool.codeOf(() => IsCurrency({ code: 'alpha-2' as 'alpha-3' })),
      'leyyo.caller.invalid-code-form',
    );
  });

  test('[caller-t495] the rules are types of a field too, with their options', () => {
    class AddressDto {
      @Field('leyyo.caller.IsCountry')
      country!: string;
      @Field("leyyo.caller.IsCountry<{ code: 'alpha-3' }>")
      country3!: string;
      @Field("leyyo.caller.IsCurrency<{ code: 'numeric' }>")
      currency!: string;
    }
    const given = { country: 'TR', country3: 'TUR', currency: '949' };
    testMatch.like(parseInput<AddressDto>(given, AddressDto), given);
    assert.throws(() => parseInput<AddressDto>({ ...given, country3: 'TR' }, AddressDto));
  });

  test('[caller-t121] IsCurrency takes codes in use, alpha in upper case or numeric with the option', () => {
    assert.equal(passes(IsCurrency(), 'TRY'), true);
    assert.equal(passes(IsCurrency(), 'try'), false);
    assert.equal(passes(IsCurrency(), 949), false);
    assert.equal(passes(IsCurrency(), '949'), false);
    assert.equal(passes(IsCurrency(), 'XCG'), true);
    assert.equal(passes(IsCurrency(), 'BGN'), false);
    const given = ['949', '008', '8', 'TRY', '975', '532', 949];
    testMatch.same(
      given.filter((v) => passes(IsCurrency({ code: 'numeric' }), v)),
      ['949', '008', '532'],
    );
  });

  test('[caller-t122] IsTimeZone takes IANA names', () => {
    assert.equal(passes(IsTimeZone(), 'Europe/Istanbul'), true);
    assert.equal(passes(IsTimeZone(), 'GMT+3'), false);
  });

  test('[caller-t346] a value that passes a validator is always found by geo', () => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let countries = 0;
    for (const first of letters) {
      for (const second of letters) {
        const code = first + second;
        if (passes(IsCountry(), code)) {
          countries++;
          assert.notEqual(geo.findCountry(code), undefined, code);
        }
      }
    }
    assert.equal(countries, geo.countries().length);
    const currencies = [...currencyCodes.codes(), 'XXA', 'EUR', 'eur'];
    for (const code of currencies) {
      if (passes(IsCurrency(), code)) {
        assert.notEqual(geo.findCurrency(code), undefined, code);
      }
    }
    const zones = [...Object.keys(countriesAndTimezones.getAllTimezones()), 'GMT+3', 'Mars/Base'];
    for (const name of zones) {
      if (passes(IsTimeZone(), name)) {
        assert.notEqual(geo.findTimeZone(name), undefined, name);
      }
    }
  });
});

describe('libraries', () => {
  test('[caller-t123] re-exports the wrapped libraries', () => {
    assert.equal(isoCountries.alpha2ToAlpha3('TR'), 'TUR');
    assert.equal(currencyCodes.code('TRY')?.digits, 2);
    assert.equal(countryToCurrency.TR, 'TRY');
    assert.ok(countriesAndTimezones.getCountry('TR').timezones.includes('Europe/Istanbul'));
  });
});
