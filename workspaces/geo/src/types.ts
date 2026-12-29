import type { CountryCodeForm } from './country-code-form.ts';
import type { CurrencyCodeForm } from './currency-code-form.ts';
import type {
  CountryCode,
  CurrencyCode,
  DateWide,
  FiscalWide,
  MoneyWide,
  TimeZone as TimeZoneName,
  UnitId,
  UnitWide,
} from '@leyyo/caller-types';

/**
 * A country, by ISO 3166-1.
 * @see ISO 3166-1
 */
export interface Country {
  /** Alpha-2 code, `TR`. */
  readonly code: string;
  /** Alpha-3 code, `TUR`. */
  readonly alpha3: string;
  /** Numeric code, `792`. */
  readonly numeric: string;
  /** English name, `Türkiye`; `geo.countryName` gives it in other languages. */
  readonly name: string;
  /**
   * ISO 4217 code of its currency, `TRY`.
   * @see ISO 4217
   */
  readonly currency: string | undefined;
  /** IANA names of its time zones, `['Europe/Istanbul']`. */
  readonly timeZones: readonly string[];
}

/**
 * A currency, by ISO 4217.
 * @see ISO 4217
 */
export interface Currency {
  /** Alpha code, `TRY`. */
  readonly code: string;
  /** Numeric code, `949`. */
  readonly numeric: string;
  /** Digits after the decimal point, `2`. */
  readonly digits: number;
  /** English name, `Turkish Lira`. */
  readonly name: string;
  /** Alpha-2 codes of the countries that use it. */
  readonly countries: readonly string[];
  /**
   * The month it was withdrawn from the standard, `2026-01` for `BGN`; `undefined` for a currency in
   * use.
   */
  readonly withdrawnOn: string | undefined;
}

/** Options of `@IsCountry`. */
export interface CountryRuleOptions {
  /**
   * The form of the code the field takes: `alpha-2` (`TR`, the default), `alpha-3` (`TUR`) or
   * `numeric` (`792`). One form for a field, so a country is stored in one way.
   * @see ISO 3166-1
   */
  readonly code?: CountryCodeForm;
}

/** Options of `@IsCurrency`. */
export interface CurrencyRuleOptions {
  /**
   * The form of the code the field takes: `alpha-3` (`TRY`, the default) or `numeric` (`949`).
   * @see ISO 4217
   */
  readonly code?: CurrencyCodeForm;
}

/**
 * A time zone of the IANA database.
 * @see IANA Time Zone Database
 */
export interface TimeZone {
  /** IANA name, `Europe/Istanbul`. */
  readonly name: string;
  /** Alpha-2 codes of the countries that use it. */
  readonly countries: readonly string[];
  /** Offset from UTC in minutes, in standard time. */
  readonly utcOffsetMinutes: number;
  /** Offset from UTC in minutes, in daylight saving time; the same as in standard time without it. */
  readonly dstOffsetMinutes: number;
  /** The zone it is another name of, for an alias (`Asia/Istanbul` → `Europe/Istanbul`). */
  readonly aliasOf: string | undefined;
}

/**
 * Reference data of countries, currencies and time zones.
 * @see ISO 3166-1
 * @see ISO 4217
 * @see IANA Time Zone Database
 */
export interface Geo {
  /** The country of an alpha-2, alpha-3 or numeric code, in any case. */
  findCountry(code: string): Country | undefined;
  /** Every country, by alpha-2 code. */
  countries(): readonly Country[];
  /** The name of a country in a language (`tr`), or `undefined` for an unknown code or language. */
  countryName(code: string, language: string): string | undefined;
  /**
   * The currency of an alpha or numeric code, in any case. A withdrawn one is found too (`BGN`, with
   * its `withdrawnOn`), so old records stay readable; a numeric code two currencies had (`532`) is
   * the one in use.
   */
  findCurrency(code: string): Currency | undefined;
  /** Every currency in use, the values of `CurrencyCode`. */
  currencies(): readonly Currency[];
  /** The time zone of an IANA name, aliases included. */
  findTimeZone(name: string): TimeZone | undefined;
  /** Every time zone, aliases included. */
  timeZones(): readonly TimeZone[];
}

