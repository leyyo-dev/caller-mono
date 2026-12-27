import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ConfigLoadError, registry, requestTls } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { CallerIp, ipResolver, proxyAddr } from '@leyyo/caller-ip';
import { enrich, inCall } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  ipResolver.settings.$testReset();
});

describe('ipResolver.forwardedTls', () => {
  test('[caller-t407] reads the scheme only from a trusted proxy, the entry the nearest one wrote', () => {
    assert.equal(ipResolver.forwardedTls('10.0.0.1', { 'x-forwarded-proto': 'https' }), undefined);
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    assert.equal(ipResolver.forwardedTls('10.0.0.1', { 'x-forwarded-proto': 'https' }), true);
    assert.equal(
      ipResolver.forwardedTls('10.0.0.1', { 'x-forwarded-proto': 'https, http' }),
      false,
    );
    assert.equal(
      ipResolver.forwardedTls('203.0.113.7', { 'x-forwarded-proto': 'https' }),
      undefined,
    );
    assert.equal(ipResolver.forwardedTls('10.0.0.1', {}), undefined);
    assert.equal(
      requestTls.of({
        headers: { 'x-forwarded-proto': 'https' },
        query: {},
        peer: '10.0.0.1',
        isTls: false,
      }),
      true,
    );
    assert.equal(
      requestTls.of({
        headers: { 'x-forwarded-proto': 'https' },
        query: {},
        peer: '203.0.113.7',
        isTls: false,
      }),
      false,
    );
    ipResolver.settings.configure({
      trustedProxies: ['10.0.0.0/8'],
      forwardedHeaders: ['X-Forwarded-For', 'Forwarded'],
    });
    const both = { 'x-forwarded-proto': 'https', forwarded: 'for=1.1.1.1;proto=https' };
    assert.equal(ipResolver.forwardedTls('10.0.0.1', both), true);
    assert.equal(
      ipResolver.forwardedTls('10.0.0.1', { ...both, forwarded: 'for=1.1.1.1;proto=http' }),
      undefined,
    );
  });
});

describe('ipResolver.resolve', () => {
  test('[caller-t129] without trusted proxies takes the connection address and ignores forwarded headers', () => {
    assert.equal(
      ipResolver.resolve('203.0.113.7', { 'x-forwarded-for': '198.51.100.1' }),
      '203.0.113.7',
    );
    assert.equal(ipResolver.resolve('::ffff:203.0.113.7', {}), '203.0.113.7');
  });

  test('[caller-t130] behind trusted proxies takes the last untrusted hop of X-Forwarded-For', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { 'x-forwarded-for': '1.1.1.1, 198.51.100.1, 10.0.0.2' };
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '198.51.100.1');
    assert.equal(ipResolver.resolve('203.0.113.7', headers), '203.0.113.7');
  });

  test('[caller-t131] believes the client header only from a trusted proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      clientHeader: 'CF-Connecting-IP',
    });
    const headers = { 'cf-connecting-ip': '198.51.100.9' };
    assert.equal(ipResolver.resolve('127.0.0.1', headers), '198.51.100.9');
    assert.equal(ipResolver.resolve('203.0.113.7', headers), '203.0.113.7');
  });

  test('[caller-t445] a port next to an address of X-Forwarded-For is dropped, as in Forwarded', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    for (const [hops, ip] of [
      ['203.0.113.7:51234', '203.0.113.7'],
      ['[2001:db8::1]:443', '2001:db8::1'],
      ['[2001:db8::1]', '2001:db8::1'],
      ['2001:db8::1', '2001:db8::1'],
      ['[::ffff:203.0.113.7]:443', '203.0.113.7'],
      // A trusted hop with a port is still trusted, and only the last untrusted one counts.
      ['1.1.1.1:1, 203.0.113.7:51234, 10.0.0.2:443', '203.0.113.7'],
      // What is no address stays unknown.
      ['203.0.113.7:http', undefined],
      ['unknown', undefined],
    ] as const) {
      assert.equal(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': hops }), ip, hops);
    }
  });

  test('[caller-t446] a port in the client header is dropped too', () => {
    ipResolver.settings.configure({ trustedProxies: ['loopback'], clientHeader: 'X-Real-IP' });
    const at = (value: string): string | undefined =>
      ipResolver.resolve('127.0.0.1', { 'x-real-ip': value });
    assert.equal(at('198.51.100.9:4711'), '198.51.100.9');
    assert.equal(at('[2001:db8::1]:4711'), '2001:db8::1');
    assert.equal(at('2001:db8::1'), '2001:db8::1');
  });

  test('[caller-t463] an IPv6 address with a port and no brackets loses the port when the text is no address itself', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8', '::1'] });
    const at = (hops: string): string | undefined =>
      ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': hops });
    for (const [hops, ip] of [
      ['2001:db8::1:51234', '2001:db8::1'],
      ['2001:db8:1:2:3:4:5:6:443', '2001:db8:1:2:3:4:5:6'],
      ['::ffff:203.0.113.7:443', '203.0.113.7'],
      ['2001:db8::7:51234, ::1:51234, 10.0.0.2:443', '2001:db8::7'],
      // Up to four digits read as a part of a shortened address: nothing tells them apart.
      ['2001:db8::1:443', '2001:db8::1:443'],
      ['2001:db8::1:70000', undefined],
      ['2001:db8::1:', undefined],
      ['2001:db8::1:51234:51234', undefined],
    ] as const) {
      assert.equal(at(hops), ip, hops);
    }
    // RFC 7239 asks for the brackets, so Forwarded takes no such node.
    ipResolver.settings.configure({
      trustedProxies: ['10.0.0.0/8'],
      forwardedHeaders: ['Forwarded'],
    });
    assert.equal(
      ipResolver.resolve('10.0.0.1', { forwarded: 'for="2001:db8::1:51234"' }),
      undefined,
    );
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'], clientHeader: 'X-Real-IP' });
    assert.equal(
      ipResolver.resolve('10.0.0.1', { 'x-real-ip': '2001:db8::1:51234' }),
      '2001:db8::1',
    );
  });

  test('[caller-t132] a malformed trusted proxy is a developer error', () => {
    assert.throws(
      () => {
        ipResolver.settings.configure({ trustedProxies: ['not-an-ip'] });
      },
      testMatch.error({ code: 'leyyo.caller.ip.invalid-address' }),
    );
  });
});

