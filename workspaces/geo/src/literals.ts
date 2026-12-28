// The literals of the package and of @leyyo/caller-types get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import {
  CountryCodeItems,
  CurrencyCodeItems,
  ExchangeCurrencyItems,
  LocaleCodeItems,
} from '@leyyo/caller-types';
import { CountryCodeFormItems } from './country-code-form.ts';
import { CurrencyCodeFormItems } from './currency-code-form.ts';
import { FQN } from './leyyo/namespace.ts';

defineLiteral(CountryCodeItems, FQN.of('CountryCode'));
defineLiteral(CurrencyCodeItems, FQN.of('CurrencyCode'));
defineLiteral(ExchangeCurrencyItems, FQN.of('ExchangeCurrency'));
defineLiteral(LocaleCodeItems, FQN.of('LocaleCode'));
defineLiteral(CountryCodeFormItems, FQN.of('CountryCodeForm'));
defineLiteral(CurrencyCodeFormItems, FQN.of('CurrencyCodeForm'));

/**
 * The IANA time zones of the running engine (`Intl.supportedValuesOf('timeZone')`), as the lookup
 * `leyyo.caller.TimeZone`: the database changes several times a year, so the engine's list is the
 * one to offer and to check against. Not a literal of its own file: the ids are a standard
 * (`Europe/Istanbul`) and no type is derived from them (`TimeZone` of `@leyyo/caller-types` is a
 * string).
 * @see IANA Time Zone Database
 */
export const TimeZoneItems: readonly string[] = Object.freeze(Intl.supportedValuesOf('timeZone'));
defineLiteral(TimeZoneItems, FQN.of('TimeZone'));
