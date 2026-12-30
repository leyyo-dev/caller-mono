import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  callLanguage,
  config,
  ConfigLoadError,
  DeveloperError,
  logger,
  pipeline,
  propagation,
  registry,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { CallerAgent } from '@leyyo/caller-agent';
import { CallerIp, ipResolver } from '@leyyo/caller-ip';
import {
  callerGateway,
  CallerFromGateway,
  structuredFieldFormat,
  type CallerGatewayFields,
} from '@leyyo/caller-gateway';
import { enrich, inCall } from '../../../test/support.ts';

/** The fields of the example of the design. */
const EXAMPLE: Partial<CallerGatewayFields> = {
  language: 'tr',
  country: 'TR',
  timeZone: 'Europe/Istanbul',
  isVpn: false,
  deviceType: 'mobile',
  browser: 'Safari',
  browserVersion: '17.5',
  appName: 'sales-mobile',
  appVersion: '2.4.1',
  originHost: 'sales.leyyo.dev',
  originKind: 'known',
};

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

const HEADER =
  'language=tr, country=TR, time-zone="Europe/Istanbul", is-vpn=?0, device-type=mobile, ' +
  'browser=Safari, browser-version="17.5", app-name=sales-mobile, app-version="2.4.1", ' +
  'origin-host="sales.leyyo.dev", origin-kind=known';

/** The address of the gateway in front of the app, as the connection gives it. */
const GATEWAY = '10.0.12.5';

beforeEach(() => {
  callerGateway.settings.configure({ trustedProxies: ['10.0.12.0/24'] });
});

afterEach(() => {
  config.$testReset();
  logger.$testReset();
  pipeline.$testReset();
  callerGateway.$testReset();
  callerGateway.settings.$testReset();
  ipResolver.settings.$testReset();
});

describe('structuredFieldFormat', () => {
  test('[caller-t93] writes a dictionary with kebab-case keys, tokens bare where they fit', () => {
    assert.equal(structuredFieldFormat.format(EXAMPLE), HEADER);
    assert.equal(
      structuredFieldFormat.format({ isKnownIp: true, browser: 'Mobile Safari', os: 'Mac OS' }),
      'is-known-ip, browser="Mobile Safari", os="Mac OS"',
    );
  });

  test('[caller-t94] leaves out empty fields and texts that are not printable ASCII', () => {
    assert.equal(structuredFieldFormat.format({}), '');
    assert.equal(
      structuredFieldFormat.format({ language: '', deviceModel: 'Ğ-phone', cpu: 'arm64' }),
      'cpu=arm64',
    );
  });

  test('[caller-t95] reads what it writes, with escapes', () => {
    const fields: Partial<CallerGatewayFields> = {
      ...EXAMPLE,
      deviceModel: 'say "hi" \\ there',
      isKnownApp: true,
    };
    testMatch.same(structuredFieldFormat.parse(structuredFieldFormat.format(fields)), fields);
  });

  test('[caller-t515] carries the device id as device-id', () => {
    const deviceId = '5b0f0f0e-9f3a-4c51-8a52-3f8f3a1f2c77';
    const header = structuredFieldFormat.format({ deviceType: 'mobile', deviceId });
    assert.equal(header, `device-type=mobile, device-id="${deviceId}"`);
    testMatch.same(structuredFieldFormat.parse(header), { deviceType: 'mobile', deviceId });
  });

  test('[caller-t96] reads tokens and strings alike, ignores parameters and unknown keys', () => {
    testMatch.same(
      structuredFieldFormat.parse(
        'country="TR";x=1, is-vpn;y, future=(a b), size=12, raw=:AQID:, origin-kind=dev',
      ),
      { country: 'TR', isVpn: true, originKind: 'dev' },
    );
    testMatch.same(structuredFieldFormat.parse(''), {});
  });

  test('[caller-t97] gives numbers, lists, bytes, display strings and dates as no value, so the check refuses them', () => {
    testMatch.same(
      structuredFieldFormat.parse('app-version=2, os=(a), cpu=:AQ==:, browser=%"x", engine=@1'),
      {
        appVersion: undefined,
        os: undefined,
        cpu: undefined,
        browser: undefined,
        engine: undefined,
      },
    );
  });

  test('[caller-t98] throws a developer error for a value that is not a dictionary', () => {
    for (const broken of [
      'language=tr,',
      'Language=tr',
      'time-zone="Europe',
      'is-vpn=?2',
      'a="\\x"',
      'language=tr language=en',
    ]) {
      const error = testTool.errorOf(() => structuredFieldFormat.parse(broken));
      assert.ok(error instanceof DeveloperError, broken);
      assert.equal(error.code, 'leyyo.caller.gateway.malformed');
    }
  });
});

