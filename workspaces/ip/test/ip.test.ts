import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { CallerIp, ipResolver, proxyAddr } from '@leyyo/caller-ip';
import { enrich } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  ipResolver.settings.$testReset();
});

describe('[1.1] ipResolver.resolve', () => {
  test('[1.1.1] without trusted proxies takes the connection address and ignores forwarded headers', () => {
    assert.equal(
      ipResolver.resolve('203.0.113.7', { 'x-forwarded-for': '198.51.100.1' }),
      '203.0.113.7',
    );
    assert.equal(ipResolver.resolve('::ffff:203.0.113.7', {}), '203.0.113.7');
  });

  test('[1.1.2] behind trusted proxies takes the last untrusted hop of X-Forwarded-For', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { 'x-forwarded-for': '1.1.1.1, 198.51.100.1, 10.0.0.2' };
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '198.51.100.1');
    assert.equal(ipResolver.resolve('203.0.113.7', headers), '203.0.113.7');
  });

  test('[1.1.3] believes the client header only from a trusted proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      clientHeader: 'CF-Connecting-IP',
    });
    const headers = { 'cf-connecting-ip': '198.51.100.9' };
    assert.equal(ipResolver.resolve('127.0.0.1', headers), '198.51.100.9');
    assert.equal(ipResolver.resolve('203.0.113.7', headers), '203.0.113.7');
  });

  test('[1.1.4] a malformed trusted proxy is a developer error', () => {
    assert.throws(
      () => {
        ipResolver.settings.configure({ trustedProxies: ['not-an-ip'] });
      },
      testMatch.error({ code: 'leyyo.caller.ip.invalid-address' }),
    );
  });
});

describe('[1.2] ipResolver.classify and locate', () => {
  test('[1.2.1] knows the known and VPN ranges', () => {
    ipResolver.settings.configure({ known: ['192.0.2.0/24'], vpn: ['198.51.100.0/24'] });
    testMatch.same(ipResolver.classify('192.0.2.5'), { isKnown: true, isVpn: false });
    testMatch.same(ipResolver.classify('198.51.100.5'), { isKnown: false, isVpn: true });
  });

  test('[1.2.2] finds the country and time zone of a public address', async () => {
    testMatch.like(await ipResolver.locate('8.8.8.8'), { country: 'US' });
    assert.equal(await ipResolver.locate('10.0.0.1'), undefined);
  });
});

describe('[1.3] @CallerIp', () => {
  test('[1.3.1] writes the address, its kind and its location', async () => {
    ipResolver.settings.configure({ known: ['8.8.8.0/24'] });
    const { fields } = await enrich(CallerIp, { ip: '8.8.8.8' });
    testMatch.like(fields, { ip: '8.8.8.8', isKnownIp: true, isVpn: false, country: 'US' });
    assert.equal(typeof fields['timeZone'], 'string');
  });

  test('[1.3.2] never takes the address from the query, and skips the lookup with geo off', async () => {
    ipResolver.settings.configure({ geo: false });
    const { fields } = await enrich(CallerIp, {
      ip: '8.8.8.8',
      query: { '--x-forwarded-for': '1.1.1.1' },
    });
    testMatch.same(fields, { ip: '8.8.8.8', isKnownIp: false, isVpn: false });
    testMatch.same((await enrich(CallerIp, {})).fields, {});
  });

  test('[1.3.3] marks the address as personal data and re-exports proxy-addr', () => {
    assert.equal(caller.fields.find((f) => f.name === 'ip')?.rule.pii, true);
    assert.equal(proxyAddr.compile(['loopback'])('127.0.0.1', 0), true);
  });
});

