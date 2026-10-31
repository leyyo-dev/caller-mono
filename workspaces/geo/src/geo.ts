import ct from 'countries-and-timezones';
import countryToCurrency from 'country-to-currency';
import * as currencyCodes from 'currency-codes';
import * as isoCountries from 'i18n-iso-countries';
import type { Country, Currency, Geo, TimeZone } from './types.ts';

const currencyOf: Readonly<Record<string, string>> = countryToCurrency;

class GeoImpl implements Geo {
  private _countries: Map<string, Country> | undefined;
  private _currencies: Map<string, Currency> | undefined;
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
    const record = /^\d+$/.test(given) ? currencyCodes.number(given) : currencyCodes.code(given);
    return record === undefined ? undefined : this._currencyMap().get(record.code);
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
      this._currencies = new Map(
        currencyCodes.data.map((r) => [
          r.code,
          {
            code: r.code,
            numeric: r.number,
            digits: r.digits,
            name: r.currency,
            countries: users.get(r.code) ?? [],
          },
        ]),
      );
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
