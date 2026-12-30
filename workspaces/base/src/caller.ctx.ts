import {
  asl,
  aslInboundFilter,
  defineAslRules,
  languagePolicy,
  type AslRuleSet,
  type Token,
} from '@leyyo/core';
import type { OriginKind } from './origin-kind.ts';
import { FQN } from './leyyo/namespace.ts';

/**
 * What the caller middleware know about the caller of the running call. Each field is written by
 * one middleware package and stays `undefined` when that package is not used or the caller did
 * not send its header.
 */
export interface CallerFields {
  /** The language of the call, `pt` (`callLanguage.value`, `@leyyo/caller-language`). */
  language: string;
  /**
   * The locale of the call as the language policy accepted it, `pt-BR` with `@leyyo/i18n-locale`,
   * else the language (`callLanguage.locale`, `@leyyo/caller-language`).
   */
  locale: string;
  /** Browser name, `Chrome` (`@leyyo/caller-agent`). */
  browser: string;
  /** Browser version, `130.0.0.0` (`@leyyo/caller-agent`). */
  browserVersion: string;
  /** Operating system, `Mac OS` (`@leyyo/caller-agent`). */
  os: string;
  /** Operating system version (`@leyyo/caller-agent`). */
  osVersion: string;
  /** `mobile`, `tablet`, `smarttv`, ...; `undefined` for a desktop (`@leyyo/caller-agent`). */
  deviceType: string;
  /** Device vendor, `Apple` (`@leyyo/caller-agent`). */
  deviceVendor: string;
  /** Device model, `iPhone` (`@leyyo/caller-agent`). */
  deviceModel: string;
  /**
   * The id the caller's app made for its device and keeps there, a UUID in lower case, from its
   * `Device-Id` header; personal data (`@leyyo/caller-agent`). It tells a device seen before from a
   * new one and proves nothing: any client can send any id, so nothing is granted by it.
   * @see RFC 9562
   * @see GDPR
   */
  deviceId: string;
  /** Rendering engine, `Blink` (`@leyyo/caller-agent`). */
  engine: string;
  /** CPU architecture, `amd64` (`@leyyo/caller-agent`). */
  cpu: string;
  /**
   * The client's IP address; personal data (`@leyyo/caller-ip`).
   * @see GDPR
   */
  ip: string;
  /**
   * ISO 3166-1 alpha-2 country of the IP, `TR` (`@leyyo/caller-ip`).
   * @see ISO 3166-1
   */
  country: string;
  /**
   * IANA time zone of the caller, `Europe/Istanbul`: the one its `Timezone` header states
   * (`@leyyo/caller-language`), else the one of its IP (`@leyyo/caller-ip`).
   * @see IANA Time Zone Database
   */
  timeZone: string;
  /**
   * `timeZone` came from the caller's own `Timezone` header, not from its IP; the IP's never
   * replaces it (`@leyyo/caller-language`). Not propagated: a service that reads a propagated
   * `timeZone` treats it as a suggestion either way.
   */
  isTimeZoneStated: boolean;
  /** The IP is in the known address list (`@leyyo/caller-ip`). */
  isKnownIp: boolean;
  /** The IP is in the VPN address list (`@leyyo/caller-ip`). */
  isVpn: boolean;
  /** Name of the calling app (`@leyyo/caller-app`). */
  appName: string;
  /** Version of the calling app, semver (`@leyyo/caller-app`). */
  appVersion: string;
  /** The app is in the known app list (`@leyyo/caller-app`). */
  isKnownApp: boolean;
  /** The app is older than its minimum version (`@leyyo/caller-app`). */
  isOutdatedApp: boolean;
  /** Host name the call comes from, from `Origin` or `Referer` (`@leyyo/caller-origin`). */
  originHost: string;
  /** What that host is (`@leyyo/caller-origin`). */
  originKind: OriginKind;
  /**
   * The user, the `sub` claim of the verified token; personal data (`@leyyo/security-jwt`).
   * @see GDPR
   */
  userId: string;
  /**
   * The client the token was issued to, `azp` or `client_id` (`@leyyo/security-jwt`).
   * @see OpenID Connect Core
   * @see RFC 9068
   */
  clientId: string;
  /** The session of the token, `sid` (`@leyyo/security-jwt`). */
  sessionId: string;
  /**
   * Who acts for the user, the `sub` of the token's `act` claim (RFC 8693, delegation or
   * impersonation), e.g. a support person; personal data (`@leyyo/security-jwt`).
   * @see RFC 8693
   */
  actorId: string;
  /**
   * The organization (tenant) the call belongs to, of the verified identity: the claim named by
   * `SECURITY_JWT_TENANT_CLAIM` (`@leyyo/security-jwt`), or `tenantId` of what the verifier of an
   * API key or a password answers. Never a header of the caller. `@leyyo/caller-cache` and
   * `@leyyo/caller-idempotency` keep the answers and keys of two tenants apart by it.
   */
  tenantId: string;
}

/** The fields of `caller` a verified credential says, in `callerWriter.identify`. */
export type CallerIdentityField = 'userId' | 'clientId' | 'sessionId' | 'actorId' | 'tenantId';

