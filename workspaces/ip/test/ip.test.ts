import { afterEach, describe, expect, it } from 'vitest';
import { config, ConfigLoadError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { CallerIp, ipResolver, proxyAddr } from '@leyyo/caller-ip';
import { enrich } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  ipResolver.settings.$testReset();
});

describe('[1.1] ipResolver.resolve', () => {
  it('[1.1.1] without trusted proxies takes the connection address and ignores forwarded headers', () => {
    expect(ipResolver.resolve('203.0.113.7', { 'x-forwarded-for': '198.51.100.1' })).toBe(
      '203.0.113.7',
    );
    expect(ipResolver.resolve('::ffff:203.0.113.7', {})).toBe('203.0.113.7');
  });

  it('[1.1.2] behind trusted proxies takes the last untrusted hop of X-Forwarded-For', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { 'x-forwarded-for': '1.1.1.1, 198.51.100.1, 10.0.0.2' };
    expect(ipResolver.resolve('10.0.0.1', headers)).toBe('198.51.100.1');
    expect(ipResolver.resolve('203.0.113.7', headers)).toBe('203.0.113.7');
  });

  it('[1.1.3] believes the client header only from a trusted proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      clientHeader: 'CF-Connecting-IP',
    });
    const headers = { 'cf-connecting-ip': '198.51.100.9' };
    expect(ipResolver.resolve('127.0.0.1', headers)).toBe('198.51.100.9');
    expect(ipResolver.resolve('203.0.113.7', headers)).toBe('203.0.113.7');
  });

  it('[1.1.4] a malformed trusted proxy is a developer error', () => {
    expect(() => {
      ipResolver.settings.configure({ trustedProxies: ['not-an-ip'] });
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.ip.invalid-address' }));
  });
});

describe('[1.2] ipResolver.classify and locate', () => {
  it('[1.2.1] knows the known and VPN ranges', () => {
    ipResolver.settings.configure({ known: ['192.0.2.0/24'], vpn: ['198.51.100.0/24'] });
    expect(ipResolver.classify('192.0.2.5')).toEqual({ isKnown: true, isVpn: false });
    expect(ipResolver.classify('198.51.100.5')).toEqual({ isKnown: false, isVpn: true });
  });

  it('[1.2.2] finds the country and time zone of a public address', async () => {
    expect(await ipResolver.locate('8.8.8.8')).toMatchObject({ country: 'US' });
    expect(await ipResolver.locate('10.0.0.1')).toBeUndefined();
  });
});

describe('[1.3] @CallerIp', () => {
  it('[1.3.1] writes the address, its kind and its location', async () => {
    ipResolver.settings.configure({ known: ['8.8.8.0/24'] });
    const { fields } = await enrich(CallerIp, { ip: '8.8.8.8' });
    expect(fields).toMatchObject({ ip: '8.8.8.8', isKnownIp: true, isVpn: false, country: 'US' });
    expect(typeof fields['timeZone']).toBe('string');
  });

  it('[1.3.2] never takes the address from the query, and skips the lookup with geo off', async () => {
    ipResolver.settings.configure({ geo: false });
    const { fields } = await enrich(CallerIp, {
      ip: '8.8.8.8',
      query: { '--x-forwarded-for': '1.1.1.1' },
    });
    expect(fields).toEqual({ ip: '8.8.8.8', isKnownIp: false, isVpn: false });
    expect((await enrich(CallerIp, {})).fields).toEqual({});
  });

  it('[1.3.3] marks the address as personal data and re-exports proxy-addr', () => {
    expect(caller.fields.find((f) => f.name === 'ip')?.rule.pii).toBe(true);
    expect(proxyAddr.compile(['loopback'])('127.0.0.1', 0)).toBe(true);
  });
});