describe('[1.4] settings', () => {
  test('[1.4.1] loads with the defaults and takes CALLER_IP_* lists', () => {
    config.load({
      sources: [testTool.source({ CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/8;loopback' })],
    });
    testMatch.like(ipResolver.settings.current, {
      trustedProxies: ['10.0.0.0/8', 'loopback'],
      clientHeader: '',
      geo: true,
    });
    assert.equal(
      ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' }),
      '198.51.100.1',
    );
  });

  test('[1.4.2] a malformed list or forwarded header fails the load, not a call', () => {
    for (const values of [
      { CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/33' },
      { CALLER_IP_KNOWN: 'not-an-ip' },
      { CALLER_IP_FORWARDED_HEADERS: 'X-Real-IP' },
    ]) {
      assert.throws(() => config.load({ sources: [testTool.source(values)] }), ConfigLoadError);
      config.$testReset();
    }
    assert.throws(
      () => {
        ipResolver.settings.configure({ vpn: ['10.0.0.0/33'] });
      },
      testMatch.error({ code: 'leyyo.caller.ip.invalid-address' }),
    );
  });
});

describe('[1.5] Forwarded (RFC 7239)', () => {
  test('[1.5.1] is read only when CALLER_IP_FORWARDED_HEADERS names it', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { forwarded: 'for=198.51.100.1' };
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '10.0.0.1');
    ipResolver.settings.configure({ forwardedHeaders: ['Forwarded'] });
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '198.51.100.1');
    assert.equal(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' }), '10.0.0.1');
  });

  test('[1.5.2] takes the last untrusted hop of several elements and several headers', () => {
    ipResolver.settings.configure({
      trustedProxies: ['10.0.0.0/8'],
      forwardedHeaders: ['Forwarded'],
    });
    const headers = {
      forwarded: 'for=1.1.1.1;proto=https, For="198.51.100.1:4711";by=10.0.0.3, for=10.0.0.2',
    };
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '198.51.100.1');
    assert.equal(ipResolver.resolve('203.0.113.7', headers), '203.0.113.7');
  });

  test('[1.5.3] reads quoted IPv6 nodes with ports, and IPv4 mapped to IPv6 as IPv4', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['forwarded'],
    });
    assert.equal(
      ipResolver.resolve('127.0.0.1', { forwarded: 'for="[2001:db8:cafe::17]:4711"' }),
      '2001:db8:cafe::17',
    );
    assert.equal(
      ipResolver.resolve('::1', { forwarded: 'for="[::ffff:198.51.100.4]"' }),
      '198.51.100.4',
    );
    assert.equal(
      ipResolver.resolve('127.0.0.1', { forwarded: 'for="198.51.100.5:_port"' }),
      '198.51.100.5',
    );
  });

  test('[1.5.4] an unknown, obfuscated, missing or malformed node gives no address', () => {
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
      assert.equal(ipResolver.resolve('127.0.0.1', { forwarded }), undefined, forwarded);
    }
  });

  test('[1.5.5] a quote the client leaves open never swallows the element of its proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['Forwarded'],
    });
    const headers = { forwarded: 'for="1.1.1.1, for="198.51.100.1"' };
    assert.equal(ipResolver.resolve('127.0.0.1', headers), '198.51.100.1');
  });

  test('[1.5.6] with both headers read, they must agree, else the connection address is taken', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['X-Forwarded-For', 'Forwarded'],
    });
    const same = { 'x-forwarded-for': '198.51.100.1', forwarded: 'for=198.51.100.1' };
    assert.equal(ipResolver.resolve('127.0.0.1', same), '198.51.100.1');
    const spoofed = { 'x-forwarded-for': '198.51.100.1', forwarded: 'for=1.1.1.1' };
    assert.equal(ipResolver.resolve('127.0.0.1', spoofed), '127.0.0.1');
    assert.equal(
      ipResolver.resolve('127.0.0.1', { forwarded: 'for=198.51.100.2' }),
      '198.51.100.2',
    );
  });

  test('[1.5.7] a header it cannot read is a developer error; the list comes from the environment', () => {
    assert.throws(
      () => {
        ipResolver.settings.configure({
          trustedProxies: ['loopback'],
          forwardedHeaders: ['X-Real-IP'],
        });
      },
      testMatch.error({ code: 'leyyo.caller.ip.unknown-forwarded-header' }),
    );
    ipResolver.settings.$testReset();
    config.load({
      sources: [
        testTool.source({
          CALLER_IP_TRUSTED_PROXIES: 'loopback',
          CALLER_IP_FORWARDED_HEADERS: 'Forwarded',
        }),
      ],
    });
    assert.equal(
      ipResolver.resolve('127.0.0.1', { forwarded: 'for=198.51.100.3' }),
      '198.51.100.3',
    );
  });

  test('[1.5.8] a long header is read in linear time, with spaces around the node', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['Forwarded'],
    });
    const startedAt = performance.now();
    // A lazy match before trailing spaces took about 0.2 s for 16 KB; linear takes a few ms.
    const spaces = { forwarded: `for=${' '.repeat(64_000)}x` };
    assert.equal(ipResolver.resolve('127.0.0.1', spaces), undefined);
    const many = { forwarded: `${'for=  ;'.repeat(8_000)}for=198.51.100.6` };
    assert.equal(ipResolver.resolve('127.0.0.1', many), undefined);
    assert.ok(performance.now() - startedAt < 200, 'reading the header took too long');
    assert.equal(
      ipResolver.resolve('127.0.0.1', { forwarded: ' For =  "198.51.100.7"  ;proto=https' }),
      '198.51.100.7',
    );
  });
});
