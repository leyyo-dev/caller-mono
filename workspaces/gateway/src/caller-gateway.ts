import { logger } from '@leyyo/core';
import { caller, CallerSettings, OriginKindItems } from '@leyyo/caller';
import { CallerGatewayConfig } from './config/gateway.config.ts';
import { CARRIED_FIELDS, type CallerGatewayFields } from './carried-fields.ts';
import { structuredFieldFormat } from './structured-field-format.ts';

const log = logger.named('leyyo.caller.CallerGateway');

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
 * keeps the format the same. The header is information only: it carries no signature, and no
 * security decision may rest on it.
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
  /** Back to the default format. Only for tests. */
  $testReset(): void;
}

class CallerGatewayImpl implements CallerGateway {
  readonly settings = new CallerSettings(CallerGatewayConfig);
  private _format: CallerGatewayFormat = structuredFieldFormat;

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
