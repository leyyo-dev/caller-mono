import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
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

describe('[1.1] agentParser', () => {
  it('[1.1.1] reads browser, OS, device and engine', () => {
    expect(agentParser.parse(IPHONE)).toMatchObject({
      browser: 'Mobile Safari',
      os: 'iOS',
      osVersion: '17.5',
      deviceType: 'mobile',
      deviceVendor: 'Apple',
      deviceModel: 'iPhone',
      engine: 'WebKit',
    });
  });

  it('[1.1.2] a desktop has no device type; the CPU comes when the agent says it', () => {
    expect(agentParser.parse(DESKTOP)).toMatchObject({
      browser: 'Chrome',
      browserVersion: '130.0.0.0',
      os: 'Linux',
      deviceType: undefined,
      engine: 'Blink',
      cpu: 'amd64',
    });
  });

  it('[1.1.3] gives the same result again from its cache', () => {
    expect(agentParser.parse(IPHONE)).toBe(agentParser.parse(IPHONE));
  });
});

describe('[1.2] @CallerAgent', () => {
  it('[1.2.1] writes the fields the agent says', async () => {
    const { fields } = await enrich(CallerAgent, { headers: { 'user-agent': IPHONE } });
    expect(fields).toMatchObject({ browser: 'Mobile Safari', deviceType: 'mobile', os: 'iOS' });
    expect(fields).not.toHaveProperty('cpu');
  });

  it('[1.2.2] writes nothing without the header or when CALLER_AGENT=off', async () => {
    expect((await enrich(CallerAgent, {})).fields).toEqual({});
    config.load({ sources: [testTool.source({ CALLER_AGENT: 'off' })] });
    expect((await enrich(CallerAgent, { headers: { 'user-agent': IPHONE } })).fields).toEqual({});
  });

  it('[1.2.3] re-exports the parser of the library', () => {
    expect(new UAParser(DESKTOP).getBrowser().name).toBe('Chrome');
  });
});
