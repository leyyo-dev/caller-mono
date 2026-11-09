import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { DeveloperError } from '@leyyo/core';
import { CallerSettings, LruCache } from '@leyyo/caller';
import type * as geoipLite from 'geoip-lite';
import proxyAddr from 'proxy-addr';
import { CallerIpConfig } from './config/ip.config.ts';

/** Where an IP address is, by geoip-lite. */
export interface IpLocation {
  /** ISO 3166-1 alpha-2 code, `TR`. */
  readonly country: string | undefined;
  /** IANA time zone, `Europe/Istanbul`. */
  readonly timeZone: string | undefined;
}

/** What the address lists say about an IP address. */
export interface IpKind {
  readonly isKnown: boolean;
  readonly isVpn: boolean;
}

type Matcher = (address: string, index: number) => boolean;

/** Finds the real address of the caller and what is known about it. */
export interface IpResolver {
  /** Settings in code, over `CALLER_IP_*`. */
  readonly settings: CallerSettings<CallerIpConfig>;
  /**
   * The caller's address: the connection's own address (`peer`), or, when it is a trusted
   * proxy, the address it forwards (`clientHeader`, else the last untrusted hop of
   * `X-Forwarded-For`). IPv4 addresses mapped to IPv6 come back as IPv4.
   * @throws {DeveloperError} `leyyo.caller.ip.invalid-address` for a malformed trusted proxy.
   */
  resolve(peer: string, headers: Readonly<Record<string, string>>): string | undefined;
  /**
   * Whether the address is in the known and VPN lists.
   * @throws {DeveloperError} `leyyo.caller.ip.invalid-address` for a malformed list entry.
   */
  classify(ip: string): IpKind;
  /** The country and time zone of the address; `undefined` when geoip-lite does not know it. */
  locate(ip: string): Promise<IpLocation | undefined>;
}

class IpResolverImpl implements IpResolver {
  readonly settings = new CallerSettings(CallerIpConfig);
  private readonly _matchers = new Map<string, Matcher>();
  private readonly _locations = new LruCache<string, IpLocation | undefined>();
  private _geoip: Promise<typeof geoipLite> | undefined;

  resolve(peer: string, headers: Readonly<Record<string, string>>): string | undefined {
    const settings = this.settings.current;
    if (settings === undefined) {
      return undefined;
    }
    if (settings.trustedProxies.length === 0) {
      return this._plain(peer);
    }
    const trust = this._matcher(settings.trustedProxies);
    const header = settings.clientHeader.toLowerCase();
    const given = header === '' ? undefined : headers[header]?.trim();
    if (given !== undefined && isIP(given) !== 0 && trust(this._plain(peer) ?? peer, 0)) {
      return this._plain(given);
    }
    const request = {
      headers: { 'x-forwarded-for': headers['x-forwarded-for'] ?? '' },
      socket: { remoteAddress: peer },
    } as unknown as IncomingMessage;
    return this._plain(proxyAddr(request, trust));
  }

  classify(ip: string): IpKind {
    const settings = this.settings.current;
    return {
      isKnown: settings !== undefined && this._in(settings.known, ip),
      isVpn: settings !== undefined && this._in(settings.vpn, ip),
    };
  }

  async locate(ip: string): Promise<IpLocation | undefined> {
    this._geoip ??= import('geoip-lite');
    const geoip = await this._geoip;
    return this._locations.get(ip, (address) => {
      const found = geoip.lookup(address);
      if (found === null) {
        return undefined;
      }
      return {
        country: found.country === '' ? undefined : found.country,
        timeZone: found.timezone === '' ? undefined : found.timezone,
      };
    });
  }

  private _in(list: readonly string[], ip: string): boolean {
    return list.length > 0 && this._matcher(list)(ip, 0);
  }

  private _matcher(list: readonly string[]): Matcher {
    const key = list.join(';');
    let matcher = this._matchers.get(key);
    if (matcher === undefined) {
      try {
        matcher = proxyAddr.compile([...list]);
      } catch (e) {
        throw DeveloperError.from(e, 'An address list of CALLER_IP is invalid', {
          $code: 'leyyo.caller.ip.invalid-address',
          list: key,
          hint: 'CALLER_IP_TRUSTED_PROXIES, CALLER_IP_KNOWN and CALLER_IP_VPN are lists of IP addresses or CIDR ranges; proxy-addr refused an item (the cause says which).',
          fix: 'Write each item as an address or a range, separated by ;, e.g. CALLER_IP_TRUSTED_PROXIES=10.0.0.0/8;192.168.1.10, or one of the names loopback, linklocal, uniquelocal.',
        });
      }
      this._matchers.set(key, matcher);
    }
    return matcher;
  }

  private _plain(address: string | undefined): string | undefined {
    if (address === undefined || isIP(address) === 0) {
      return undefined;
    }
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    return mapped?.[1] ?? address;
  }
}

/** The address of the caller, also outside a call: `ipResolver.classify('10.0.0.7')`. */
export const ipResolver: IpResolver = new IpResolverImpl();
