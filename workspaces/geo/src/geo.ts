import ct from 'countries-and-timezones';
import countryToCurrency from 'country-to-currency';
import * as currencyCodes from 'currency-codes';
import isoCountries from 'i18n-iso-countries';
import type { Country, Currency, Geo, TimeZone } from './types.ts';

/**
 * What ISO 4217 changed after the data of `currency-codes` (2024-06), by its maintenance agency:
 * SIX, list one of 2026-09-17 and list three of 2026-01-01.
 */
const ADDED: readonly Omit<Currency, 'countries' | 'withdrawnOn'>[] = [
  { code: 'XAD', numeric: '396', digits: 2, name: 'Arab Accounting Dinar' },
  { code: 'XCG', numeric: '532', digits: 2, name: 'Caribbean Guilder' },
];
const WITHDRAWN: Readonly<Record<string, string>> = {
  ANG: '2025-03',
  BGN: '2026-01',
  CUC: '2021-06',
};

const currencyOf: Readonly<Record<string, string>> = countryToCurrency;

class GeoImpl implements Geo {
  private _countries: Map<string, Country> | undefined;
  private _currencies: Map<string, Currency> | undefined;
  /** The withdrawn currencies, for old records. */
  private _withdrawn: Map<string, Currency> | undefined;
  private _timeZones: Map<string, TimeZone> | undefined;

  findCountry(code: string): Country | undefined {
    const given = code.trim().toUpperCase();
    const alpha2 = /^\d+$/.test(given)
      ? isoCountries.numericToAlpha2(given)
      : given.length === 3
        ? isoCountries.alpha3ToAlpha2(given)
        : given;
    return alpha2 === undefined ? undefined : this._countryMap().get(alpha2);
  }

  countries(): readonly Country[] {
    return [...this._countryMap().values()];
  }

  countryName(code: string, language: string): string | undefined {
    const country = this.findCountry(code);
    return country === undefined ? undefined : isoCountries.getName(country.code, language);
  }

  findCurrency(code: string): Currency | undefined {
    const given = code.trim().toUpperCase();
    const inUse = this._currencyMap();
    const withdrawn = this._withdrawn ?? new Map<string, Currency>();
    if (!/^\d+$/.test(given)) {
      return inUse.get(given) ?? withdrawn.get(given);
    }
    const numeric = given.padStart(3, '0');
    return [...inUse.values(), ...withdrawn.values()].find((c) => c.numeric === numeric);
  }

  currencies(): readonly Currency[] {
    return [...this._currencyMap().values()];
  }

  findTimeZone(name: string): TimeZone | undefined {
    return this._timeZoneMap().get(name.trim());
  }

  timeZones(): readonly TimeZone[] {
    return [...this._timeZoneMap().values()];
  }

  private _countryMap(): Map<string, Country> {
    this._countries ??= new Map(
      Object.keys(isoCountries.getAlpha2Codes()).map((code) => [
        code,
        {
          code,
          alpha3: isoCountries.alpha2ToAlpha3(code) ?? '',
          numeric: isoCountries.alpha2ToNumeric(code) ?? '',
          name: isoCountries.getName(code, 'en') ?? code,
          currency: currencyOf[code],
          timeZones: (ct.getTimezonesForCountry(code) ?? []).map((t) => t.name),
        },
      ]),
    );
    return this._countries;
  }

  private _currencyMap(): Map<string, Currency> {
    if (this._currencies === undefined) {
      const users = new Map<string, string[]>();
      for (const [country, currency] of Object.entries(currencyOf)) {
        users.set(currency, [...(users.get(currency) ?? []), country]);
      }
      const all: Currency[] = [
        ...currencyCodes.data.map((r) => ({
          code: r.code,
          numeric: r.number,
          digits: r.digits,
          name: r.currency,
        })),
        // A later version of the data may have them itself.
        ...ADDED.filter((c) => currencyCodes.code(c.code) === undefined),
      ].map((c) => ({
        ...c,
        countries: users.get(c.code) ?? [],
        withdrawnOn: WITHDRAWN[c.code],
      }));
      const mapOf = (list: Currency[]): Map<string, Currency> =>
        new Map(list.map((c) => [c.code, c]));
      this._withdrawn = mapOf(all.filter((c) => c.withdrawnOn !== undefined));
      this._currencies = mapOf(all.filter((c) => c.withdrawnOn === undefined));
    }
    return this._currencies;
  }

  private _timeZoneMap(): Map<string, TimeZone> {
    this._timeZones ??= new Map(
      Object.values(ct.getAllTimezones({ deprecated: true })).map((t) => [
        t.name,
        {
          name: t.name,
          countries: [...t.countries],
          utcOffsetMinutes: t.utcOffset,
          dstOffsetMinutes: t.dstOffset,
          aliasOf: t.aliasOf ?? undefined,
        },
      ]),
    );
    return this._timeZones;
  }
}

/** Countries, currencies and time zones: `geo.findCountry('TR')?.currency`. */
export const geo: Geo = new GeoImpl();
