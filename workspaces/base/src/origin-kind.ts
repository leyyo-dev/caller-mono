// leyyo-define:literal
const ITEMS = ['known', 'forbidden', 'dev', 'other'] as const;
/**
 * What the host a call comes from is: `known` (one of ours), `forbidden`, `dev` (a developer
 * machine) or `other`.
 */
export type OriginKind = (typeof ITEMS)[number];
/** Every `OriginKind`, e.g. to validate a value. */
export const OriginKindItems: readonly [OriginKind, ...OriginKind[]] = ITEMS;
