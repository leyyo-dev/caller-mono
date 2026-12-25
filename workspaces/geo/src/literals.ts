// The literals of the package and of @leyyo/caller-types get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import {
  CountryCodeItems,
  CurrencyCodeItems,
  ExchangeCurrencyItems,
  LocaleCodeItems,
} from '@leyyo/caller-types';

defineLiteral(CountryCodeItems, 'leyyo.caller.CountryCode');
defineLiteral(CurrencyCodeItems, 'leyyo.caller.CurrencyCode');
defineLiteral(ExchangeCurrencyItems, 'leyyo.caller.ExchangeCurrency');
defineLiteral(LocaleCodeItems, 'leyyo.caller.LocaleCode');

/**
 * The IANA time zones of the running engine (`Intl.supportedValuesOf('timeZone')`), as the lookup
 * `leyyo.caller.TimeZone`: the database changes several times a year, so the engine's list is the
 * one to offer and to check against. Not a literal of its own file: the ids are a standard
 * (`Europe/Istanbul`) and no type is derived from them (`TimeZone` of `@leyyo/caller-types` is a
 * string).
 * @see IANA Time Zone Database
 */
export const TimeZoneItems: readonly string[] = Object.freeze(Intl.supportedValuesOf('timeZone'));
defineLiteral(TimeZoneItems, 'leyyo.caller.TimeZone');
