import { Config, DeveloperError, Field } from '@leyyo/core';

/**
 * A header name: the `token` of RFC 9110.
 * @see RFC 9110
 */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

/**
 * The caller fields from the gateway: `CALLER_GATEWAY=off` turns `@CallerFromGateway` off (the
 * caller middleware then read their own headers again), `CALLER_GATEWAY_HEADER` names the header
 * the gateway writes and the app reads. A header name that is not a token fails the config load
 * (`ConfigLoadError`) and `callerGateway.settings.configure(...)` (`DeveloperError`).
 * @see RFC 9110
 */
@Config('leyyo.caller.CallerGatewayConfig', {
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
    return true;
  },
})
export class CallerGatewayConfig {
  /** The header the gateway writes and the app reads. */
  @Field('text') header = 'Caller';
}
