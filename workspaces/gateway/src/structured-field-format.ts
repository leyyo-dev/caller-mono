import { DeveloperError } from '@leyyo/core';
import {
  isInnerList,
  isValidTokenStr,
  parseDictionary,
  serializeDictionary,
  Token,
  type Dictionary,
} from 'structured-headers';
import type { CallerGatewayFormat } from './caller-gateway.ts';
import { CARRIED_FIELDS, type CallerGatewayFields } from './carried-fields.ts';

/** What an sf-string may hold: printable ASCII. */
const PRINTABLE = /^[\x20-\x7e]*$/;

/**
 * The default format of the gateway's header: an RFC 8941 dictionary (Structured Field Values for
 * HTTP, read and written by the `structured-headers` package) with kebab-case keys, empty fields
 * left out:
 * `language=tr, country=TR, time-zone="Europe/Istanbul", is-vpn=?0, device-type=mobile`.
 * @see RFC 8941
 */
export interface StructuredFieldFormat extends CallerGatewayFormat {
  /**
   * The fields in a dictionary. Strings and tokens are text, `?0` / `?1` (and a key alone) are
   * booleans; any other value (a number, a date, bytes, a display string, an inner list) is
   * returned as `undefined`, parameters are ignored, and keys of no carried field are left out (a
   * newer gateway may send more). `callerGateway.read` checks the type of each value.
   * @throws {DeveloperError} `leyyo.caller.gateway.malformed` when `value` is not a dictionary.
   */
  parse(value: string): Partial<Record<keyof CallerGatewayFields, unknown>>;
  /**
   * The dictionary of the fields, in the order of the carried fields. A text that fits a token is
   * written bare where the field allows it, else quoted; a text with characters other than
   * printable ASCII cannot be written in an sf-string and is left out.
   */
  format(fields: Partial<CallerGatewayFields>): string;
}

class StructuredFieldFormatImpl implements StructuredFieldFormat {
  parse(value: string): Partial<Record<keyof CallerGatewayFields, unknown>> {
    const members = this._read(value);
    const fields: Partial<Record<keyof CallerGatewayFields, unknown>> = {};
    for (const field of CARRIED_FIELDS) {
      const member = members.get(field.key);
      if (member === undefined) {
        continue;
      }
      if (isInnerList(member)) {
        fields[field.name] = undefined;
        continue;
      }
      // Typed `unknown`: the package's item type names `BufferSource`, which Node's lib lacks.
      const item: unknown = member[0];
      if (item instanceof Token) {
        fields[field.name] = item.toString();
      } else if (typeof item === 'string' || typeof item === 'boolean') {
        fields[field.name] = item;
      } else {
        fields[field.name] = undefined;
      }
    }
    return fields;
  }

  format(fields: Partial<CallerGatewayFields>): string {
    const members: Dictionary = new Map();
    for (const field of CARRIED_FIELDS) {
      const value: unknown = fields[field.name];
      if (typeof value === 'boolean') {
        members.set(field.key, [value, new Map()]);
      } else if (typeof value === 'string' && value !== '' && PRINTABLE.test(value)) {
        const isBare = field.kind === 'token' && isValidTokenStr(value);
        members.set(field.key, [isBare ? new Token(value) : value, new Map()]);
      }
    }
    return serializeDictionary(members);
  }

  /**
   * The members of the dictionary in `value`.
   * @see RFC 8941
   */
  private _read(value: string): Dictionary {
    try {
      return parseDictionary(value);
    } catch (e) {
      throw DeveloperError.from(
        e,
        'The caller header of the gateway is not a structured field dictionary',
        {
          $code: 'leyyo.caller.gateway.malformed',
          hint: 'The default format of @leyyo/caller-gateway reads an RFC 8941 dictionary (key=value, key="text", key=?1, separated by commas); the cause says where it broke.',
          fix: 'Write the header with callerGateway.header() of the same package on the gateway, or give the format the gateway writes with callerGateway.useFormat(...).',
        },
      );
    }
  }
}

/**
 * The default format of the gateway's header, an RFC 8941 dictionary.
 * @see RFC 8941
 */
export const structuredFieldFormat: StructuredFieldFormat = new StructuredFieldFormatImpl();
