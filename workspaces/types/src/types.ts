import type { CountryCode } from './country-code.ts';
import type { CurrencyCode } from './currency-code.ts';

/**
 * An IANA time zone id (`Europe/Istanbul`, `America/New_York`). A plain string, not a list: the
 * time zone database changes several times a year, and `Intl.supportedValuesOf('timeZone')` of
 * the running engine is the list to check against.
 * @see IANA Time Zone Database
 */
export type TimeZone = string;

/** The id of a unit: an item of the field's unit lookup (`km`, `kg`). */
export type UnitId = string;

/**
 * The value of a `money-wide` field: an amount in one currency as the user entered it, and the
 * amount in every shown currency, filled by the backend on save (`values`). `values` holds the
 * entered currency too (`values[currency] === amount`), so a report reads one field (`values.USD`)
 * whichever currency was entered. A client sends `MoneyWideInput`; whatever `values` it sent is
 * dropped and filled again.
 * @see ISO 4217
 */
export interface MoneyWide {
  /** The amount entered. */
  readonly amount: number;
  /** The currency of `amount`. */
  readonly currency: CurrencyCode;
  /** The amount in each currency, the entered one too (`{ EUR: 1250, USD: 1350.54 }`), filled by the backend. */
  readonly values: Readonly<Partial<Record<CurrencyCode, number>>>;
}

/** A `MoneyWide` as a client sends it: what the user entered, without `values`. */
export type MoneyWideInput = Omit<MoneyWide, 'values'>;

/**
 * The value of a `date-wide` field: a moment as the user entered it, in the time zone the user
 * entered it in, and the wall time of the same moment in every shown zone, filled by the backend
 * on save (`values`). `values` holds the entered zone too, so a report reads one field. Texts, not
 * `Date`s: a `Date` is an instant and keeps no offset, while each value is the local time of its
 * zone (`2026-12-11T01:30:00+03:00` in `Europe/Istanbul`, `2026-12-10T17:30:00-05:00` in
 * `America/New_York`).
 * @see ISO 8601
 */
export interface DateWide {
  /** The moment entered, an ISO 8601 instant in UTC (`2026-12-10T22:30:00Z`). */
  readonly date: string;
  /** The IANA zone the user entered it in. */
  readonly timeZone: TimeZone;
  /**
   * The same moment in each zone, the entered one too, as ISO 8601 local time with that zone's
   * offset, filled by the backend.
   */
  readonly values: Readonly<Record<TimeZone, string>>;
}

/** A `DateWide` as a client sends it: what the user entered, without `values`. */
export type DateWideInput = Omit<DateWide, 'values'>;

/**
 * The value of a `unit-wide` field: an amount in one unit as the user entered it, and the amount in
 * every shown unit, filled by the backend on save (`values`). `values` holds the entered unit too
 * (`values[unit] === amount`), so a report reads one field.
 */
export interface UnitWide {
  /** The amount entered. */
  readonly amount: number;
  /** The unit of `amount`, an item of the field's unit lookup. */
  readonly unit: UnitId;
  /** The amount in each unit, the entered one too (`{ km: 3, mi: 1.86 }`), filled by the backend. */
  readonly values: Readonly<Record<UnitId, number>>;
}

/** A `UnitWide` as a client sends it: what the user entered, without `values`. */
export type UnitWideInput = Omit<UnitWide, 'values'>;

/** Where a day falls in a country's fiscal year. */
export interface FiscalPeriod {
  /** The fiscal year, by the year it is named after in that country (`2026`). */
  readonly year: number;
  /** The quarter of the fiscal year, `1` to `4`. */
  readonly quarter: number;
  /** The period of the fiscal year, from `1` (a month in most countries). */
  readonly period: number;
}

/**
 * The value of a `fiscal-wide` field: a day as the user entered it, for a country, and where the
 * day falls in the fiscal year of every shown country, filled by the backend on save (`values`).
 * Like `DateWide`, per country's fiscal year instead of per time zone. `values` holds the entered
 * country too, so a report reads one field (`values.TR.quarter`). `wideFiller.fillFiscal` of
 * `@leyyo/caller-geo` fills it. A client sends
 * `FiscalWideInput`; whatever `values` it sent is dropped and filled again.
 * @see ISO 8601
 * @see ISO 3166-1
 */
export interface FiscalWide {
  /** The day entered, `YYYY-MM-DD`. */
  readonly date: string;
  /** The country the day was entered for. */
  readonly country: CountryCode;
  /** The fiscal period of the day in each country, the entered one too, filled by the backend. */
  readonly values: Readonly<Partial<Record<CountryCode, FiscalPeriod>>>;
}

/** A `FiscalWide` as a client sends it: what the user entered, without `values`. */
export type FiscalWideInput = Omit<FiscalWide, 'values'>;
