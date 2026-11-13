import { defineAslRules, type AslRuleSet } from '@leyyo/core';
import type { OriginKind } from './origin-kind.ts';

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
  /** Rendering engine, `Blink` (`@leyyo/caller-agent`). */
  engine: string;
  /** CPU architecture, `amd64` (`@leyyo/caller-agent`). */
  cpu: string;
  /** The client's IP address; personal data (`@leyyo/caller-ip`). */
  ip: string;
  /** ISO 3166-1 alpha-2 country of the IP, `TR` (`@leyyo/caller-ip`). */
  country: string;
  /** IANA time zone of the IP, `Europe/Istanbul` (`@leyyo/caller-ip`). */
  timeZone: string;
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
  /** The user, the `sub` claim of the verified token; personal data (`@leyyo/security-jwt`). */
  userId: string;
  /** The client the token was issued to, `azp` or `client_id` (`@leyyo/security-jwt`). */
  clientId: string;
  /** The session of the token, `sid` (`@leyyo/security-jwt`). */
  sessionId: string;
  /**
   * Who acts for the user, the `sub` of the token's `act` claim (RFC 8693, delegation or
   * impersonation), e.g. a support person; personal data (`@leyyo/security-jwt`).
   */
  actorId: string;
}

/**
 * The caller of the running call, read anywhere below the handler: `caller.language`,
 * `caller.deviceType`. The middleware packages write it; services never read the headers.
 */
export const caller: AslRuleSet<CallerFields> = defineAslRules<CallerFields>(
  'leyyo.caller.Caller',
  {
    language: 'text',
    locale: 'text',
    browser: 'text',
    browserVersion: 'text',
    os: 'text',
    osVersion: 'text',
    deviceType: 'text',
    deviceVendor: 'text',
    deviceModel: 'text',
    engine: 'text',
    cpu: 'text',
    ip: { type: 'text', pii: true },
    country: 'text',
    timeZone: 'text',
    isKnownIp: 'boolean',
    isVpn: 'boolean',
    appName: 'text',
    appVersion: 'text',
    isKnownApp: 'boolean',
    isOutdatedApp: 'boolean',
    originHost: 'text',
    originKind: 'text',
    userId: { type: 'text', pii: true },
    clientId: 'text',
    sessionId: 'text',
    actorId: { type: 'text', pii: true },
  },
);