describe('callerGateway', () => {
  test('[caller-t99] reads the fields and leaves out values of the wrong type, with a warning', () => {
    const lines = logger.$testCapture();
    testMatch.same(
      callerGateway.read('country=TR, is-vpn="no", origin-kind=nowhere, app-version=2, cpu=x'),
      { country: 'TR', cpu: 'x' },
    );
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.level, 'warn');
    assert.equal(lines[0].message, 'the caller header of the gateway has values of the wrong type');
  });

  test('[caller-t100] a missing header gives no fields and a debug line, a broken one a warning', () => {
    config.load({ sources: [testTool.source({ LOG_LEVEL: 'debug' })] });
    const lines = logger.$testCapture();
    testMatch.same(callerGateway.read(undefined), {});
    testMatch.same(callerGateway.read('language='), {});
    testMatch.same(
      lines.map((l) => `${l.level} ${l.message}`),
      [
        'debug the call has no caller header of the gateway',
        'warn the caller header of the gateway cannot be read',
      ],
    );
  });

  test('[caller-t101] reads and writes through the format given in code', () => {
    callerGateway.useFormat({
      parse: (value) => JSON.parse(value) as Record<string, unknown>,
      format: (fields) => JSON.stringify(fields),
    });
    testMatch.same(callerGateway.read('{"country":"TR","isVpn":1}'), { country: 'TR' });
  });

  test('[caller-t102] writes the header of the current caller over any the client sent', async () => {
    const { result } = await inCall({}, () => {
      for (const [name, value] of Object.entries(EXAMPLE)) {
        caller.set(name as keyof CallerGatewayFields, value);
      }
      caller.set('ip', '203.0.113.7');
      caller.set('userId', 'user-1');
      const headers: Record<string, string> = { CALLER: 'language=en', accept: '*/*' };
      callerGateway.write(headers);
      return headers;
    });
    testMatch.same(result, { accept: '*/*', Caller: HEADER });
  });

  test('[caller-t103] only removes the header when the caller has no fields; the name is a setting', async () => {
    config.load({ sources: [testTool.source({ CALLER_GATEWAY_HEADER: 'X-Caller' })] });
    const { result } = await inCall({}, () => {
      const headers: Record<string, string> = { 'x-caller': 'language=en' };
      callerGateway.write(headers);
      return [headers, callerGateway.header()];
    });
    testMatch.same(result, [{}, undefined]);
  });

  test('[caller-t104] refuses a header name that is not a token', () => {
    const error = testTool.errorOf(() =>
      config.load({ sources: [testTool.source({ CALLER_GATEWAY_HEADER: 'Caller Info' })] }),
    );
    assert.ok(error instanceof ConfigLoadError);
    const thrown = testTool.errorOf(() => {
      callerGateway.settings.configure({ header: 'a b' });
    });
    assert.ok(thrown instanceof DeveloperError);
    assert.equal(thrown.code, 'leyyo.caller.gateway.invalid-header');
  });
});