describe('ipResolver.classify and locate', () => {
  test('[caller-t133] knows the known and VPN ranges', () => {
    ipResolver.settings.configure({ known: ['192.0.2.0/24'], vpn: ['198.51.100.0/24'] });
    testMatch.same(ipResolver.classify('192.0.2.5'), { isKnown: true, isVpn: false });
    testMatch.same(ipResolver.classify('198.51.100.5'), { isKnown: false, isVpn: true });
  });

  test('[caller-t134] finds the country and time zone of a public address', async () => {
    testMatch.like(await ipResolver.locate('8.8.8.8'), { country: 'US' });
    assert.equal(await ipResolver.locate('10.0.0.1'), undefined);
  });
});

describe('@CallerIp', () => {
  test('[caller-t135] writes the address, its kind and its location', async () => {
    ipResolver.settings.configure({ known: ['8.8.8.0/24'], geo: true });
    const { fields } = await enrich(CallerIp, { peer: '8.8.8.8' });
    testMatch.like(fields, { ip: '8.8.8.8', isKnownIp: true, isVpn: false, country: 'US' });
    assert.equal(typeof fields['timeZone'], 'string');
  });

  test('[caller-t136] never takes the address from the query, and skips the lookup with geo off', async () => {
    ipResolver.settings.configure({ geo: false });
    const { fields } = await enrich(CallerIp, {
      peer: '8.8.8.8',
      query: { '--x-forwarded-for': '1.1.1.1' },
    });
    testMatch.same(fields, { ip: '8.8.8.8', isKnownIp: false, isVpn: false });
    testMatch.same((await enrich(CallerIp, {})).fields, {});
  });

  test('[caller-t491] with the defaults no country and no time zone are looked up: CALLER_IP_GEO is off', async () => {
    config.load({ sources: [testTool.source({})] });
    let lookups = 0;
    const locate = ipResolver.locate.bind(ipResolver);
    ipResolver.locate = (ip) => {
      lookups += 1;
      return locate(ip);
    };
    try {
      const { fields } = await enrich(CallerIp, { peer: '8.8.8.8' });
      testMatch.same(fields, { ip: '8.8.8.8', isKnownIp: false, isVpn: false });
      assert.equal(lookups, 0);
    } finally {
      ipResolver.locate = locate;
    }
  });

  test('[caller-t219] a client X-Forwarded-For from an untrusted peer never changes the address, its kind or its place', async () => {
    // `ip` stands for what Express's `trust proxy` reports: the client's left-most entry.
    ipResolver.settings.configure({
      known: ['8.8.8.0/24'],
      forwardedHeaders: ['X-Forwarded-For', 'Forwarded'],
    });
    const seen: unknown[] = [];
    for (const spoofed of ['6.6.6.6', '1.1.1.1', '8.8.8.9']) {
      const { fields } = await enrich(CallerIp, {
        peer: '203.0.113.7',
        ip: spoofed,
        headers: { 'x-forwarded-for': spoofed, forwarded: `for=${spoofed}`, 'x-real-ip': spoofed },
      });
      seen.push([fields['ip'], fields['isKnownIp'], fields['country']]);
    }
    // `caller.ip` is what a rate limit `by: 'ip'` keys on: one counter, whatever the header says.
    const first = seen[0] as unknown[];
    testMatch.same(seen, [first, first, first]);
    assert.equal(first[0], '203.0.113.7');
    assert.equal(first[1], false);
    // Behind trusted proxies the same headers are believed.
    ipResolver.settings.configure({ trustedProxies: ['203.0.113.0/24'] });
    const { fields } = await enrich(CallerIp, {
      peer: '203.0.113.7',
      headers: { 'x-forwarded-for': '8.8.8.8', forwarded: 'for=8.8.8.8' },
    });
    testMatch.like(fields, { ip: '8.8.8.8', isKnownIp: true });
  });

  test('[caller-t220] without a peer there is no address, even with an ip the framework reported', async () => {
    const { fields } = await enrich(CallerIp, {
      ip: '8.8.8.8',
      headers: { 'x-forwarded-for': '8.8.8.8' },
    });
    testMatch.same(fields, {});
  });

  test('[caller-t222] a trusted proxy chain gives the right-most untrusted hop, never a left one the client wrote', async () => {
    ipResolver.settings.configure({ geo: false, trustedProxies: ['10.0.0.0/8'] });
    const { fields } = await enrich(CallerIp, {
      peer: '10.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6, 198.51.100.1, 10.0.0.3, 10.0.0.2' },
    });
    assert.equal(fields['ip'], '198.51.100.1');
    // A client that writes a trusted address on the left gains nothing.
    const { fields: spoof } = await enrich(CallerIp, {
      peer: '10.0.0.1',
      headers: { 'x-forwarded-for': '10.0.0.9, 198.51.100.1' },
    });
    assert.equal(spoof['ip'], '198.51.100.1');
  });

  test('[caller-t137] marks the address as personal data and re-exports proxy-addr', () => {
    assert.equal(caller.fields.find((f) => f.name === 'ip')?.rule.pii, true);
    assert.equal(proxyAddr.compile(['loopback'])('127.0.0.1', 0), true);
  });
});

