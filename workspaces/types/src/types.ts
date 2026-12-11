import type { CurrencyCode } from './currency-code.ts';

/**
 * An IANA time zone id (`Europe/Istanbul`, `America/New_York`). A plain string, not a list: the
 * time zone database changes several times a year, and `Intl.supportedValuesOf('timeZone')` of
 * the running engine is the list to check against.
 * @see RFC 6557
 */
export type TimeZone = string;

/** The id of a unit: an item of the field's unit lookup (`km`, `kg`). */
export type Unit = string;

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
 * on save (`values`). `values` holds the entered zone too, so a report reads one field. On the wire
 * a date is ISO 8601.
 * @see ISO 8601
 */
export interface DateWide {
  /** The moment entered. */
  readonly date: Date;
  /** The IANA zone the user entered it in. */
  readonly timeZone: TimeZone;
  /** The same moment in each zone, the entered one too, with that zone's offset, filled by the backend. */
  readonly values: Readonly<Record<TimeZone, Date>>;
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
  readonly unit: Unit;
  /** The amount in each unit, the entered one too (`{ km: 3, mi: 1.86 }`), filled by the backend. */
  readonly values: Readonly<Record<Unit, number>>;
}

/** A `UnitWide` as a client sends it: what the user entered, without `values`. */
export type UnitWideInput = Omit<UnitWide, 'values'>;
