// leyyo-define:literal
const ITEMS = ['alpha-3', 'numeric'] as const;
/**
 * The forms of a currency code: `alpha-3` (`TRY`) and `numeric` (`949`, a text, as codes start with
 * zeros: `008`).
 * @see ISO 4217
 */
export type CurrencyCodeForm = (typeof ITEMS)[number];
/** Every `CurrencyCodeForm`. */
export const CurrencyCodeFormItems: readonly [CurrencyCodeForm, ...CurrencyCodeForm[]] = ITEMS;
