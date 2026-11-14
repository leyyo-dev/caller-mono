// samet-define:literal
const ITEMS = ['lax', 'strict', 'none'] as const;
/** The `SameSite` attribute of a cookie: `lax`, `strict` or `none` (`none` needs `Secure`). */
export type CookieSameSite = (typeof ITEMS)[number];
/** Every `CookieSameSite`, e.g. to validate a value. */
export const CookieSameSiteItems: readonly [CookieSameSite, ...CookieSameSite[]] = ITEMS;
