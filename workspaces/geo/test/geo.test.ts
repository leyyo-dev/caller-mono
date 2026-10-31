import { describe, expect, it } from 'vitest';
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
  it('[1.1.1] finds a country by alpha-2, alpha-3 or numeric code, in any case', () => {
    const turkey = geo.findCountry('tr');
    expect(turkey).toMatchObject({ code: 'TR', alpha3: 'TUR', numeric: '792', currency: 'TRY' });
    expect(turkey?.timeZones).toContain('Europe/Istanbul');
    expect(geo.findCountry('TUR')?.code).toBe('TR');
    expect(geo.findCountry('792')?.code).toBe('TR');
    expect(geo.findCountry('XX')).toBeUndefined();
  });

  it('[1.1.2] lists every country and names it in a language', () => {
    expect(geo.countries().length).toBeGreaterThan(240);
    expect(geo.countryName('DE', 'tr')).toBe('Almanya');
    expect(geo.countryName('DE', 'en')).toBe('Germany');
    expect(geo.countryName('XX', 'en')).toBeUndefined();
  });
});

describe('[1.2] currencies', () => {
  it('[1.2.1] finds a currency by alpha or numeric code with the countries that use it', () => {
    const euro = geo.findCurrency('eur');
    expect(euro).toMatchObject({ code: 'EUR', numeric: '978', digits: 2, name: 'Euro' });
    expect(euro?.countries).toContain('DE');
    expect(geo.findCurrency('949')?.code).toBe('TRY');
    expect(geo.findCurrency('XYZ')).toBeUndefined();
    expect(geo.currencies().length).toBeGreaterThan(150);
  });
});

describe('[1.3] time zones', () => {
  it('[1.3.1] finds a time zone with its offsets and countries, aliases included', () => {
    expect(geo.findTimeZone('Europe/Istanbul')).toMatchObject({
      countries: ['TR'],
      utcOffsetMinutes: 180,
      dstOffsetMinutes: 180,
      aliasOf: undefined,
    });
    expect(geo.findTimeZone('Asia/Istanbul')?.aliasOf).toBe('Europe/Istanbul');
    expect(geo.findTimeZone('Mars/Base')).toBeUndefined();
    expect(geo.timeZones().length).toBeGreaterThan(300);
  });
});

describe('[1.4] validators', () => {
  it('[1.4.1] IsCountry takes upper-case alpha-2 codes only', () => {
    expect(passes(IsCountry(), 'TR')).toBe(true);
    expect(passes(IsCountry(), 'tr')).toBe(false);
    expect(passes(IsCountry(), 'TUR')).toBe(false);
    expect(passes(IsCountry(), 'XX')).toBe(false);
  });

  it('[1.4.2] IsCurrency takes upper-case alpha codes only', () => {
    expect(passes(IsCurrency(), 'TRY')).toBe(true);
    expect(passes(IsCurrency(), 'try')).toBe(false);
    expect(passes(IsCurrency(), 949)).toBe(false);
  });

  it('[1.4.3] IsTimeZone takes IANA names', () => {
    expect(passes(IsTimeZone(), 'Europe/Istanbul')).toBe(true);
    expect(passes(IsTimeZone(), 'GMT+3')).toBe(false);
  });
});

describe('[1.5] libraries', () => {
  it('[1.5.1] re-exports the wrapped libraries', () => {
    expect(isoCountries.alpha2ToAlpha3('TR')).toBe('TUR');
    expect(currencyCodes.code('TRY')?.digits).toBe(2);
    expect(countryToCurrency.TR).toBe('TRY');
    expect(countriesAndTimezones.getCountry('TR').timezones).toContain('Europe/Istanbul');
  });
});
