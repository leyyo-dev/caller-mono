import type { CallerFields } from '@leyyo/caller';

/**
 * The caller fields the gateway's header carries: every field of `caller` but the address
 * (`ip`), the token's (`userId`, `clientId`, `sessionId`, `actorId`, `tenantId`) and `isTimeZoneStated` (the
 * gateway's `timeZone` is already the stated one when the caller sent it). The header goes one hop,
 * so it carries the device details, `deviceId` and `originHost` too, which `caller` keeps out of `baggage`.
 */
export type CallerGatewayFields = Omit<
  CallerFields,
  'ip' | 'userId' | 'clientId' | 'sessionId' | 'actorId' | 'tenantId' | 'isTimeZoneStated'
>;

/** A carried field's name. */
export type CallerGatewayField = keyof CallerGatewayFields;

/**
 * How the default format writes a field: `token` as a bare token when the value is one (else as a
 * string), `string` always as a string, `boolean` as `?0` / `?1`.
 */
type FieldKind = 'token' | 'string' | 'boolean';

/** Every carried field with its kind, in the order the header lists them. */
const KINDS: Readonly<Required<Record<CallerGatewayField, FieldKind>>> = {
  language: 'token',
  locale: 'token',
  country: 'token',
  timeZone: 'string',
  isKnownIp: 'boolean',
  isVpn: 'boolean',
  deviceType: 'token',
  deviceVendor: 'token',
  deviceModel: 'token',
  deviceId: 'string',
  browser: 'token',
  browserVersion: 'string',
  os: 'token',
  osVersion: 'string',
  engine: 'token',
  cpu: 'token',
  appName: 'token',
  appVersion: 'string',
  isKnownApp: 'boolean',
  isOutdatedApp: 'boolean',
  originHost: 'string',
  originKind: 'token',
};

/** A carried field: its name in `caller`, its kebab-case key in the header and its kind. */
export interface CarriedField {
  readonly name: CallerGatewayField;
  readonly key: string;
  readonly kind: FieldKind;
}

/** The carried fields, in the order the header lists them. */
export const CARRIED_FIELDS: readonly CarriedField[] = (
  Object.entries(KINDS) as [CallerGatewayField, FieldKind][]
).map(([name, kind]) => ({
  name,
  key: name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
  kind,
}));
