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
import { CallerIp, ipResolver, proxyAddr } from '@leyyo/caller-ip';

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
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
    ipResolver.settings.configure({ trustedProxies: ['not-an-ip'] });
    expect(() => ipResolver.resolve('10.0.0.1', {})).toThrow(
      expect.objectContaining({ code: 'leyyo.caller.ip.invalid-address' }),
    );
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
    config.load({ sources: [source({ CALLER_IP_TRUSTED_PROXIES: '10.0.0.0/8;loopback' })] });
    expect(ipResolver.settings.current).toMatchObject({
      trustedProxies: ['10.0.0.0/8', 'loopback'],
      clientHeader: '',
      geo: true,
    });
    expect(ipResolver.resolve('10.0.0.1', { 'x-forwarded-for': '198.51.100.1' })).toBe(
      '198.51.100.1',
    );
  });
});