/**
 * Where the rates of `money-wide` fields come from: the service gives it, the package holds no
 * rates and calls no network. Which day's rates they are is the service's business (today's, the
 * record's own date, ...).
 * @see ISO 4217
 */
export interface WideRateSource {
  /**
   * What one unit of `from` is worth in each currency of `to`: `{ USD: '0.0291', EUR: 0.0268 }`
   * for `from` `TRY`. A rate is a decimal text (taken exactly, the form to prefer) or a number
   * (taken by its shortest decimal form). A currency that is left out, or the whole answer left
   * out, fails the fill with `WideRateMissingError`.
   */
  rates(
    from: CurrencyCode,
    to: readonly CurrencyCode[],
  ):
    | Readonly<Partial<Record<CurrencyCode, number | string>>>
    | undefined
    | Promise<Readonly<Partial<Record<CurrencyCode, number | string>>> | undefined>;
}

/** How a unit of a unit lookup converts: `base = amount * factor + offset`. */
export interface WideUnitFactor {
  /** What one of the unit is in the base unit of its kind (`1000` for `km` when the base is `m`); above zero. */
  readonly factor: number;
  /** What is added after the factor, for units that do not start at zero (`273.15` for `°C` to kelvin); `0` when left out. */
  readonly offset?: number;
  /** The kind of the unit (`length`); units of different kinds never convert into each other. Left out: not checked. */
  readonly kind?: string;
}

/**
 * The unit lookup of a `unit-wide` field, as the helper reads it: the service gives it (the items
 * of the lookup the field's `lookup` option names, with their factors).
 */
export interface WideUnitLookup {
  /** How a unit converts, or `undefined` for an id that is not of the lookup. */
  find(unit: UnitId): WideUnitFactor | undefined | Promise<WideUnitFactor | undefined>;
}

/** What `wideFiller.fillMoney` takes besides the value. */
export interface MoneyWideFill {
  /** The rates of the service. */
  readonly rates: WideRateSource;
  /** The currencies to fill, the `selected` option of the field; the entered one is always filled. */
  readonly selected?: readonly CurrencyCode[];
  /**
   * Digits after the decimal point of every converted amount, `0` to `12`, the `precision` option
   * of the field. Left out: the minor unit of each currency (`2` for `USD`, `0` for `JPY`, `3` for
   * `KWD`).
   */
  readonly precision?: number;
}

/** What `wideFiller.fillUnit` takes besides the value. */
export interface UnitWideFill {
  /** The unit lookup of the field. */
  readonly lookup: WideUnitLookup;
  /** The units to fill, the `selected` option of the field; the entered one is always filled. */
  readonly selected?: readonly UnitId[];
  /**
   * Digits after the decimal point of every converted amount, `0` to `12`, the `precision` option
   * of the field. Left out: 12 significant digits.
   */
  readonly precision?: number;
}

/** What `wideFiller.fillDate` takes besides the value. */
export interface DateWideFill {
  /** The IANA zones to fill, the `selected` option of the field; the entered one is always filled. */
  readonly selected?: readonly TimeZoneName[];
}

/** The fiscal year of a country: twelve periods of a month, three in each quarter. */
export interface WideFiscalYear {
  /** The month the year starts in, `1` to `12`: `4` for a year from 1 April. */
  readonly startMonth: number;
  /** The day of that month, `1` to `28` (`6` for a year from 6 April); `1` when left out. */
  readonly startDay?: number;
  /**
   * Names the year after the calendar year it starts in. Left out: after the one it ends in, so
   * April 2026 to March 2027 is `2027`.
   */
  readonly isNamedAfterStart?: boolean;
}

/**
 * Where the fiscal years of `fiscal-wide` fields come from: the service gives it, the package
 * holds none. A country has more than one (its budget year, its tax year) and a company may keep
 * its own, so which one counts is the service's business.
 * @see ISO 3166-1
 */
export interface WideFiscalCalendar {
  /** The fiscal year of a country, or `undefined` for a country the service has none for. */
  find(country: CountryCode): WideFiscalYear | undefined | Promise<WideFiscalYear | undefined>;
}

