import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  config,
  ConfigLoadError,
  DeveloperError,
  logger,
  registry,
  TooManyRequestsError,
} from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { RateLimit, rateLimiter, type RateLimitOptions } from '@leyyo/caller-limit';
import { inCall } from '../../../test/support.ts';

/**
 * One call through the middleware from `ip` (and `userId`), in a call of the kind (`http`, or `ws`
 * without an HTTP answer); answers its headers or its error.
 */
async function call(
  options: RateLimitOptions | undefined,
  fields: { ip?: string; userId?: string } = { ip: '10.0.0.1' },
  kind = 'http',
): Promise<{ headers: Record<string, string>; error?: unknown; ms: number }> {
  const started = Date.now();
  const { result, answer } = await inCall(
    {},
    async (ctx): Promise<{ error?: unknown }> => {
      caller.setAll(fields);
      const error = await testTool.rejectionOf(() => registry.get(RateLimit).invoke(ctx, options));
      return error === undefined ? {} : { error };
    },
    kind,
  );
  return { headers: answer.headers, ...result, ms: Date.now() - started };
}

afterEach(() => {
  vi.useRealTimers();
  logger.$testReset();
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

  it('[1.1.2] callers are counted apart; with anonymous shared, unknown callers share one counter', async () => {
    const options = { points: 1, windowMs: 60_000, anonymous: 'shared' as const };
    expect((await call(options, { ip: '10.0.0.1' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.2' })).error).toBeUndefined();
    expect((await call(options, {})).error).toBeUndefined();
    expect((await call(options, {})).error).toBeInstanceOf(TooManyRequestsError);
  });

  it('[1.1.3] by user counts the user; the settings give the app-wide limits', async () => {
    config.load({
      sources: [testTool.source({ CALLER_LIMIT_POINTS: '1', CALLER_LIMIT_BY: 'user' })],
    });
    expect((await call(undefined, { userId: 'u1' })).error).toBeUndefined();
    expect((await call(undefined, { userId: 'u1' })).error).toBeInstanceOf(TooManyRequestsError);
    expect((await call(undefined, { userId: 'u2' })).error).toBeUndefined();
  });

  it('[1.1.4] delayAfter slows the calls after it; CALLER_LIMIT=off lets every call pass', async () => {
    const options = { points: 10, windowMs: 60_000, delayAfter: 1, delayMs: 40 };
    await call(options);
    expect((await call(options)).ms).toBeGreaterThanOrEqual(35);
    config.load({ sources: [testTool.source({ CALLER_LIMIT: 'off' })] });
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

  it('[1.1.6] by user with anonymous shared, the anonymous calls of a login route are counted together', async () => {
    const options = {
      points: 2,
      windowMs: 60_000,
      by: 'user' as const,
      anonymous: 'shared' as const,
    };
    expect((await call(options, { ip: '10.0.0.1' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.2' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.3' })).error).toBeInstanceOf(TooManyRequestsError);
    expect((await call(options, { userId: 'u1' })).error).toBeUndefined();
  });

  it('[1.1.7] a route without points counts in its own bucket, not in the app one', async () => {
    config.load({ sources: [testTool.source({ CALLER_LIMIT_POINTS: '1' })] });
    // The limiter of every call (no options) and the route's (@RateLimit() gives {}).
    expect((await call(undefined)).error).toBeUndefined();
    expect((await call({})).error).toBeUndefined();
    expect((await call({ by: 'ip' })).error).toBeInstanceOf(TooManyRequestsError);
    expect((await call(undefined)).error).toBeInstanceOf(TooManyRequestsError);
  });

  it('[1.1.8] windows of one bucket keep their own counters in Redis', async () => {
    const counts = new Map<string, number>();
    rateLimiter.useRedis({
      client: {
        status: 'ready',
        defineCommand: () => undefined,
        rlflxIncr: ([key, points]: string[]): Promise<[number, number]> => {
          const count = (counts.get(key ?? '') ?? 0) + Number(points);
          counts.set(key ?? '', count);
          return Promise.resolve([count, 60_000]);
        },
      },
    });
    expect((await call({ bucket: 'b', points: 1, windowMs: 60_000 })).error).toBeUndefined();
    expect((await call({ bucket: 'b', points: 1, windowMs: 120_000 })).error).toBeUndefined();
    expect((await call({ bucket: 'b', points: 1, windowMs: 60_000 })).error).toBeInstanceOf(
      TooManyRequestsError,
    );
    expect(counts.size).toBe(2);
  });

  it('[1.1.9] an unknown CALLER_LIMIT_BY fails the load and configure', () => {
    expect(() => config.load({ sources: [testTool.source({ CALLER_LIMIT_BY: 'usr' })] })).toThrow(
      ConfigLoadError,
    );
    expect(() => {
      rateLimiter.settings.configure({ by: 'usr' as never });
    }).toThrow(DeveloperError);
    expect(() => {
      rateLimiter.settings.configure({ by: 'usr' as never });
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.limit.unknown-by' }));
  });

  it('[1.1.10] by default an unknown caller is counted by its IP, never in a counter shared by all', async () => {
    const options = { points: 1, windowMs: 60_000, by: 'user' as const };
    expect((await call(options, { ip: '10.0.0.1' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.2' })).error).toBeUndefined();
    expect((await call(options, { ip: '10.0.0.1' })).error).toBeInstanceOf(TooManyRequestsError);
    expect((await call(options, { userId: 'u1' })).error).toBeUndefined();
  });

  it('[1.1.11] a caller without any key passes uncounted, warned at most once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const lines = logger.$testCapture();
    const options = { points: 1, windowMs: 60_000 };
    for (let index = 0; index < 5; index++) {
      expect((await call(options, {})).error).toBeUndefined();
    }
    // One caller with an IP is not limited by the unknown ones.
    expect((await call(options, { ip: '10.0.0.7' })).error).toBeUndefined();
    const warned = (): number =>
      lines.filter((l) => l.message === 'rate limit skipped for callers that cannot be told apart')
        .length;
    expect(warned()).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    await call(options, {});
    expect(warned()).toBe(2);
    expect(lines.at(-1)?.fields).toMatchObject({ skipped: 5 });
    rateLimiter.settings.configure({ anonymous: 'skip' });
    expect(
      (await call({ points: 1, windowMs: 60_000, by: 'user' }, { ip: '10.0.0.8' })).error,
    ).toBeUndefined();
    expect(
      (await call({ points: 1, windowMs: 60_000, by: 'user' }, { ip: '10.0.0.8' })).error,
    ).toBeUndefined();
  });

  it('[1.1.12] CALLER_LIMIT_ANONYMOUS=shared counts unknown callers together; an unknown value fails', async () => {
    config.load({
      sources: [testTool.source({ CALLER_LIMIT_POINTS: '1', CALLER_LIMIT_ANONYMOUS: 'shared' })],
    });
    expect((await call(undefined, {})).error).toBeUndefined();
    expect((await call(undefined, {})).error).toBeInstanceOf(TooManyRequestsError);
    config.$testReset();
    expect(() =>
      config.load({ sources: [testTool.source({ CALLER_LIMIT_ANONYMOUS: 'all' })] }),
    ).toThrow(ConfigLoadError);
    expect(() => {
      rateLimiter.settings.configure({ anonymous: 'all' as never });
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.limit.unknown-anonymous' }));
  });
});
