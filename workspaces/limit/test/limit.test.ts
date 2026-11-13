import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  HandlerContext,
  registry,
  TooManyRequestsError,
  type ConfigSource,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';
import { RateLimit, rateLimiter, type RateLimitOptions } from '@leyyo/caller-limit';

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
}

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

const REQUEST: HttpRequest = {
  method: 'GET',
  path: '/',
  params: {},
  query: {},
  headers: {},
  body: undefined,
  files: {},
};

/**
 * One call through the middleware from `ip` (and `userId`), in a call of the kind (`http`, or `ws`
 * without an HTTP answer); answers its headers or its error.
 */
async function call(
  options: RateLimitOptions | undefined,
  fields: { ip?: string; userId?: string } = { ip: '10.0.0.1' },
  kind = 'http',
): Promise<{ headers: Record<string, string>; error?: unknown; ms: number }> {
  const headers: Record<string, string> = {};
  const started = Date.now();
  return asl.run(kind, async () => {
    const ctx = new HandlerContext({ context: kind, host: Probe, member: 'probe', raw: undefined });
    ctx.setLocal(CALL_REQUEST, REQUEST);
    if (kind === 'http') {
      ctx.setLocal(HTTP_REQUEST, REQUEST);
      ctx.setLocal(HTTP_RESPONSE, {
        setStatus: () => undefined,
        setHeader: (name, value) => {
          headers[name] = value;
        },
        setContentType: () => undefined,
        setCookie: () => undefined,
      });
    }
    caller.setAll(fields);
    try {
      await registry.get(RateLimit).invoke(ctx, options);
      return { headers, ms: Date.now() - started };
    } catch (e) {
      return { headers, error: e, ms: Date.now() - started };
    }
  });
}

afterEach(() => {
  config.$testReset();
  rateLimiter.settings.$testReset();
  rateLimiter.$testReset();
});

describe('[1.1] limits', () => {
  it('[1.1.1] counts the calls of a caller, writes the headers, refuses the one over with 429', async () => {
    const options = { points: 2, windowMs: 60_000 };
    expect((await call(options)).headers).toMatchObject({
      'RateLimit-Limit': '2',
      'RateLimit-Remaining': '1',
    });
    await call(options);
    const over = await call(options);
    expect(over.error).toBeInstanceOf(TooManyRequestsError);
    expect((over.error as TooManyRequestsError).params['retryAfterSeconds']).toBeGreaterThan(0);
    expect(over.headers['Retry-After']).toBeDefined();
    expect(over.headers['RateLimit-Remaining']).toBe('0');
  });

  it('[1.1.2] callers are counted apart; a caller that cannot be told apart is not counted', async () => {
    const options = { points: 1, windowMs: 60_000 };
    expect((await call(options, { ip: '10.0.0.1' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.2' })).error).toBeUndefined();
    expect((await call(options, {})).error).toBeUndefined();
    expect((await call(options, {})).error).toBeUndefined();
  });

  it('[1.1.3] by user counts the user; the settings give the app-wide limits', async () => {
    config.load({ sources: [source({ CALLER_LIMIT_POINTS: '1', CALLER_LIMIT_BY: 'user' })] });
    expect((await call(undefined, { userId: 'u1' })).error).toBeUndefined();
    expect((await call(undefined, { userId: 'u1' })).error).toBeInstanceOf(TooManyRequestsError);
    expect((await call(undefined, { userId: 'u2' })).error).toBeUndefined();
  });

  it('[1.1.4] delayAfter slows the calls after it; CALLER_LIMIT=off lets every call pass', async () => {
    const options = { points: 10, windowMs: 60_000, delayAfter: 1, delayMs: 40 };
    await call(options);
    expect((await call(options)).ms).toBeGreaterThanOrEqual(35);
    config.load({ sources: [source({ CALLER_LIMIT: 'off' })] });
    const off = { points: 1, windowMs: 60_000 };
    await call(off);
    expect((await call(off)).error).toBeUndefined();
  });
  it('[1.1.5] counts WebSocket messages too; the error carries the wait without a header', async () => {
    const options = { points: 1, windowMs: 60_000 };
    expect((await call(options, { ip: '10.0.0.9' }, 'ws')).error).toBeUndefined();
    const over = await call(options, { ip: '10.0.0.9' }, 'ws');
    expect(over.error).toBeInstanceOf(TooManyRequestsError);
    expect((over.error as TooManyRequestsError).params['retryAfterSeconds']).toBeGreaterThan(0);
    expect(over.headers).toEqual({});
  });
});