/** What `wideFiller.fillFiscal` takes besides the value. */
export interface FiscalWideFill {
  /** The fiscal years of the service. */
  readonly calendar: WideFiscalCalendar;
  /** The countries to fill, the `selected` option of the field; the entered one is always filled. */
  readonly selected?: readonly CountryCode[];
}

/**
 * Fills the `values` of the `-wide` widgets (`MoneyWide`, `UnitWide`, `DateWide`, `FiscalWide` of
 * `@leyyo/caller-types`) on save. Every method takes the value as the client sent it, reads only
 * what the user entered and never the `values` (or any other key) it came with: they are derived,
 * never trusted. It answers a new, frozen value whose `values` hold the shown items in the order
 * of `selected`, then the entered one when `selected` lacks it.
 */
export interface WideFiller {
  /**
   * The amount in every shown currency. The entered amount is kept as it is
   * (`values[currency] === amount`). A converted amount is the exact decimal product of the amount
   * and the rate, rounded once, half away from zero (`0.125` → `0.13`, `-0.125` → `-0.13`), to the
   * minor unit of its currency or to `precision`; no binary floating point takes part. The rates
   * are asked once, only for the currencies other than the entered one.
   * @throws {InvalidWideValueError} for a value that is not an object, an amount that is not a
   * finite number, a currency that is not an upper-case ISO 4217 code, or a converted amount too
   * large to keep exactly (above `Number.MAX_SAFE_INTEGER` in its smallest digit).
   * @throws {WideRateMissingError} when the source gives no positive rate for a shown currency.
   * @throws {DeveloperError} `leyyo.caller.wide.unknown-selected`, `leyyo.caller.wide.invalid-precision`.
   * @see ISO 4217
   */
  fillMoney(value: unknown, fill: MoneyWideFill): Promise<MoneyWide>;
  /**
   * The amount in every shown unit: `(amount * factor + offset - targetOffset) / targetFactor`,
   * in floating point like every physical quantity, then rounded to 12 significant digits (so no
   * noise like `0.30000000000000004` is stored) or, with `precision`, to that many decimals, half
   * away from zero. The entered amount is kept as it is.
   * @throws {InvalidWideValueError} for a value that is not an object, an amount that is not a
   * finite number, or a unit that is not of the lookup or is of another kind than a shown one.
   * @throws {DeveloperError} `leyyo.caller.wide.unknown-selected`,
   * `leyyo.caller.wide.invalid-precision`, `leyyo.caller.wide.invalid-unit-factor`.
   */
  fillUnit(value: unknown, fill: UnitWideFill): Promise<UnitWide>;
  /**
   * The moment in every shown zone, as ISO 8601 local time with the offset the zone has at that
   * moment (daylight saving time included), from the time zone data of the engine (`Intl`):
   * `2026-12-11T01:30:00+03:00`. Nothing is rounded: seconds are always written, a fraction only
   * when there is one (milliseconds), and UTC is `+00:00`. `date` is answered as the same instant
   * in UTC (`Z`), also when it came with an offset. A zone name is kept as it was given (an alias
   * stays an alias).
   * @throws {InvalidWideValueError} for a value that is not an object, a date that is not an
   * ISO 8601 instant with `Z` or an offset (a day or an hour that does not exist included), or a
   * zone that is not an IANA name the engine knows (an offset such as `+03:00` is not a zone).
   * @throws {DeveloperError} `leyyo.caller.wide.unknown-selected`.
   * @see ISO 8601
   * @see IANA Time Zone Database
   */
  fillDate(value: unknown, fill?: DateWideFill): DateWide;
  /**
   * The fiscal year, quarter and period of the day in every shown country, by the fiscal years of
   * the service. The day is a calendar day without a zone and is kept as it is.
   * @throws {InvalidWideValueError} for a value that is not an object, a date that is not an
   * existing `YYYY-MM-DD` day, or a country that is not an upper-case ISO 3166-1 alpha-2 code or
   * has no fiscal year in the calendar.
   * @throws {DeveloperError} `leyyo.caller.wide.unknown-selected`,
   * `leyyo.caller.wide.invalid-fiscal-year`.
   * @see ISO 8601
   * @see ISO 3166-1
   */
  fillFiscal(value: unknown, fill: FiscalWideFill): Promise<FiscalWide>;
}
