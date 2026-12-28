// leyyo-define:literal
const ITEMS = ['alpha-2', 'alpha-3', 'numeric'] as const;
/**
 * The forms of a country code: `alpha-2` (`TR`), `alpha-3` (`TUR`) and `numeric` (`792`, a text, as
 * codes start with zeros: `008`).
 * @see ISO 3166-1
 */
export type CountryCodeForm = (typeof ITEMS)[number];
/** Every `CountryCodeForm`. */
export const CountryCodeFormItems: readonly [CountryCodeForm, ...CountryCodeForm[]] = ITEMS;
