import { defineValidator } from '@leyyo/core';
import { geo } from './geo.ts';
import { FQN } from './leyyo/namespace.ts';

/**
 * A country as an ISO 3166-1 alpha-2 code in upper case: `@IsCountry()` (`TR`).
 * @see ISO 3166-1
 */
export const IsCountry = defineValidator({
  fqn: FQN.of('IsCountry'),
  message: 'Must be an ISO 3166-1 alpha-2 country code',
  check: (value) =>
    typeof value === 'string' && /^[A-Z]{2}$/.test(value) && geo.findCountry(value) !== undefined
      ? undefined
      : {},
});

/**
 * A currency as an ISO 4217 alpha code in upper case: `@IsCurrency()` (`TRY`).
 * @see ISO 4217
 */
export const IsCurrency = defineValidator({
  fqn: FQN.of('IsCurrency'),
  message: 'Must be an ISO 4217 currency code',
  check: (value) =>
    typeof value === 'string' && /^[A-Z]{3}$/.test(value) && geo.findCurrency(value) !== undefined
      ? undefined
      : {},
});

/**
 * A time zone as an IANA name: `@IsTimeZone()` (`Europe/Istanbul`).
 * @see IANA Time Zone Database
 */
export const IsTimeZone = defineValidator({
  fqn: FQN.of('IsTimeZone'),
  message: 'Must be an IANA time zone',
  check: (value) =>
    typeof value === 'string' && geo.findTimeZone(value) !== undefined ? undefined : {},
});