/**
 * The caller of the running call, read anywhere below the handler: `caller.language`,
 * `caller.deviceType`. The middleware packages write it; services never read the headers.
 *
 * The fields a service further on needs are `propagate`d: they travel on to the services this
 * call calls in the W3C `baggage` header (`propagation` of `@leyyo/core`), where a service that
 * trusts baggage reads them as a suggestion its own middleware may replace; `language` and
 * `locale` go through the language policy first. Each has a `maxLength`, so the baggage of the
 * process fits `PROPAGATION_MAX_BYTES` (common-1790, the user, 2026-12-11). The device details
 * (`browserVersion`, `osVersion`, `deviceVendor`, `deviceModel`, `engine`, `cpu`) and
 * `originHost` stay in the service the call enters, like the personal data and the token's
 * fields (`ip`, `deviceId`, `userId`, `clientId`, `sessionId`, `actorId`, `tenantId`) and `isTimeZoneStated`. The
 * gateway's `Caller` header (`@leyyo/caller-gateway`) carries every field but `ip`, `isTimeZoneStated`
 * and the token's ones, over one hop.
 *
 * Middleware write a field through `callerWriter`, which leaves out a value longer than the
 * field's `maxLength` instead of failing the call.
 */
export const caller: AslRuleSet<CallerFields> = defineAslRules<CallerFields>(FQN.of('Caller'), {
  language: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 8 },
  locale: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 35 },
  browser: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 32 },
  browserVersion: 'leyyo.core.PlainText',
  os: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 24 },
  osVersion: 'leyyo.core.PlainText',
  deviceType: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 16 },
  deviceVendor: 'leyyo.core.PlainText',
  deviceModel: 'leyyo.core.PlainText',
  deviceId: { type: 'leyyo.core.PlainText', pii: true, maxLength: 36 },
  engine: 'leyyo.core.PlainText',
  cpu: 'leyyo.core.PlainText',
  ip: { type: 'leyyo.core.PlainText', pii: true },
  country: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 2 },
  timeZone: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 40 },
  isTimeZoneStated: 'boolean',
  isKnownIp: { type: 'boolean', propagate: true },
  isVpn: { type: 'boolean', propagate: true },
  appName: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 32 },
  appVersion: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 16 },
  isKnownApp: { type: 'boolean', propagate: true },
  isOutdatedApp: { type: 'boolean', propagate: true },
  originHost: 'leyyo.core.PlainText',
  originKind: { type: 'leyyo.core.PlainText', propagate: true, maxLength: 16 },
  userId: { type: 'leyyo.core.PlainText', pii: true },
  clientId: 'leyyo.core.PlainText',
  sessionId: 'leyyo.core.PlainText',
  actorId: { type: 'leyyo.core.PlainText', pii: true },
  tenantId: 'leyyo.core.PlainText',
});

/** The tag the language policy accepts for a value from baggage; `undefined` drops it. */
const acceptInbound = (value: unknown): string | undefined =>
  typeof value === 'string' ? languagePolicy.accept(value) : undefined;

// The language and locale a trusted caller propagated go through the language policy, like those
// of `callLanguage` and like a local set by `@CallerLanguage`: a tag it does not accept is dropped.
aslInboundFilter(caller.tokens.language, (value) => {
  const accepted = acceptInbound(value);
  return accepted === undefined ? undefined : languagePolicy.languageOf(accepted);
});
aslInboundFilter(caller.tokens.locale, acceptInbound);

/** Writes the fields of `caller` from what a caller sent. */
export interface CallerWriter {
  /**
   * Sets `field` in the running call, or leaves it out when `value` is a text longer than the
   * field's `maxLength`: a caller's header never fails the call with `leyyo.core.asl.over-limit`.
   * @param field - The field of `caller`.
   * @param value - The value the caller sent or a parser derived from it.
   * @returns Whether the field was set.
   */
  set<K extends keyof CallerFields>(field: K, value: CallerFields[K]): boolean;
  /**
   * Writes the identity of a verified credential: every field named is set, or cleared when it is
   * `undefined` or empty, so a credential that replaces another in the same context (a second
   * `auth` of a WebSocket connection) never keeps a user, an actor or a tenant of the one before.
   * Name every field the credential could say; a field left out stays as it is.
   * ```ts
   * callerWriter.identify({ userId, clientId, actorId: undefined, tenantId });
   * ```
   */
  identify(fields: Readonly<Partial<Record<CallerIdentityField, string | undefined>>>): void;
}

class CallerWriterImpl implements CallerWriter {
  /** The identity fields with their tokens. */
  private readonly _identity: ReadonlyMap<CallerIdentityField, Token<unknown>> = new Map<
    CallerIdentityField,
    Token<unknown>
  >([
    ['userId', caller.tokens.userId],
    ['clientId', caller.tokens.clientId],
    ['sessionId', caller.tokens.sessionId],
    ['actorId', caller.tokens.actorId],
    ['tenantId', caller.tokens.tenantId],
  ]);
  private readonly _limits: ReadonlyMap<string, number> = new Map(
    caller.fields.flatMap((i) =>
      i.rule.maxLength === undefined ? [] : [[i.name, i.rule.maxLength]],
    ),
  );

  set<K extends keyof CallerFields>(field: K, value: CallerFields[K]): boolean {
    const limit = this._limits.get(field);
    if (limit !== undefined && typeof value === 'string' && value.length > limit) {
      return false;
    }
    caller.set(field, value);
    return true;
  }

  identify(fields: Readonly<Partial<Record<CallerIdentityField, string | undefined>>>): void {
    for (const [name, token] of this._identity) {
      if (!Object.hasOwn(fields, name)) {
        continue;
      }
      const value = fields[name];
      if (value !== undefined && value !== '') {
        caller.set(name, value);
      } else if (asl.find(token) !== undefined) {
        // The rule set takes no `undefined`; the value of the credential before is cleared.
        asl.set(token, undefined);
      }
    }
  }
}

/** Writes the fields of `caller` from what a caller sent, leaving out a value past its limit. */
export const callerWriter: CallerWriter = new CallerWriterImpl();
