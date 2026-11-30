// leyyo-define:literal
const ITEMS = ['try', 'usd', 'eur', 'inr'] as const;
/**
 * The currencies every multi-currency amount is stored in (`MultiCurrencyAmount`, `@Exchange` of
 * `@leyyo/entity`), as lower-case ISO 4217 codes. The list may grow but never shrinks: stored amounts keep the
 * currencies they were written in.
 * @see ISO 4217
 */
export type ExchangeCurrency = (typeof ITEMS)[number];
/** Every `ExchangeCurrency`, e.g. to validate a value or to ask rates for. */
export const ExchangeCurrencyItems: readonly [ExchangeCurrency, ...ExchangeCurrency[]] = ITEMS;