describe('settings', () => {
  test('[caller-t138] loads with the defaults and takes CALLER_IP_* lists', () => {
    config.load({
      sources: [testTool.source({ CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/8;loopback' })],
    });
    testMatch.like(ipResolver.settings.current, {
      trustedProxies: ['10.0.0.0/8', 'loopback'],
      clientHeader: '',
      geo: false,
    });
    assert.equal(
      ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' }),
      '198.51.100.1',
    );
  });

  test('[caller-t139] a malformed list or forwarded header fails the load, not a call', () => {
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

describe('Forwarded (RFC 7239)', () => {
  test('[caller-t140] is read only when CALLER_IP_FORWARDED_HEADERS names it', () => {
    ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] });
    const headers = { forwarded: 'for=198.51.100.1' };
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '10.0.0.1');
    ipResolver.settings.configure({ forwardedHeaders: ['Forwarded'] });
    assert.equal(ipResolver.resolve('10.0.0.1', headers), '198.51.100.1');
    assert.equal(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' }), '10.0.0.1');
  });

  test('[caller-t141] takes the last untrusted hop of several elements and several headers', () => {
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

  test('[caller-t142] reads quoted IPv6 nodes with ports, and IPv4 mapped to IPv6 as IPv4', () => {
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

  test('[caller-t143] an unknown, obfuscated, missing or malformed node gives no address', () => {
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

  test('[caller-t144] a quote the client leaves open never swallows the element of its proxy', () => {
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      forwardedHeaders: ['Forwarded'],
    });
    const headers = { forwarded: 'for="1.1.1.1, for="198.51.100.1"' };
    assert.equal(ipResolver.resolve('127.0.0.1', headers), '198.51.100.1');
  });

  test('[caller-t145] with both headers read, they must agree, else the connection address is taken', () => {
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

  test('[caller-t146] a header it cannot read is a developer error; the list comes from the environment', () => {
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

  test('[caller-t147] a long header is read in linear time, with spaces around the node', () => {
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

describe('a stated time zone', () => {
  test('[caller-t291] the zone of the IP never replaces the one the caller stated in Timezone', async () => {
    ipResolver.settings.configure({ geo: true });
    const located = await enrich(CallerIp, { peer: '8.8.8.8' });
    assert.equal(typeof located.fields['timeZone'], 'string');
    assert.notEqual(located.fields['timeZone'], 'Asia/Tokyo');
    const { result } = await inCall({ peer: '8.8.8.8' }, async (ctx) => {
      // What @CallerLanguage writes for `Timezone: Asia/Tokyo`, before @CallerIp runs.
      caller.setAll({ timeZone: 'Asia/Tokyo', isTimeZoneStated: true });
      await registry.get(CallerIp).invoke(ctx, undefined);
      return { timeZone: caller.timeZone, ip: caller.ip, country: caller.country };
    });
    testMatch.like(result, {
      timeZone: 'Asia/Tokyo',
      ip: '8.8.8.8',
      country: located.fields['country'],
    });
  });
});

describe('IPv4 inside IPv6', () => {
  const forms = ['::ffff:192.0.2.1', '::192.0.2.1', '::ffff:0:192.0.2.1'];

  test('[caller-t317] caller.ip of a socket peer in each form is its IPv4 address; :: and ::1 stay', async () => {
    ipResolver.settings.configure({ geo: false });
    for (const peer of forms) {
      const { fields } = await enrich(CallerIp, { peer });
      assert.equal(fields['ip'], '192.0.2.1', peer);
    }
    assert.equal((await enrich(CallerIp, { peer: '::1' })).fields['ip'], '::1');
    assert.equal((await enrich(CallerIp, { peer: '::' })).fields['ip'], '::');
  });

  test('[caller-t318] behind a trusted proxy, each form of the hop, the peer and the list is the IPv4 address', async () => {
    ipResolver.settings.configure({ geo: false, trustedProxies: ['10.0.0.0/8'] });
    for (const hop of forms) {
      const { fields } = await enrich(CallerIp, {
        peer: '10.0.0.1',
        headers: { 'x-forwarded-for': hop },
      });
      assert.equal(fields['ip'], '192.0.2.1', hop);
    }
    // A trusted proxy in any form is trusted: its own hop is skipped, the client's taken.
    for (const proxy of ['::ffff:10.0.0.2', '::10.0.0.2', '::ffff:0:10.0.0.2']) {
      const { fields } = await enrich(CallerIp, {
        peer: proxy,
        headers: { 'x-forwarded-for': `198.51.100.1, ${proxy}` },
      });
      assert.equal(fields['ip'], '198.51.100.1', proxy);
    }
    // A list entry in a carrying form trusts the IPv4 peer, and the reverse.
    ipResolver.settings.configure({ trustedProxies: ['::10.0.0.0/104'] });
    assert.equal(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '::192.0.2.1' }), '192.0.2.1');
    ipResolver.settings.configure({ trustedProxies: ['::ffff:0:10.0.0.1'] });
    assert.equal(ipResolver.resolve('::10.0.0.1', { 'x-forwarded-for': '192.0.2.9' }), '192.0.2.9');
    // The client header and Forwarded take the same form.
    ipResolver.settings.configure({
      trustedProxies: ['loopback'],
      clientHeader: 'CF-Connecting-IP',
      forwardedHeaders: ['Forwarded'],
    });
    assert.equal(
      ipResolver.resolve('127.0.0.1', { 'cf-connecting-ip': '::192.0.2.1' }),
      '192.0.2.1',
    );
    ipResolver.settings.configure({ clientHeader: '' });
    assert.equal(
      ipResolver.resolve('::1', { forwarded: 'for="[::ffff:0:192.0.2.1]:4711"' }),
      '192.0.2.1',
    );
  });

  test('[caller-t319] the known and VPN lists and the location see each form as its IPv4 address', async () => {
    ipResolver.settings.configure({ known: ['192.0.2.0/24'], vpn: ['::198.51.100.0/120'] });
    for (const form of forms) {
      testMatch.same(ipResolver.classify(form), { isKnown: true, isVpn: false });
    }
    for (const form of ['198.51.100.5', '::198.51.100.5', '::ffff:0:198.51.100.5']) {
      testMatch.same(ipResolver.classify(form), { isKnown: false, isVpn: true });
    }
    for (const form of ['::8.8.8.8', '::ffff:0:8.8.8.8']) {
      testMatch.like(await ipResolver.locate(form), { country: 'US' });
    }
  });
});
