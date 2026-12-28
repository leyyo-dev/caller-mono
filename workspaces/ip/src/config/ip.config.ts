import { Config, DeveloperError, Field } from '@leyyo/core';
import proxyAddr from 'proxy-addr';
import { ipAddress } from '@leyyo/caller';
import { FQN } from '../leyyo/namespace.ts';

/** The forwarded headers the resolver can read, in lower case. */
const READABLE_HEADERS: readonly string[] = ['x-forwarded-for', 'forwarded'];

/** The address lists of the section, checked at the load and in `configure`. */
const LISTS = ['trustedProxies', 'known', 'vpn'] as const;

/**
 * The IP address of the caller: `CALLER_IP=off` turns it off. Addresses and ranges are
 * separated by `;` (`10.0.0.0/8;loopback`); `loopback`, `linklocal` and `uniquelocal` stand for
 * their ranges. A malformed list or an unknown forwarded header fails the config load
 * (`ConfigLoadError`) and `ipResolver.settings.configure(...)` (`DeveloperError`).
 * @see RFC 7239
 */
@Config(FQN, {
  prefix: 'CALLER_IP',
  switchable: true,
  // A malformed list fails the load (or configure), never a call: the enricher would only log it
  // and the call would go on without an address.
  validate: (values) => {
    for (const name of LISTS) {
      const list = values[name] as readonly string[];
      try {
        proxyAddr.compile(list.map((entry) => ipAddress.normalizeEntry(entry)));
      } catch (e) {
        throw DeveloperError.from(e, 'An address list of CALLER_IP is invalid', {
          $code: 'leyyo.caller.ip.invalid-address',
          list: list.join(';'),
          hint: 'CALLER_IP_TRUSTED_PROXIES, CALLER_IP_KNOWN and CALLER_IP_VPN are lists of IP addresses or CIDR ranges; proxy-addr refused an item (the cause says which).',
          fix: 'Write each item as an address or a range, separated by ;, e.g. CALLER_IP_TRUSTED_PROXIES=10.0.0.0/8;192.168.1.10, or one of the names loopback, linklocal, uniquelocal.',
        });
      }
    }
    for (const header of values['forwardedHeaders'] as readonly string[]) {
      if (!READABLE_HEADERS.includes(header.trim().toLowerCase())) {
        throw new DeveloperError(
          'leyyo.caller.ip.unknown-forwarded-header',
          'CALLER_IP_FORWARDED_HEADERS names a header that is not read',
          {
            header,
            hint: 'CALLER_IP_FORWARDED_HEADERS names the headers the trusted proxies write the client address into; only X-Forwarded-For and Forwarded (RFC 7239) are read.',
            fix: 'Set CALLER_IP_FORWARDED_HEADERS to X-Forwarded-For, Forwarded, or both separated by ; (only when every proxy writes both).',
          },
        );
      }
    }
    return true;
  },
})
export class CallerIpConfig {
  /**
   * Proxies whose forwarded headers are believed (the load balancer, the gateway). Empty: the
   * address of the connection is the caller's, and forwarded headers are ignored.
   */
  @Field('List<leyyo.core.PlainText>')
  trustedProxies: string[] = [];
  /**
   * The headers the trusted proxies write the client address into: `X-Forwarded-For`,
   * `Forwarded` (RFC 7239), or both when every proxy writes both. A header not listed is never
   * read, so a client cannot slip in the one the proxies leave alone. When both are read and both
   * are sent, they must name the same address, or the connection's address is taken.
   * @see RFC 7239
   */
  @Field('List<leyyo.core.PlainText>')
  forwardedHeaders: string[] = ['X-Forwarded-For'];
  /**
   * A header that holds the client address, believed only from a trusted proxy
   * (`CF-Connecting-IP`); empty: none.
   */
  @Field('string')
  clientHeader = '';
  /** Addresses of our own (offices, partners): `caller.isKnownIp`. */
  @Field('List<leyyo.core.PlainText>')
  known: string[] = [];
  /** Addresses of VPNs: `caller.isVpn`. */
  @Field('List<leyyo.core.PlainText>')
  vpn: string[] = [];
  /**
   * `CALLER_IP_GEO=true`: looks up the country and time zone of the address with geoip-lite
   * (`caller.country`, `caller.timeZone`). Its data is loaded on the first lookup and holds about
   * 104 MiB of buffers from then on, so it is off by default: an application that only needs the
   * address (a rate limit by address, the log) does not pay for it.
   */
  @Field('boolean')
  geo = false;
}
