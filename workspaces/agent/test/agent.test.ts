import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { agentParser, CallerAgent, UAParser } from '@leyyo/caller-agent';
import { enrich } from '../../../test/support.ts';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const DESKTOP =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

afterEach(() => {
  config.$testReset();
  agentParser.settings.$testReset();
});

describe('agentParser', () => {
  test('[caller-t31] reads browser, OS, device and engine', () => {
    testMatch.like(agentParser.parse(IPHONE), {
      browser: 'Mobile Safari',
      os: 'iOS',
      osVersion: '17.5',
      deviceType: 'mobile',
      deviceVendor: 'Apple',
      deviceModel: 'iPhone',
      engine: 'WebKit',
    });
  });

  test('[caller-t32] a desktop has no device type; the CPU comes when the agent says it', () => {
    testMatch.like(agentParser.parse(DESKTOP), {
      browser: 'Chrome',
      browserVersion: '130.0.0.0',
      os: 'Linux',
      deviceType: undefined,
      engine: 'Blink',
      cpu: 'amd64',
    });
  });

  test('[caller-t33] gives the same result again from its cache', () => {
    assert.equal(agentParser.parse(IPHONE), agentParser.parse(IPHONE));
  });
});

describe('@CallerAgent', () => {
  test('[caller-t34] writes the fields the agent says', async () => {
    const { fields } = await enrich(CallerAgent, { headers: { 'user-agent': IPHONE } });
    testMatch.like(fields, { browser: 'Mobile Safari', deviceType: 'mobile', os: 'iOS' });
    assert.ok(!('cpu' in fields));
  });

  test('[caller-t35] writes nothing without the header or when CALLER_AGENT=off', async () => {
    testMatch.same((await enrich(CallerAgent, {})).fields, {});
    config.load({ sources: [testTool.source({ CALLER_AGENT: 'off' })] });
    testMatch.same((await enrich(CallerAgent, { headers: { 'user-agent': IPHONE } })).fields, {});
  });

  test('[caller-t514] takes a UUID of Device-Id as the device id, in lower case, also without User-Agent; anything else is left out', async () => {
    const id = '5B0F0F0E-9F3A-4C51-8A52-3F8F3A1F2C77';
    const idOf = async (value: string): Promise<unknown> =>
      (await enrich(CallerAgent, { headers: { 'device-id': value } })).fields['deviceId'];
    assert.equal(await idOf(id), id.toLowerCase());
    for (const wrong of ['+90 555 000 00 00', `${id}0`, id.replaceAll('-', ''), '']) {
      assert.equal(await idOf(wrong), undefined);
    }
    agentParser.settings.configure({ deviceHeader: '' });
    assert.equal(await idOf(id), undefined);
  });

  test('[caller-t36] re-exports the parser of the library', () => {
    assert.equal(new UAParser(DESKTOP).getBrowser().name, 'Chrome');
  });
});

describe('User-Agent Client Hints', () => {
  const REDUCED_EDGE =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const REDUCED_ANDROID =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  test('[caller-t285] the significant brand and the platform of the hints win over the agent', () => {
    const info = agentParser.parse(DESKTOP, {
      brands: '"Not?A_Brand";v="99", "Chromium";v="130", "Microsoft Edge";v="130"',
      platform: '"macOS"',
      mobile: '?0',
    });
    testMatch.like(info, {
      browser: 'Edge',
      browserVersion: '130',
      os: 'Mac OS',
      osVersion: undefined,
      deviceType: undefined,
      engine: 'Blink',
    });
    // The agent's longer version stays when its major is the hint's.
    testMatch.like(
      agentParser.parse(REDUCED_EDGE, {
        brands: '"Microsoft Edge";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        platform: '"Windows"',
      }),
      { browser: 'Edge', browserVersion: '131.0.0.0', os: 'Windows', osVersion: '10' },
    );
    // Only Chromium and GREASE: Chromium.
    testMatch.like(agentParser.parse('', { brands: '"Chromium";v="129", "Not A(Brand";v="8"' }), {
      browser: 'Chromium',
      browserVersion: '129',
    });
  });

  test('[caller-t286] ?1 makes a reduced Android agent mobile; malformed hints and Unknown change nothing', () => {
    testMatch.like(agentParser.parse(REDUCED_ANDROID, { mobile: '?1', platform: '"Android"' }), {
      os: 'Android',
      osVersion: '10',
      deviceType: 'mobile',
    });
    const plain = agentParser.parse(DESKTOP);
    testMatch.like(
      agentParser.parse(DESKTOP, {
        brands: 'Chrome; v=130',
        platform: '"Unknown"',
        mobile: 'yes',
      }),
      { browser: plain.browser, browserVersion: plain.browserVersion, os: plain.os },
    );
    testMatch.like(agentParser.parse(DESKTOP, { brands: `"${'x'.repeat(600)}";v="1"` }), {
      browser: 'Chrome',
    });
  });

  test('[caller-t287] @CallerAgent reads the hints, also without User-Agent; CALLER_AGENT_HAS_CLIENT_HINTS=false ignores them', async () => {
    const headers = {
      'user-agent': DESKTOP,
      'sec-ch-ua': '"Google Chrome";v="130", "Chromium";v="130", "Not?A_Brand";v="99"',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-mobile': '?0',
    };
    testMatch.like((await enrich(CallerAgent, { headers })).fields, {
      browser: 'Chrome',
      browserVersion: '130.0.0.0',
      os: 'Windows',
    });
    const hintsOnly = Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== 'user-agent'),
    );
    testMatch.like((await enrich(CallerAgent, { headers: hintsOnly })).fields, {
      browser: 'Chrome',
      browserVersion: '130',
      os: 'Windows',
    });
    config.load({ sources: [testTool.source({ CALLER_AGENT_HAS_CLIENT_HINTS: 'false' })] });
    testMatch.like((await enrich(CallerAgent, { headers })).fields, { os: 'Linux' });
    testMatch.same((await enrich(CallerAgent, { headers: hintsOnly })).fields, {});
  });
});
