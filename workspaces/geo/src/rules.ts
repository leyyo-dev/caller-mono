import { defineValidator, DeveloperError } from '@leyyo/core';
import { CountryCodeFormItems, type CountryCodeForm } from './country-code-form.ts';
import { CurrencyCodeFormItems, type CurrencyCodeForm } from './currency-code-form.ts';
import { geo } from './geo.ts';
import { FQN } from './leyyo/namespace.ts';
import type { CountryRuleOptions, CurrencyRuleOptions } from './types.ts';

/** The patterns and samples of the forms of a code, for the schema of a field. */
const FORMS: Readonly<Record<CountryCodeForm, { pattern: string }>> = {
  'alpha-2': { pattern: '^[A-Z]{2}$' },
  'alpha-3': { pattern: '^[A-Z]{3}$' },
  numeric: { pattern: '^[0-9]{3}$' },
};
const COUNTRY_SAMPLES: Readonly<Record<CountryCodeForm, readonly string[]>> = {
  'alpha-2': ['TR', 'DE', 'US'],
  'alpha-3': ['TUR', 'DEU', 'USA'],
  numeric: ['792', '276', '840'],
};
const CURRENCY_SAMPLES: Readonly<Record<CurrencyCodeForm, readonly string[]>> = {
  'alpha-3': ['TRY', 'EUR', 'USD'],
  numeric: ['949', '978', '840'],
};

/** Stops a wrong `code` where the rule is used, not on every value. */
function checkForm(rule: string, code: unknown, forms: readonly string[]): void {
  if (code !== undefined && !(forms as readonly unknown[]).includes(code)) {
    const expected = forms.map((f) => `'${f}'`).join(', ');
    throw new DeveloperError(
      'leyyo.caller.invalid-code-form',
      `Wrong code of @${rule}: it takes one of ${expected}`,
      {
        rule: FQN.of(rule),
        code,
        expected,
        hint: `@${rule} takes one form of the code for a field, so a value is stored in one way.`,
        fix: `Give @${rule} one of ${expected}, e.g. @${rule}({ code: 'numeric' }), or leave it out for ${forms[0] ?? ''}.`,
      },
    );
  }
}

/**
 * A country as an ISO 3166-1 code in upper case: `@IsCountry()` (`TR`), `@IsCountry({ code:
 * 'alpha-3' })` (`TUR`) or `@IsCountry({ code: 'numeric' })` (`792`, a text). A field takes one form.
 * @throws {DeveloperError} `leyyo.caller.invalid-code-form` for another `code`.
 * @see ISO 3166-1
 */
export const IsCountry = defineValidator<CountryRuleOptions | undefined>({
  fqn: FQN.of('IsCountry'),
  primitive: 'string',
  validate: (options) => {
    checkForm('IsCountry', options?.code, CountryCodeFormItems);
  },
  message: 'Must be an ISO 3166-1 {{code}} country code',
  properties: {
    'json-schema': (options) => FORMS[options?.code ?? 'alpha-2'],
    sample: (options) => ({ values: COUNTRY_SAMPLES[options?.code ?? 'alpha-2'] }),
  },
  check: (value, options) => {
    const code = options?.code ?? 'alpha-2';
    const country = typeof value === 'string' ? geo.findCountry(value) : undefined;
    const own = { 'alpha-2': country?.code, 'alpha-3': country?.alpha3, numeric: country?.numeric };
    // The code as the standard writes it: `geo` finds it in any case and with spaces around it.
    return country !== undefined && own[code] === value ? undefined : { code };
  },
});

/**
 * A currency in use as an ISO 4217 code in upper case: `@IsCurrency()` (`TRY`) or
 * `@IsCurrency({ code: 'numeric' })` (`949`, a text). A withdrawn code (`BGN`) fails; `geo` still
 * finds it.
 * @throws {DeveloperError} `leyyo.caller.invalid-code-form` for another `code`.
 * @see ISO 4217
 */
export const IsCurrency = defineValidator<CurrencyRuleOptions | undefined>({
  fqn: FQN.of('IsCurrency'),
  primitive: 'string',
  validate: (options) => {
    checkForm('IsCurrency', options?.code, CurrencyCodeFormItems);
  },
  message: 'Must be an ISO 4217 {{code}} currency code',
  properties: {
    'json-schema': (options) => FORMS[options?.code ?? 'alpha-3'],
    sample: (options) => ({ values: CURRENCY_SAMPLES[options?.code ?? 'alpha-3'] }),
  },
  check: (value, options) => {
    const code = options?.code ?? 'alpha-3';
    const currency = typeof value === 'string' ? geo.findCurrency(value) : undefined;
    const own = { 'alpha-3': currency?.code, numeric: currency?.numeric };
    return currency !== undefined && currency.withdrawnOn === undefined && own[code] === value
      ? undefined
      : { code };
  },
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
