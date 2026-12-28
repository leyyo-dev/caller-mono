import { DeveloperError, logger } from '@leyyo/core';
import proxyAddr from 'proxy-addr';
import { caller, CallerSettings, ipAddress, OriginKindItems } from '@leyyo/caller';
import { CallerGatewayConfig } from './config/gateway.config.ts';
import { CARRIED_FIELDS, type CallerGatewayFields } from './carried-fields.ts';
import { structuredFieldFormat } from './structured-field-format.ts';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('CallerGateway'));

/**
 * How the gateway writes the caller fields into its header and the app reads them back; the
 * default is an RFC 8941 dictionary (`structuredFieldFormat`). A gateway that is not a leyyo app
 * may write another one: give the app its format with `callerGateway.useFormat(...)`.
 * @see RFC 8941
 */
export interface CallerGatewayFormat {
  /**
   * The fields in a header value. Fields it does not know are left out; `callerGateway.read`
   * checks the type of each value it returns, so it may return them as it found them.
   * @throws {DeveloperError} when `value` is not in the format (`leyyo.caller.gateway.malformed` of
   * the default); the app then takes no field from it.
   */
  parse(value: string): Partial<Record<keyof CallerGatewayFields, unknown>>;
  /** The header value of the fields; an `undefined` field is left out. */
  format(fields: Partial<CallerGatewayFields>): string;
}

/**
 * The caller fields between a gateway and the apps behind it: the gateway works them out once
 * from the caller's headers and sends them in one header (`Caller` by default); the app reads that
 * header instead of each header one by one (`@CallerFromGateway`). The same package on both sides
 * keeps the format the same. The header carries no signature: it is believed only from the
 * addresses of `CALLER_GATEWAY_TRUSTED_PROXIES` (`isTrusted`), never from any other peer.
 */
export interface CallerGateway {
  /** Settings in code, over `CALLER_GATEWAY_*`: `settings.configure({ header: 'X-Caller' })`. */
  readonly settings: CallerSettings<CallerGatewayConfig>;
  /** The format in use; `structuredFieldFormat` unless `useFormat` gave another. */
  readonly format: CallerGatewayFormat;
  /** Sets the format of the header, on the gateway and in the app alike; once, at startup. */
  useFormat(format: CallerGatewayFormat): void;
  /**
   * The carried fields in a header value, through the format, each checked: a text field takes a
   * non-empty string, a boolean field a boolean, `originKind` one of `OriginKindItems`. A value
   * that fails its check is left out and logged as a warning. A missing header gives `{}` and a
   * `debug` line (calls that skip the gateway, such as health probes, have none); one the format
   * cannot read gives `{}` and a warning. The call is never refused for it.
   */
  read(value: string | undefined): Partial<CallerGatewayFields>;
  /**
   * Whether the header of a call from `peer` (the address of the connection) is believed: `peer`
   * is in `CALLER_GATEWAY_TRUSTED_PROXIES`. `false` without settings, without a peer, for an empty
   * list and for a malformed address. The peer and the list are compared in the form of
   * `ipAddress.normalize` of `@leyyo/caller`: `::192.0.2.1` is `192.0.2.1`.
   * @throws {DeveloperError} `leyyo.caller.gateway.invalid-address` for a malformed list given in
   * code without the config check.
   */
  isTrusted(peer: string | undefined): boolean;
  /**
   * The header value for the caller of the running call (on the gateway): its carried fields
   * through the format; `undefined` when it has none of them.
   */
  header(): string | undefined;
  /**
   * Writes the header of the running call's caller into the headers of a call the gateway sends
   * on, after removing every header of that name already there (any case), so a `Caller` the
   * client sent never reaches the app. Without fields the header is only removed.
   */
  write(headers: Record<string, string>): void;
  /** Back to the default format, and forgets the matcher of the trusted list. Only for tests. */
  $testReset(): void;
}

