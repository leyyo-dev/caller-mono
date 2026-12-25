import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { DeveloperError, requestTls } from '@leyyo/core';
import { CallerSettings, ipAddress, LruCache } from '@leyyo/caller';
import type * as geoipLite from 'geoip-lite';
import proxyAddr from 'proxy-addr';
import { CallerIpConfig } from './config/ip.config.ts';

/** Where an IP address is, by geoip-lite. */
export interface IpLocation {
  /**
   * ISO 3166-1 alpha-2 code, `TR`.
   * @see ISO 3166-1
   */
  readonly country: string | undefined;
  /**
   * IANA time zone, `Europe/Istanbul`.
   * @see IANA Time Zone Database
   */
  readonly timeZone: string | undefined;
}

/** What the address lists say about an IP address. */
export interface IpKind {
  readonly isKnown: boolean;
  readonly isVpn: boolean;
}

type Matcher = (address: string, index: number) => boolean;

/**
 * A `for` node of RFC 7239 without its quotes: `[2001:db8::1]` or `192.0.2.43`, each with an
 * optional port (`:4711`) or obfuscated port (`:_abc`).
 * @see RFC 7239 6
 */
const NODE_V6 = /^\[([^\]]+)\](?::(?:\d{1,5}|_[\w.-]+))?$/;
const NODE_V4 = /^([\d.]+)(?::(?:\d{1,5}|_[\w.-]+))?$/;