describe('@CallerFromGateway', () => {
  test('[caller-t105] writes the fields of the header and the language of the call', async () => {
    const { result } = await inCall({ headers: { caller: HEADER }, peer: GATEWAY }, async (ctx) => {
      await registry.get(CallerFromGateway).invoke(ctx, undefined);
      return [caller.country, caller.isVpn, caller.originKind, caller.locale, callLanguage.value];
    });
    testMatch.same(result, ['TR', false, 'known', 'tr', 'tr']);
  });

  test('[caller-t106] the agent enricher reads nothing and the IP enricher only the address, whatever their place in the pipeline', async () => {
    pipeline.use(registry.get(CallerAgent)).use(registry.get(CallerFromGateway));
    ipResolver.settings.configure({ geo: false, vpn: ['203.0.113.0/24'] });
    callerGateway.settings.configure({ trustedProxies: ['203.0.113.0/24'] });
    const { result } = await inCall(
      {
        headers: { caller: 'country=TR, is-vpn=?0', 'user-agent': IPHONE },
        peer: '203.0.113.7',
      },
      async (ctx) => {
        await registry.get(CallerAgent).invoke(ctx, undefined);
        await registry.get(CallerIp).invoke(ctx, undefined);
        await registry.get(CallerFromGateway).invoke(ctx, undefined);
        return [caller.deviceModel, caller.ip, caller.isVpn, caller.country];
      },
    );
    testMatch.same(result, [undefined, '203.0.113.7', false, 'TR']);
  });

  test('[caller-t107] on a route it turns the header enrichers off after it in the call', async () => {
    const { result } = await inCall(
      { headers: { caller: 'cpu=arm64', 'user-agent': IPHONE }, peer: GATEWAY },
      async (ctx) => {
        await registry.get(CallerFromGateway).invoke(ctx, undefined);
        await registry.get(CallerAgent).invoke(ctx, undefined);
        return [caller.cpu, caller.deviceModel];
      },
    );
    testMatch.same(result, ['arm64', undefined]);
  });

  test('[caller-t108] CALLER_GATEWAY=off reads nothing and lets the header enrichers read again', async () => {
    config.load({ sources: [testTool.source({ CALLER_GATEWAY: 'off' })] });
    pipeline.use(registry.get(CallerFromGateway));
    const { result } = await inCall(
      { headers: { caller: 'cpu=arm64', 'user-agent': IPHONE }, peer: GATEWAY },
      async (ctx) => {
        await registry.get(CallerFromGateway).invoke(ctx, undefined);
        await registry.get(CallerAgent).invoke(ctx, undefined);
        return [caller.cpu, caller.deviceModel];
      },
    );
    testMatch.same(result, [undefined, 'iPhone']);
  });

  test('[caller-t109] never takes the header from the query, and a call without it goes on', async () => {
    config.load({ sources: [testTool.source({ LOG_LEVEL: 'debug' })] });
    const lines = logger.$testCapture();
    const { fields } = await enrich(CallerFromGateway, {
      query: { '--caller': 'country=TR' },
      peer: GATEWAY,
    });
    testMatch.same(fields, {});
    assert.equal(lines[0]?.level, 'debug');
    assert.equal(lines[0].message, 'the call has no caller header of the gateway');
  });

  test('[caller-t110] a language the policy refuses is left out, the other fields stay', async () => {
    const { fields } = await enrich(CallerFromGateway, {
      headers: { caller: 'language="12", country=TR' },
      peer: GATEWAY,
    });
    testMatch.same(fields, { country: 'TR' });
  });
});

describe('baggage', () => {
  test('[caller-t111] the fields from the gateway travel on in baggage, the address does not', async () => {
    const { result } = await inCall(
      { headers: { caller: 'country=TR, app-name=sales-mobile' }, peer: GATEWAY },
      async (ctx) => {
        await registry.get(CallerFromGateway).invoke(ctx, undefined);
        caller.set('ip', '203.0.113.7');
        const headers: Record<string, string> = {};
        propagation.toHeaders(headers);
        return headers['baggage'] ?? '';
      },
    );
    assert.ok(result.includes('leyyo.caller.Caller.country=%22TR%22'), result);
    assert.ok(result.includes('leyyo.caller.Caller.appName=%22sales-mobile%22'), result);
    assert.ok(!result.includes('leyyo.caller.Caller.ip'), result);
  });
});

