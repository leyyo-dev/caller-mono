import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  HandlerContext,
  registry,
  type ConfigSource,
  type DecoratorFactory,
  type MiddlewareDef,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';
import { agentParser, CallerAgent, UAParser } from '@leyyo/caller-agent';

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
}

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

function request(given: Partial<HttpRequest>): HttpRequest {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: {},
    body: undefined,
    files: {},
    ...given,
  };
}

/** Runs a caller middleware in an HTTP call; returns the caller fields it set and the answer headers. */
async function enrich(
  middleware: DecoratorFactory<MiddlewareDef<undefined, 'enricher'>>,
  given: Partial<HttpRequest>,
): Promise<{ fields: Record<string, unknown>; answer: Record<string, string> }> {
  const answer: Record<string, string> = {};
  const fields = await asl.run('http', async () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    ctx.set(HTTP_REQUEST, request(given));
    ctx.setLocal(CALL_REQUEST, request(given));
    ctx.set(HTTP_RESPONSE, {
      setStatus: () => undefined,
      setHeader: (name, value) => {
        answer[name] = value;
      },
      setContentType: () => undefined,
      setCookie: () => undefined,
    });
    await registry.get(middleware).invoke(ctx, undefined);
    const values = caller as unknown as Record<string, unknown>;
    return Object.fromEntries(
      caller.fields
        .map((f): [string, unknown] => [f.name, values[f.name]])
        .filter(([, value]) => value !== undefined),
    );
  });
  return { fields, answer };
}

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
    config.load({ sources: [source({ CALLER_AGENT: 'off' })] });
    expect((await enrich(CallerAgent, { headers: { 'user-agent': IPHONE } })).fields).toEqual({});
  });

  it('[1.2.3] re-exports the parser of the library', () => {
    expect(new UAParser(DESKTOP).getBrowser().name).toBe('Chrome');
  });
});
