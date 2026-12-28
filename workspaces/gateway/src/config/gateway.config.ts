import { Config, DeveloperError, Field } from '@leyyo/core';
import proxyAddr from 'proxy-addr';
import { ipAddress } from '@leyyo/caller';
import { FQN } from '../leyyo/namespace.ts';

/**
 * A header name: the `token` of RFC 9110.
 * @see RFC 9110
 */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * The caller fields from the gateway: `CALLER_GATEWAY=off` turns `@CallerFromGateway` off (the
 * caller middleware then read their own headers again), `CALLER_GATEWAY_HEADER` names the header
 * the gateway writes and the app reads, `CALLER_GATEWAY_TRUSTED_PROXIES` the addresses it is
 * believed from. A header name that is not a token, or a malformed address list, fails the config
 * load (`ConfigLoadError`) and `callerGateway.settings.configure(...)` (`DeveloperError`).
 * @see RFC 9110
 */
@Config(FQN, {
  prefix: 'CALLER_GATEWAY',
  switchable: true,
  validate: (values) => {
    const header = values['header'] as string;
    if (!HEADER_NAME.test(header)) {
      throw new DeveloperError(
        'leyyo.caller.gateway.invalid-header',
        'CALLER_GATEWAY_HEADER is not a header name',
        {
          header,
          hint: "The gateway writes the caller fields into this header and the app reads them from it; a header name is a token of RFC 9110 (letters, digits and !#$%&'*+-.^_`|~).",
          fix: 'Set CALLER_GATEWAY_HEADER to a header name, e.g. Caller, or leave it out.',
        },
      );
    }
    const trusted = values['trustedProxies'] as readonly string[];
    try {
      proxyAddr.compile(trusted.map((entry) => ipAddress.normalizeEntry(entry)));
    } catch (e) {
      throw DeveloperError.from(e, 'CALLER_GATEWAY_TRUSTED_PROXIES is invalid', {
        $code: 'leyyo.caller.gateway.invalid-address',
        list: trusted.join(';'),
        hint: 'CALLER_GATEWAY_TRUSTED_PROXIES lists the IP addresses or CIDR ranges of the gateways whose caller header is believed; proxy-addr refused an item (the cause says which).',
        fix: 'Write each item as an address or a range, separated by ;, e.g. CALLER_GATEWAY_TRUSTED_PROXIES=10.0.12.0/24, or one of the names loopback, linklocal, uniquelocal.',
      });
    }
    return true;
  },
})
export class CallerGatewayConfig {
  /** The header the gateway writes and the app reads. */
  @Field('leyyo.core.PlainText')
  header = 'Caller';
  /**
   * The gateways whose header is believed: addresses and ranges separated by `;`
   * (`10.0.12.0/24;loopback`, as `CALLER_IP_TRUSTED_PROXIES`), matched against the address of the
   * connection. A call from any other peer is treated as if the app had no gateway: its header is
   * ignored and the caller middleware read their own headers. Empty (the default): the header is
   * never believed.
   */
  @Field('List<leyyo.core.PlainText>')
  trustedProxies: string[] = [];
}
