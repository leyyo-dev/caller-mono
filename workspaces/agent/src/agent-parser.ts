import { CallerSettings, LruCache } from '@leyyo/caller';
import { UAParser } from 'ua-parser-js';
import { CallerAgentConfig } from './config/agent.config.ts';

/** What a user agent says about the caller; a part it does not say is `undefined`. */
export interface AgentInfo {
  readonly browser: string | undefined;
  readonly browserVersion: string | undefined;
  readonly os: string | undefined;
  readonly osVersion: string | undefined;
  /** `mobile`, `tablet`, `smarttv`, ...; `undefined` for a desktop. */
  readonly deviceType: string | undefined;
  readonly deviceVendor: string | undefined;
  readonly deviceModel: string | undefined;
  readonly engine: string | undefined;
  readonly cpu: string | undefined;
}

/**
 * The low-entropy User-Agent Client Hints of a request, as the browser sent them (Chromium-based
 * browsers send these three on every HTTPS request, without `Accept-CH`).
 * @see W3C User-Agent Client Hints
 */
export interface ClientHints {
  /** `Sec-CH-UA`: `"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"`. */
  readonly brands?: string;
  /** `Sec-CH-UA-Platform`: `"macOS"`. */
  readonly platform?: string;
  /** `Sec-CH-UA-Mobile`: `?1` for a mobile device, `?0` for another. */
  readonly mobile?: string;
}

/** Parses `User-Agent` with ua-parser-js; results are kept for the next calls. */
export interface AgentParser {
  /** Settings in code, over `CALLER_AGENT_*`. */
  readonly settings: CallerSettings<CallerAgentConfig>;
  /**
   * What a `User-Agent` value says, corrected by the Client Hints of the call when given, as
   * they name what a reduced `User-Agent` (Chrome since 2023) hides or freezes:
   * - `Sec-CH-UA`: the browser is its significant brand (`Google Chrome` -> `Chrome`,
   *   `Microsoft Edge` -> `Edge`, others as sent; `Chromium` only when no other brand is there,
   *   the GREASE brand `Not?A_Brand` never). Its version is the brand's major version, unless the
   *   agent's version has the same major: then the agent's, which is longer.
   * - `Sec-CH-UA-Platform`: the OS (`macOS` as `Mac OS`, the agent's name; `Unknown` ignored);
   *   another OS than the agent's drops the agent's OS version.
   * - `Sec-CH-UA-Mobile: ?1`: the device type `mobile` when the agent says none or `tablet` (a
   *   reduced Android agent, `Linux; Android 10; K`, without `Mobile` reads as a tablet).
   *
   * A hint that is not well-formed is ignored. Results are kept by agent and hints.
   * @see W3C User-Agent Client Hints 3
   * @see RFC 9651 3.1
   * @see RFC 9651 3.3.6
   */
  parse(userAgent: string | undefined, hints?: ClientHints): AgentInfo;
}

/** The brand names of `Sec-CH-UA` that ua-parser-js writes another way. */
const BRAND_NAMES: Readonly<Record<string, string>> = {
  'Google Chrome': 'Chrome',
  'Microsoft Edge': 'Edge',
};

/** The platform names of `Sec-CH-UA-Platform` that ua-parser-js writes another way. */
const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  macOS: 'Mac OS',
};

/** One brand of `Sec-CH-UA`: a String item with its `v` parameter, `"Chromium";v="130"`. */
const BRAND = /^"((?:[^"\\]|\\.){1,100})"\s*;\s*v\s*=\s*"((?:[^"\\]|\\.){0,40})"$/;

/** The GREASE brands a browser adds so servers never rely on a fixed list (`Not?A_Brand`). */
const GREASE = /not.?a.?brand/i;

/** A whole Structured Field String, `"macOS"`, of printable ASCII. */
const SF_STRING = /^"((?:[^"\\]|\\.){0,100})"$/;

/** The longest `Sec-CH-UA` read; a longer one is not a browser's. */
const MAX_BRANDS_LENGTH = 512;

class AgentParserImpl implements AgentParser {
  readonly settings = new CallerSettings(CallerAgentConfig);
  private readonly _cache = new LruCache<string, AgentInfo>();

  parse(userAgent: string | undefined, hints: ClientHints = {}): AgentInfo {
    const key = JSON.stringify([
      userAgent ?? '',
      hints.brands ?? '',
      hints.platform ?? '',
      hints.mobile ?? '',
    ]);
    return this._cache.get(key, () => this._withHints(this._parseAgent(userAgent ?? ''), hints));
  }

  private _parseAgent(value: string): AgentInfo {
    const result = new UAParser(value).getResult();
    return {
      browser: result.browser.name,
      browserVersion: result.browser.version,
      os: result.os.name,
      osVersion: result.os.version,
      deviceType: result.device.type,
      deviceVendor: result.device.vendor,
      deviceModel: result.device.model,
      engine: result.engine.name,
      cpu: result.cpu.architecture,
    };
  }

  /** `info` corrected by the hints that are given and well-formed (`parse`). */
  private _withHints(info: AgentInfo, hints: ClientHints): AgentInfo {
    let next: AgentInfo = info;
    const brand = this._brandOf(hints.brands);
    if (brand !== undefined) {
      const isSameMajor =
        next.browser === brand.name && next.browserVersion?.split('.')[0] === brand.version;
      next = {
        ...next,
        browser: brand.name,
        browserVersion: isSameMajor ? next.browserVersion : brand.version || undefined,
      };
    }
    const platform = this._stringOf(hints.platform);
    if (platform !== undefined && platform !== '' && platform !== 'Unknown') {
      const os = PLATFORM_NAMES[platform] ?? platform;
      next = { ...next, os, osVersion: os === next.os ? next.osVersion : undefined };
    }
    // A reduced Android agent without `Mobile` reads as a tablet; the hint says what it is.
    if (
      hints.mobile?.trim() === '?1' &&
      (next.deviceType === undefined || next.deviceType === 'tablet')
    ) {
      next = { ...next, deviceType: 'mobile' };
    }
    return next;
  }

  /** The significant brand of `Sec-CH-UA` and its major version; `undefined` for none. */
  private _brandOf(value: string | undefined): { name: string; version: string } | undefined {
    if (value === undefined || value.length > MAX_BRANDS_LENGTH) {
      return undefined;
    }
    const brands: { name: string; version: string }[] = [];
    for (const item of value.split(',')) {
      const match = BRAND.exec(item.trim());
      if (match === null) {
        return undefined;
      }
      const name = this._unescape(match[1] ?? '');
      if (!GREASE.test(name)) {
        brands.push({ name: BRAND_NAMES[name] ?? name, version: this._unescape(match[2] ?? '') });
      }
    }
    return brands.find((b) => b.name !== 'Chromium') ?? brands[0];
  }

  /** The text of a Structured Field String; `undefined` when `value` is not one. */
  private _stringOf(value: string | undefined): string | undefined {
    const match = value === undefined ? null : SF_STRING.exec(value.trim());
    return match === null ? undefined : this._unescape(match[1] ?? '');
  }

  /** A Structured Field String's text without its escapes (`\\"` -> `"`). */
  private _unescape(text: string): string {
    return text.replace(/\\(.)/g, '$1');
  }
}

/** The user agent of the caller, also outside a call: `agentParser.parse(value).os`. */
export const agentParser: AgentParser = new AgentParserImpl();