describe('[1.4] settings', () => {
  it('[1.4.1] loads with the defaults and takes CALLER_IP_* lists', () => {
    config.load({
      sources: [testTool.source({ CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/8;loopback' })],
    });
    expect(ipResolver.settings.current).toMatchObject({
      trustedProxies: ['10.0.0.0/8', 'loopback'],
      clientHeader: '',
      geo: true,
    });
    expect(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' })).toBe(
      '198.51.100.1',
    );
  });

  it('[1.4.2] a malformed list or forwarded header fails the load, not a call', () => {
    for (const values of [
      { CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/33' },
      { CALLER_IP_KNOWN: 'not-an-ip' },
      { CALLER_IP_FORWARDED_HEADERS: 'X-Real-IP' },
    ]) {
      expect(() => config.load({ sources: [testTool.source(values)] })).toThrow(ConfigLoadError);
      config.$testReset();
    }
    expect(() => {
      ipResolver.settings.configure({ vpn: ['10.0.0.0/33'] });
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.ip.invalid-address' }));
  });
});

describe('[1.5] Forwarded (RFC 7239)', () => {
  it('[1.5.1] is read only when CALLER_IP_FORWARDED_HEADERS names it', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { forwarded: 'for=198.51.100.1' };
    expect(ipResolver.resolve('10.0.0.1', headers)).toBe('10.0.0.1');
    ipResolver.settings.configure({ forwardedHeaders: ['Forwarded'] });
    expect(ipResolver.resolve('10.0.0.1', headers)).toBe('198.51.100.1');
    expect(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' })).toBe('10.0.0.1');
  });

  it('[1.5.2] takes the last untrusted hop of several elements and several headers', () => {
    ipResolver.settings.configure({
      trustedProxies: ['10.0.0.0/8'],
      forwardedHeaders: ['Forwarded'],
    });
    const headers = {
      forwarded: 'for=1.1.1.1;proto=https, For="198.51.100.1:4711";by=10.0.0.3, for=10.0.0.2',
    };
    expect(ipResolver.resolve('10.0.0.1', headers)).toBe('198.51.100.1');
    expect(ipResolver.resolve('203.0.113.7', headers)).toBe('203.0.113.7');
  });

  it('[1.5.3] reads quoted IPv6 nodes with ports, and IPv4 mapped to IPv6 as IPv4', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['forwarded'],
    });
    expect(ipResolver.resolve('127.0.0.1', { forwarded: 'for="[2001:db8:cafe::17]:4711"' })).toBe(
      '2001:db8:cafe::17',
    );
    expect(ipResolver.resolve('::1', { forwarded: 'for="[::ffff:198.51.100.4]"' })).toBe(
      '198.51.100.4',
    );
    expect(ipResolver.resolve('127.0.0.1', { forwarded: 'for="198.51.100.5:_port"' })).toBe(
      '198.51.100.5',
    );
  });

  it('[1.5.4] an unknown, obfuscated, missing or malformed node gives no address', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['Forwarded'],
    });
    for (const forwarded of [
      'for=unknown',
      'for=_hidden',
      'proto=https',
      'for=1.1.1.1;for=2.2.2.2',
      'for="198.51.100.1',
      'for=2001:db8::1',
      'for="[2001:db8::zz]"',
    ]) {
      expect(ipResolver.resolve('127.0.0.1', { forwarded }), forwarded).toBeUndefined();
    }
  });

  it('[1.5.5] a quote the client leaves open never swallows the element of its proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['Forwarded'],
    });
    const headers = { forwarded: 'for="1.1.1.1, for="198.51.100.1"' };
    expect(ipResolver.resolve('127.0.0.1', headers)).toBe('198.51.100.1');
  });

  it('[1.5.6] with both headers read, they must agree, else the connection address is taken', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['X-Forwarded-For', 'Forwarded'],
    });
    const same = { 'x-forwarded-for': '198.51.100.1', forwarded: 'for=198.51.100.1' };
    expect(ipResolver.resolve('127.0.0.1', same)).toBe('198.51.100.1');
    const spoofed = { 'x-forwarded-for': '198.51.100.1', forwarded: 'for=1.1.1.1' };
    expect(ipResolver.resolve('127.0.0.1', spoofed)).toBe('127.0.0.1');
    expect(ipResolver.resolve('127.0.0.1', { forwarded: 'for=198.51.100.2' })).toBe('198.51.100.2');
  });

  it('[1.5.7] a header it cannot read is a developer error; the list comes from the environment', () => {
    expect(() => {
      ipResolver.settings.configure({
        trustedProxies: ['loopback'],
        forwardedHeaders: ['X-Real-IP'],
      });
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.ip.unknown-forwarded-header' }));
    ipResolver.settings.$testReset();
    config.load({
      sources: [
        testTool.source({
          CALLER_IP_TRUSTED_PROXIES: 'loopback',
          CALLER_IP_FORWARDED_HEADERS: 'Forwarded',
        }),
      ],
    });
    expect(ipResolver.resolve('127.0.0.1', { forwarded: 'for=198.51.100.3' })).toBe('198.51.100.3');
  });
});