describe('trusted gateways', () => {
  test('[caller-t112] a header from a peer outside CALLER_GATEWAY_TRUSTED_PROXIES is ignored, with a warning', async () => {
    const lines = logger.$testCapture();
    const { fields } = await enrich(CallerFromGateway, {
      headers: { caller: 'country=TR, is-known-ip, origin-kind=known' },
      peer: '198.51.100.9',
    });
    testMatch.same(fields, {});
    const warning = lines.find((l) => l.level === 'warn');
    assert.equal(
      warning?.message,
      'the caller header of a peer that is not a trusted gateway is ignored',
    );
  });

  test('[caller-t345] the ignored header of an untrusted peer is warned about at most once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // Past the minute of any warning an earlier test gave.
      vi.setSystemTime(Date.now() + 120_000);
      const lines = logger.$testCapture();
      const untrusted = { headers: { caller: 'country=TR' }, peer: '198.51.100.9' };
      for (let index = 0; index < 3; index++) {
        testMatch.same((await enrich(CallerFromGateway, untrusted)).fields, {});
      }
      const warned = (): typeof lines =>
        lines.filter(
          (l) =>
            l.message === 'the caller header of a peer that is not a trusted gateway is ignored',
        );
      assert.equal(warned().length, 1);
      vi.setSystemTime(Date.now() + 61_000);
      await enrich(CallerFromGateway, untrusted);
      assert.equal(warned().length, 2);
      testMatch.like(warned()[1]?.fields, { ignoredSince: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  test('[caller-t113] without a trusted list, or without a peer, the header is never believed', async () => {
    callerGateway.settings.configure({ trustedProxies: [] });
    const { fields } = await enrich(CallerFromGateway, {
      headers: { caller: 'country=TR' },
      peer: GATEWAY,
    });
    testMatch.same(fields, {});
    callerGateway.settings.configure({ trustedProxies: ['10.0.12.0/24'] });
    const { fields: noPeer } = await enrich(CallerFromGateway, {
      headers: { caller: 'country=TR' },
    });
    testMatch.same(noPeer, {});
    assert.equal(callerGateway.isTrusted('::ffff:10.0.12.5'), true);
    assert.equal(callerGateway.isTrusted('not an address'), false);
  });

  test('[caller-t321] a trusted gateway in any IPv4-in-IPv6 form is trusted; :: and ::1 are not IPv4', () => {
    callerGateway.settings.configure({ trustedProxies: ['10.0.12.0/24'] });
    for (const peer of ['10.0.12.5', '::ffff:10.0.12.5', '::10.0.12.5', '::ffff:0:10.0.12.5']) {
      assert.equal(callerGateway.isTrusted(peer), true, peer);
    }
    assert.equal(callerGateway.isTrusted('::ffff:0:10.0.13.5'), false);
    // A list entry in a carrying form trusts the IPv4 peer.
    callerGateway.settings.configure({ trustedProxies: ['::10.0.12.0/120'] });
    assert.equal(callerGateway.isTrusted('10.0.12.5'), true);
    assert.equal(callerGateway.isTrusted('::ffff:0:10.0.12.6'), true);
    callerGateway.settings.configure({ trustedProxies: ['0.0.0.1'] });
    assert.equal(callerGateway.isTrusted('::1'), false);
  });

  test('[caller-t221] a forged Caller header from an untrusted peer is refused, whatever it claims to come through', async () => {
    // `ip` stands for what Express's `trust proxy` reports from the client's own X-Forwarded-For.
    const { fields } = await enrich(CallerFromGateway, {
      headers: {
        caller: 'is-known-ip, origin-kind=known, app-name=admin',
        'x-forwarded-for': GATEWAY,
        forwarded: `for=${GATEWAY}`,
      },
      ip: GATEWAY,
      peer: '198.51.100.9',
    });
    testMatch.same(fields, {});
    const { fields: trusted } = await enrich(CallerFromGateway, {
      headers: { caller: 'app-name=admin' },
      peer: GATEWAY,
    });
    testMatch.like(trusted, { appName: 'admin' });
  });

  test('[caller-t114] a call from an untrusted peer lets the header enrichers and the address lists read again', async () => {
    pipeline.use(registry.get(CallerFromGateway));
    ipResolver.settings.configure({ geo: false, vpn: ['198.51.100.0/24'] });
    const { result } = await inCall(
      {
        headers: { caller: 'is-vpn=?0, cpu=arm64', 'user-agent': IPHONE },
        peer: '198.51.100.9',
      },
      async (ctx) => {
        await registry.get(CallerFromGateway).invoke(ctx, undefined);
        await registry.get(CallerAgent).invoke(ctx, undefined);
        await registry.get(CallerIp).invoke(ctx, undefined);
        return [caller.cpu, caller.deviceModel, caller.isVpn];
      },
    );
    testMatch.same(result, [undefined, 'iPhone', true]);
  });

  test('[caller-t115] a malformed trusted list fails the load and configure', () => {
    const error = testTool.errorOf(() =>
      config.load({
        sources: [testTool.source({ CALLER_GATEWAY_TRUSTED_PROXIES: '10.0.0.0/99' })],
      }),
    );
    assert.ok(error instanceof ConfigLoadError);
    const thrown = testTool.errorOf(() => {
      callerGateway.settings.configure({ trustedProxies: ['not an address'] });
    });
    assert.ok(thrown instanceof DeveloperError);
    assert.equal(thrown.code, 'leyyo.caller.gateway.invalid-address');
  });
});
