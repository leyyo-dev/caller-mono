import type { CurrencyCode } from './currency-code.ts';

// leyyo-define:literal
const ITEMS = ['TRY', 'USD', 'EUR', 'INR'] as const satisfies readonly CurrencyCode[];
/**
 * The currencies every multi-currency amount is stored in (`MoneyDimension`, `@Exchange` of
 * `@leyyo/entity`): a part of `CurrencyCode`, upper case like it. The list may grow but never
 * shrinks: stored amounts keep the currencies they were written in.
 * @see ISO 4217
 */
export type ExchangeCurrency = (typeof ITEMS)[number];
/** Every `ExchangeCurrency`, e.g. to validate a value or to ask rates for. */
export const ExchangeCurrencyItems: readonly [ExchangeCurrency, ...ExchangeCurrency[]] = ITEMS;
