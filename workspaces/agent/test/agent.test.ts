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

  test('[caller-t36] re-exports the parser of the library', () => {
    assert.equal(new UAParser(DESKTOP).getBrowser().name, 'Chrome');
  });
});