/** Finds the real address of the caller and what is known about it. */
export interface IpResolver {
  /** Settings in code, over `CALLER_IP_*`. */
  readonly settings: CallerSettings<CallerIpConfig>;
  /**
   * The caller's address: the connection's own address (`peer`, `CALL_REQUEST.peer`), or, when it is a trusted
   * proxy, the address it forwards (`clientHeader`, else the last untrusted hop of the
   * `forwardedHeaders`: `X-Forwarded-For` and/or `Forwarded` of RFC 7239). When both headers are
   * read and both are sent, they must name the same address; otherwise neither is believed and
   * the connection's address is taken. An `unknown` or obfuscated (`_hidden`) hop gives
   * `undefined`. An IPv6 address that carries an IPv4 address (mapped `::ffff:192.0.2.1`,
   * translated `::ffff:0:192.0.2.1`, compatible `::192.0.2.1`) comes back as that IPv4 address
   * (`ipAddress.normalize` of `@leyyo/caller`), the peer and every hop alike.
   * @throws {DeveloperError} `leyyo.caller.ip.invalid-address` for a malformed trusted proxy;
   * `leyyo.caller.ip.unknown-forwarded-header` for a header `forwardedHeaders` cannot read.
   * @see RFC 7239
   */
  resolve(peer: string, headers: Readonly<Record<string, string>>): string | undefined;
  /**
   * Whether the client reached the proxies over TLS, as a trusted proxy states it (security-7):
   * the last entry of `X-Forwarded-Proto` or the `proto` of the last element of `Forwarded`
   * (RFC 7239), read like the addresses by `forwardedHeaders`, the entry the nearest proxy wrote.
   * `undefined` when the connection's own address is no trusted proxy (a client's header never
   * counts), when no proxy stated a scheme, or when both headers are read and disagree; then
   * `requestTls` of `@leyyo/core` takes the transport's own. Registered with `requestTls` when
   * the package is imported, so `@leyyo/security-basic` refuses plain text behind an ingress too.
   * @see RFC 7239
   */
  forwardedTls(peer: string, headers: Readonly<Record<string, string>>): boolean | undefined;
  /**
   * Whether the address is in the known and VPN lists; the address and the lists are compared in
   * the form of `ipAddress.normalize`.
   * @throws {DeveloperError} `leyyo.caller.ip.invalid-address` for a malformed list entry.
   */
  classify(ip: string): IpKind;
  /**
   * The country and time zone of the address, in the form of `ipAddress.normalize`; `undefined`
   * when geoip-lite does not know it.
   */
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
    const client = given === undefined ? undefined : (this._hop(given) ?? given);
    if (client !== undefined && isIP(client) !== 0 && trust(this._plain(peer) ?? peer, 0)) {
      return this._plain(client);
    }
    const read = this._forwardedHeaders(settings.forwardedHeaders);
    const xff = read.has('x-forwarded-for') ? headers['x-forwarded-for'] : undefined;
    const forwarded = read.has('forwarded') ? headers['forwarded'] : undefined;
    const byXff = xff === undefined ? undefined : this._plain(this._walk(peer, xff, trust));
    const byForwarded =
      forwarded === undefined
        ? undefined
        : this._plain(this._walk(peer, this._forwardedHops(forwarded).join(', '), trust));
    if (xff !== undefined && forwarded !== undefined && byXff !== byForwarded) {
      // One of them was written by the client and passed through: nothing tells which.
      return this._plain(peer);
    }
    return xff !== undefined ? byXff : forwarded !== undefined ? byForwarded : this._plain(peer);
  }

  forwardedTls(peer: string, headers: Readonly<Record<string, string>>): boolean | undefined {
    const settings = this.settings.current;
    if (settings === undefined || settings.trustedProxies.length === 0) {
      return undefined;
    }
    if (!this._matcher(settings.trustedProxies)(this._plain(peer) ?? peer, 0)) {
      return undefined;
    }
    const read = this._forwardedHeaders(settings.forwardedHeaders);
    const proto = read.has('x-forwarded-for') ? headers['x-forwarded-proto'] : undefined;
    const forwarded = read.has('forwarded') ? headers['forwarded'] : undefined;
    const byProto = proto === undefined ? undefined : proto.split(',').at(-1)?.trim();
    const byForwarded = forwarded === undefined ? undefined : this._forwardedProto(forwarded);
    if (byProto !== undefined && byForwarded !== undefined && byProto !== byForwarded) {
      return undefined;
    }
    const scheme = (byProto ?? byForwarded)?.toLowerCase();
    return scheme === 'https' ? true : scheme === 'http' ? false : undefined;
  }

  classify(ip: string): IpKind {
    const settings = this.settings.current;
    const plain = this._plain(ip) ?? ip;
    return {
      isKnown: settings !== undefined && this._in(settings.known, plain),
      isVpn: settings !== undefined && this._in(settings.vpn, plain),
    };
  }

  async locate(ip: string): Promise<IpLocation | undefined> {
    // geoip-lite is CommonJS: under Node.js its functions come as `default` of the module, under
    // Vitest also as named exports; take them where they are.
    this._geoip ??= import('geoip-lite').then((m) => {
      const loaded = m as unknown as typeof geoipLite & { default?: typeof geoipLite };
      return loaded.default ?? loaded;
    });
    const geoip = await this._geoip;
    return this._locations.get(this._plain(ip) ?? ip, (address) => {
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

  /**
   * The address of the last untrusted hop of `hops` (`X-Forwarded-For` syntax), by proxy-addr.
   * The peer and every hop are normalized first, so the trusted list sees each address in the
   * form `caller.ip` takes, and its port is dropped (Azure's gateways write `203.0.113.7:51234`);
   * a hop that is not an address stays as it is, for proxy-addr to stop at.
   */
  private _walk(peer: string, hops: string, trust: Matcher): string {
    const plainHops = hops
      .split(',')
      .map((hop) => hop.trim())
      .map((hop) => this._hop(hop) ?? hop)
      .map((hop) => this._plain(hop) ?? hop)
      .join(', ');
    const request = {
      headers: { 'x-forwarded-for': plainHops },
      socket: { remoteAddress: this._plain(peer) ?? peer },
    } as unknown as IncomingMessage;
    return proxyAddr(request, trust);
  }

  /**
   * The `for` hops of a `Forwarded` value (RFC 7239), left to right: an address, or `unknown`
   * for an `unknown` or obfuscated node, an element without `for` and a malformed element. The
   * value is split at every `,` and `;`, also inside quotes: a node never holds them, and a
   * quote the client leaves open can never swallow the element its proxy appends.
   * @see RFC 7239
   */
  private _forwardedHops(value: string): string[] {
    return value.split(',').map((element) => {
      const nodes = element
        .split(';')
        // Trimmed first, then matched once from the start: a lazy `(.*?)\s*$` retried every
        // position of a long run of spaces, quadratic in the header's length (ReDoS).
        .map((pair) => /^for\s*=(.*)$/i.exec(pair.trim())?.[1]?.trim())
        .filter((node) => node !== undefined);
      return nodes.length === 1 ? (this._node(nodes[0] ?? '') ?? 'unknown') : 'unknown';
    });
  }

  /** The `proto` of the last element of a `Forwarded` value (RFC 7239), unquoted. */
  private _forwardedProto(value: string): string | undefined {
    const last = value.split(',').at(-1) ?? '';
    for (const pair of last.split(';')) {
      const proto = /^proto\s*=(.*)$/i.exec(pair.trim())?.[1]?.trim();
      if (proto !== undefined) {
        return proto.replace(/^"(.*)"$/, '$1').toLowerCase();
      }
    }
    return undefined;
  }

  /**
   * The address of a hop of `X-Forwarded-For` or of the client header: a node, or an IPv6 address
   * with a port and no brackets, which some gateways write (`2001:db8::1:51234`). Only a text that
   * is no address itself is taken apart: `2001:db8::1:443` is one, and stays whole.
   */
  private _hop(raw: string): string | undefined {
    const node = this._node(raw);
    if (node !== undefined || isIP(raw) !== 0) {
      return node;
    }
    const at = raw.lastIndexOf(':');
    const address = raw.slice(0, Math.max(at, 0));
    const port = raw.slice(at + 1);
    return isIP(address) === 6 && /^\d{1,5}$/.test(port) && Number(port) <= 65_535
      ? address
      : undefined;
  }

  /** The address of a `for` node or a hop (`192.0.2.43`, `"192.0.2.43:4711"`, `"[2001:db8::1]:4711"`). */
  private _node(raw: string): string | undefined {
    let node = raw;
    if (node.startsWith('"')) {
      if (node.length < 2 || !node.endsWith('"')) {
        return undefined;
      }
      node = node.slice(1, -1).replace(/\\(.)/g, '$1');
    }
    const v6 = NODE_V6.exec(node);
    if (v6 !== null) {
      return isIP(v6[1] ?? '') === 6 ? v6[1] : undefined;
    }
    const v4 = NODE_V4.exec(node);
    return v4 !== null && isIP(v4[1] ?? '') === 4 ? v4[1] : undefined;
  }

  private _forwardedHeaders(list: readonly string[]): Set<string> {
    const read = new Set(list.map((header) => header.trim().toLowerCase()));
    for (const header of read) {
      if (header !== 'x-forwarded-for' && header !== 'forwarded') {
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
    return read;
  }

  private _in(list: readonly string[], ip: string): boolean {
    return list.length > 0 && this._matcher(list)(ip, 0);
  }

  private _matcher(list: readonly string[]): Matcher {
    const key = list.join(';');
    let matcher = this._matchers.get(key);
    if (matcher === undefined) {
      try {
        matcher = proxyAddr.compile(list.map((entry) => ipAddress.normalizeEntry(entry)));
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
    return address === undefined ? undefined : ipAddress.normalize(address);
  }
}

/** The address of the caller, also outside a call: `ipResolver.classify('10.0.0.7')`. */
export const ipResolver: IpResolver = new IpResolverImpl();

// The scheme a trusted proxy states is what `requestTls` reads first (security-7).
requestTls.useProxyResolver((request) =>
  request.peer === undefined ? undefined : ipResolver.forwardedTls(request.peer, request.headers),
);
