import { isIP } from 'node:net';

/**
 * The one form of an IP address that every caller package compares: `caller.ip`, the rate limit's
 * counter, the trusted proxies and the known and VPN lists.
 */
export interface IpAddress {
  /**
   * The address in its one form: an IPv6 address that carries an IPv4 address in its last 32
   * bits is that IPv4 address, whether mapped (`::ffff:192.0.2.1`), translated
   * (`::ffff:0:192.0.2.1`) or compatible (`::192.0.2.1`), dotted or in hex (`::ffff:c000:201`).
   * The unspecified (`::`) and loopback (`::1`) addresses and every other address stay as given.
   * `undefined` for text that is not an IP address.
   * @see RFC 4291 section 2.5.5.1
   * @see RFC 4291 section 2.5.5.2
   * @see RFC 2765 section 2.1
   */
  normalize(address: string): string | undefined;
  /**
   * An entry of an address list (`CALLER_IP_TRUSTED_PROXIES`, `CALLER_IP_KNOWN`, ...) in the form
   * of `normalize`: an address as `normalize` gives it, a range on an IPv6 address that carries
   * an IPv4 address with a prefix of 96 bits or more as the IPv4 range (`::10.0.0.0/104` ->
   * `10.0.0.0/8`). Names (`loopback`), other ranges and text that is not an address stay as given,
   * for the list's own check to accept or refuse.
   */
  normalizeEntry(entry: string): string;
  /**
   * The eight 16-bit groups of an IPv6 address: `::` filled with zeros, a trailing dotted IPv4
   * part as two groups, a zone (`%eth0`) dropped. `undefined` for anything else, IPv4 included.
   * @see RFC 4291 section 2.2
   */
  toGroups(address: string): number[] | undefined;
}

class IpAddressImpl implements IpAddress {
  normalize(address: string): string | undefined {
    const kind = isIP(address);
    if (kind !== 6) {
      return kind === 4 ? address : undefined;
    }
    const groups = this.toGroups(address);
    return groups !== undefined && this._isIpv4Inside(groups) ? this._ipv4Of(groups) : address;
  }

  normalizeEntry(entry: string): string {
    const text = entry.trim();
    const slash = text.indexOf('/');
    if (slash < 0) {
      return this.normalize(text) ?? text;
    }
    const address = text.slice(0, slash);
    const bits = text.slice(slash + 1);
    if (isIP(address) !== 6 || !/^\d{1,3}$/.test(bits) || Number(bits) < 96 || Number(bits) > 128) {
      return text;
    }
    const plain = this.normalize(address);
    return plain === undefined || isIP(plain) !== 4
      ? text
      : `${plain}/${String(Number(bits) - 96)}`;
  }

  toGroups(address: string): number[] | undefined {
    if (isIP(address) !== 6) {
      return undefined;
    }
    const bare = address.split('%')[0] ?? address;
    const [head = '', tail] = bare.split('::');
    const partsOf = (text: string): number[] =>
      text === ''
        ? []
        : text.split(':').flatMap((part) => {
            if (!part.includes('.')) {
              return [parseInt(part, 16)];
            }
            const [a = 0, b = 0, c = 0, d = 0] = part.split('.').map(Number);
            return [a * 256 + b, c * 256 + d];
          });
    const first = partsOf(head);
    const last = tail === undefined ? [] : partsOf(tail);
    const zeros = 8 - first.length - last.length;
    if (zeros < 0 || (tail === undefined && zeros !== 0)) {
      return undefined;
    }
    return [...first, ...new Array<number>(zeros).fill(0), ...last];
  }

  /**
   * Whether the eight groups carry an IPv4 address in their last two: mapped (`::ffff:0:0/96`),
   * translated (`::ffff:0:0:0/96`) or compatible (`::/96`, not `::` and `::1`).
   */
  private _isIpv4Inside(groups: readonly number[]): boolean {
    const zeros = (count: number): boolean => groups.slice(0, count).every((g) => g === 0);
    if (zeros(5) && groups[5] === 0xffff) {
      return true;
    }
    if (zeros(4) && groups[4] === 0xffff && groups[5] === 0) {
      return true;
    }
    return zeros(6) && ((groups[6] ?? 0) !== 0 || (groups[7] ?? 0) > 1);
  }

  /** The dotted IPv4 address in the last two groups. */
  private _ipv4Of(groups: readonly number[]): string {
    const low = (groups[6] ?? 0) * 0x10000 + (groups[7] ?? 0);
    return [24, 16, 8, 0].map((shift) => String((low >>> shift) & 0xff)).join('.');
  }
}

/** The one form of an IP address: `ipAddress.normalize('::ffff:192.0.2.1')` is `'192.0.2.1'`. */
export const ipAddress: IpAddress = new IpAddressImpl();
