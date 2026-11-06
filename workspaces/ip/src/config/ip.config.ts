import { Config, Field } from '@leyyo/core';

/**
 * The IP address of the caller: `CALLER_IP=off` turns it off. Addresses and ranges are
 * separated by `;` (`10.0.0.0/8;loopback`); `loopback`, `linklocal` and `uniquelocal` stand for
 * their ranges.
 */
@Config('leyyo.caller.CallerIpConfig', { prefix: 'CALLER_IP', switchable: true })
export class CallerIpConfig {
  /**
   * Proxies whose `X-Forwarded-For` is believed (the load balancer, the gateway). Empty: the
   * address of the connection is the caller's, and forwarded headers are ignored.
   */
  @Field('List<text>') trustedProxies: string[] = [];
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