class CallerGatewayImpl implements CallerGateway {
  readonly settings = new CallerSettings(CallerGatewayConfig);
  private _format: CallerGatewayFormat = structuredFieldFormat;
  /** The matcher of the last trusted list, by the list joined with `;`. */
  private _trust: { readonly key: string; readonly matches: (address: string) => boolean } = {
    key: '',
    matches: () => false,
  };

  get format(): CallerGatewayFormat {
    return this._format;
  }

  useFormat(format: CallerGatewayFormat): void {
    this._format = format;
  }

  read(value: string | undefined): Partial<CallerGatewayFields> {
    const header = this.settings.current?.header ?? new CallerGatewayConfig().header;
    if (value === undefined || value.trim() === '') {
      log.debug('the call has no caller header of the gateway', undefined, { header });
      return {};
    }
    let given: Partial<Record<keyof CallerGatewayFields, unknown>>;
    try {
      given = this._format.parse(value);
    } catch (e) {
      log.warn('the caller header of the gateway cannot be read', e, { header });
      return {};
    }
    const fields: Record<string, unknown> = {};
    const refused: string[] = [];
    for (const field of CARRIED_FIELDS) {
      const found: unknown = given[field.name];
      if (found === undefined) {
        continue;
      }
      if (this._fits(field.name, field.kind, found)) {
        fields[field.name] = found;
      } else {
        refused.push(field.key);
      }
    }
    if (refused.length > 0) {
      log.warn('the caller header of the gateway has values of the wrong type', undefined, {
        header,
        keys: refused.join(','),
      });
    }
    return fields;
  }

  isTrusted(peer: string | undefined): boolean {
    const list = this.settings.current?.trustedProxies;
    if (peer === undefined || list === undefined || list.length === 0) {
      return false;
    }
    const key = list.join(';');
    if (this._trust.key !== key) {
      let compiled: (address: string, index: number) => boolean;
      try {
        compiled = proxyAddr.compile(list.map((entry) => ipAddress.normalizeEntry(entry)));
      } catch (e) {
        throw DeveloperError.from(e, 'CALLER_GATEWAY_TRUSTED_PROXIES is invalid', {
          $code: 'leyyo.caller.gateway.invalid-address',
          list: key,
          hint: 'CALLER_GATEWAY_TRUSTED_PROXIES lists the IP addresses or CIDR ranges of the gateways whose caller header is believed; proxy-addr refused an item (the cause says which).',
          fix: 'Write each item as an address or a range, separated by ;, e.g. 10.0.12.0/24, or one of the names loopback, linklocal, uniquelocal.',
        });
      }
      this._trust = { key, matches: (address) => compiled(address, 0) };
    }
    return this._trust.matches(ipAddress.normalize(peer) ?? peer);
  }

  header(): string | undefined {
    const fields: Record<string, unknown> = {};
    let count = 0;
    for (const field of CARRIED_FIELDS) {
      const value: unknown = caller[field.name];
      if (value !== undefined) {
        fields[field.name] = value;
        count++;
      }
    }
    if (count === 0) {
      return undefined;
    }
    const value = this._format.format(fields);
    return value === '' ? undefined : value;
  }

  write(headers: Record<string, string>): void {
    const name = this.settings.current?.header ?? new CallerGatewayConfig().header;
    const lower = name.toLowerCase();
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === lower) {
        Reflect.deleteProperty(headers, key);
      }
    }
    const value = this.header();
    if (value !== undefined) {
      headers[name] = value;
    }
  }

  $testReset(): void {
    this._format = structuredFieldFormat;
    this._trust = { key: '', matches: () => false };
  }

  /** Whether `value` fits the field `name` of kind `kind`. */
  private _fits(name: keyof CallerGatewayFields, kind: string, value: unknown): boolean {
    if (kind === 'boolean') {
      return typeof value === 'boolean';
    }
    if (typeof value !== 'string' || value === '') {
      return false;
    }
    return name !== 'originKind' || (OriginKindItems as readonly string[]).includes(value);
  }
}

/** The caller fields between a gateway and its apps: `callerGateway.write(headers)` on the gateway. */
export const callerGateway: CallerGateway = new CallerGatewayImpl();
