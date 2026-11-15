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
  /** The currency of an alpha or numeric code, in any case. */
  findCurrency(code: string): Currency | undefined;
  /** Every currency. */
  currencies(): readonly Currency[];
  /** The time zone of an IANA name, aliases included. */
  findTimeZone(name: string): TimeZone | undefined;
  /** Every time zone, aliases included. */
  timeZones(): readonly TimeZone[];
}
