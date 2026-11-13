import { Config, Field } from '@leyyo/core';

/**
 * The IP address of the caller: `CALLER_IP=off` turns it off. Addresses and ranges are
 * separated by `;` (`10.0.0.0/8;loopback`); `loopback`, `linklocal` and `uniquelocal` stand for
 * their ranges.
 */
@Config('leyyo.caller.CallerIpConfig', { prefix: 'CALLER_IP', switchable: true })
export class CallerIpConfig {
  /**
   * Proxies whose forwarded headers are believed (the load balancer, the gateway). Empty: the
   * address of the connection is the caller's, and forwarded headers are ignored.
   */
  @Field('List<text>') trustedProxies: string[] = [];
  /**
   * The headers the trusted proxies write the client address into: `X-Forwarded-For`,
   * `Forwarded` (RFC 7239), or both when every proxy writes both. A header not listed is never
   * read, so a client cannot slip in the one the proxies leave alone. When both are read and both
   * are sent, they must name the same address, or the connection's address is taken.
   */
  @Field('List<text>') forwardedHeaders: string[] = ['X-Forwarded-For'];
  /**
   * A header that holds the client address, believed only from a trusted proxy
   * (`CF-Connecting-IP`); empty: none.
   */
  @Field('string') clientHeader = '';
  /** Addresses of our own (offices, partners): `caller.isKnownIp`. */
  @Field('List<text>') known: string[] = [];
  /** Addresses of VPNs: `caller.isVpn`. */
  @Field('List<text>') vpn: string[] = [];
  /**
   * Looks up the country and time zone of the address with geoip-lite. Its data is loaded on
   * the first lookup and takes about 100 MB of memory.
   */
  @Field('boolean') geo = true;
}
