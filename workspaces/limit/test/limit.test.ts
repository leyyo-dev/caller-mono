import { afterEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  config,
  ConfigLoadError,
  DeveloperError,
  errorHeaders,
  logger,
  registry,
  TooManyRequestsError,
} from '@leyyo/core';
import { httpAnswerHeaders } from '@leyyo/common-http';
import { testMatch, testTool } from '@leyyo/core/testing';
import { caller } from '@leyyo/caller';
import { CallerIp, ipResolver } from '@leyyo/caller-ip';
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
  ipResolver.settings.$testReset();
});

describe('limits', () => {
  test('[caller-t159] counts the calls of a caller, writes the headers, refuses the one over with 429', async () => {
    const options = { points: 2, windowMs: 60_000 };
    testMatch.like((await call(options)).headers, {
      'RateLimit-Policy': '"route";q=2;w=60',
      RateLimit: testMatch.text(/^"route";a=1;w=\d+$/),
    });
    await call(options);
    const over = await call(options);
    assert.ok(over.error instanceof TooManyRequestsError);
    assert.ok(Number(over.error.params['retryAfterSeconds']) > 0);
    assert.notEqual(over.headers['Retry-After'], undefined);
    assert.match(over.headers['RateLimit'] ?? '', /;a=0;/);
  });

  test('[caller-t160] callers are counted apart; with anonymous shared, unknown callers share one counter', async () => {
    const options = { points: 1, windowMs: 60_000, anonymous: 'shared' as const };
    assert.equal((await call(options, { ip: '10.0.0.1' })).error, undefined);
    assert.equal((await call(options, { ip: '10.0.0.2' })).error, undefined);
    assert.equal((await call(options, {})).error, undefined);
    assert.ok((await call(options, {})).error instanceof TooManyRequestsError);
  });

  test('[caller-t161] by user counts the user; the settings give the app-wide limits', async () => {
    config.load({
      sources: [testTool.source({ CALLER_LIMIT_POINTS: '1', CALLER_LIMIT_BY: 'user' })],
    });
    assert.equal((await call(undefined, { userId: 'u1' })).error, undefined);
    assert.ok((await call(undefined, { userId: 'u1' })).error instanceof TooManyRequestsError);
    assert.equal((await call(undefined, { userId: 'u2' })).error, undefined);
  });

  test('[caller-t162] delayAfter slows the calls after it; CALLER_LIMIT=off lets every call pass', async () => {
    const options = { points: 10, windowMs: 60_000, delayAfter: 1, delayMs: 40 };
    await call(options);
    assert.ok((await call(options)).ms >= 35);
    config.load({ sources: [testTool.source({ CALLER_LIMIT: 'off' })] });
    const off = { points: 1, windowMs: 60_000 };
    await call(off);
    assert.equal((await call(off)).error, undefined);
  });
  test('[caller-t163] counts WebSocket messages too; the error carries the wait without a header', async () => {
    const options = { points: 1, windowMs: 60_000 };
    assert.equal((await call(options, { ip: '10.0.0.9' }, 'ws')).error, undefined);
    const over = await call(options, { ip: '10.0.0.9' }, 'ws');
    assert.ok(over.error instanceof TooManyRequestsError);
    assert.ok(Number(over.error.params['retryAfterSeconds']) > 0);
    testMatch.same(over.headers, {});
  });

  test('[caller-t164] by user with anonymous shared, the anonymous calls of a login route are counted together', async () => {
    const options = {
      points: 2,
      windowMs: 60_000,
      by: 'user' as const,
      anonymous: 'shared' as const,
    };
    assert.equal((await call(options, { ip: '10.0.0.1' })).error, undefined);
    assert.equal((await call(options, { ip: '10.0.0.2' })).error, undefined);
    assert.ok((await call(options, { ip: '10.0.0.3' })).error instanceof TooManyRequestsError);
    assert.equal((await call(options, { userId: 'u1' })).error, undefined);
  });

  test('[caller-t165] a route without points counts in its own bucket, not in the app one', async () => {
    config.load({ sources: [testTool.source({ CALLER_LIMIT_POINTS: '1' })] });
    // The limiter of every call (no options) and the route's (@RateLimit() gives {}).
    assert.equal((await call(undefined)).error, undefined);
    assert.equal((await call({})).error, undefined);
    assert.ok((await call({ by: 'ip' })).error instanceof TooManyRequestsError);
    assert.ok((await call(undefined)).error instanceof TooManyRequestsError);
  });

  test('[caller-t166] windows of one bucket keep their own counters in Redis', async () => {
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
    assert.equal((await call({ bucket: 'b', points: 1, windowMs: 60_000 })).error, undefined);
    assert.equal((await call({ bucket: 'b', points: 1, windowMs: 120_000 })).error, undefined);
    assert.ok(
      (await call({ bucket: 'b', points: 1, windowMs: 60_000 })).error instanceof
        TooManyRequestsError,
    );
    assert.equal(counts.size, 2);
  });

  test('[caller-t402] an Upstash client keeps the counters: one EVAL per call', async () => {
    const counts = new Map<string, number>();
    rateLimiter.useRedis({
      library: 'upstash',
      client: {
        // As @upstash/redis takes it: the keys and the arguments as lists.
        eval: (script: string, keys: string[], args: string[]): Promise<[number, number]> => {
          assert.match(script, /incrby/);
          const key = keys[0] ?? '';
          const count = (counts.get(key) ?? 0) + Number(args[0]);
          counts.set(key, count);
          return Promise.resolve([count, 60_000]);
        },
      },
    });
    const options = { bucket: 'up', points: 1, windowMs: 60_000 };
    assert.equal((await call(options)).error, undefined);
    assert.ok((await call(options)).error instanceof TooManyRequestsError);
    testMatch.same([...counts.values()], [2]);
  });

  test('[caller-t403] library upstash with a client that has no eval is a developer error', () => {
    assert.throws(
      () => {
        rateLimiter.useRedis({ library: 'upstash', client: { get: () => undefined } });
      },
      (e: unknown) => e instanceof DeveloperError && e.code === 'leyyo.caller.limit.not-upstash',
    );
  });

  test('[caller-t202] a Redis that does not answer in redisTimeoutMs never holds the call; the instance counts it', async () => {
    const lines = logger.$testCapture();
    rateLimiter.settings.configure({ redisTimeoutMs: 20 });
    rateLimiter.useRedis({
      client: {
        status: 'ready',
        defineCommand: () => undefined,
        // A Redis that never answers.
        rlflxIncr: (): Promise<[number, number]> => new Promise(() => undefined),
      },
    });
    const options = { bucket: 'hang', points: 1, windowMs: 60_000 };
    const first = await call(options);
    assert.equal(first.error, undefined);
    assert.ok(first.ms < 1_000);
    assert.match(first.headers['RateLimit'] ?? '', /^"hang";a=0;w=\d+$/);
    assert.ok((await call(options)).error instanceof TooManyRequestsError);
    const warned = lines.filter(
      (l) => l.message === 'rate limit counter in Redis timed out; the instance counts the call',
    );
    assert.equal(warned.length, 2);
    testMatch.like(warned[0]?.fields, { bucket: 'hang', timeoutMs: 20 });
  });

  test('[caller-t352] a late Redis answer still counts the call the instance counted: strict, never loose', async () => {
    rateLimiter.settings.configure({ redisTimeoutMs: 20 });
    let redisCount = 0;
    rateLimiter.useRedis({
      client: {
        status: 'ready',
        defineCommand: () => undefined,
        // A Redis that answers, but only after the timeout.
        rlflxIncr: ([, points]: string[]): Promise<[number, number]> => {
          redisCount += Number(points);
          const count = redisCount;
          return new Promise((resolve) =>
            setTimeout(() => {
              resolve([count, 60_000]);
            }, 60),
          );
        },
      },
    });
    const options = { bucket: 'late', points: 1, windowMs: 60_000 };
    assert.equal((await call(options)).error, undefined);
    await testTool.settle(80);
    // Counted by the instance and by Redis alike.
    assert.equal(redisCount, 1);
    assert.ok((await call(options)).error instanceof TooManyRequestsError);
    await testTool.settle(80);
    assert.equal(redisCount, 2);
  });

  test('[caller-t167] an unknown CALLER_LIMIT_BY fails the load and configure', () => {
    assert.throws(
      () => config.load({ sources: [testTool.source({ CALLER_LIMIT_BY: 'usr' })] }),
      ConfigLoadError,
    );
    assert.throws(() => {
      rateLimiter.settings.configure({ by: 'usr' as never });
    }, DeveloperError);
    assert.throws(
      () => {
        rateLimiter.settings.configure({ by: 'usr' as never });
      },
      testMatch.error({ code: 'leyyo.caller.limit.unknown-by' }),
    );
  });

  test('[caller-t168] by default an unknown caller is counted by its IP, never in a counter shared by all', async () => {
    const options = { points: 1, windowMs: 60_000, by: 'user' as const };
    assert.equal((await call(options, { ip: '10.0.0.1' })).error, undefined);
    assert.equal((await call(options, { ip: '10.0.0.2' })).error, undefined);
    assert.ok((await call(options, { ip: '10.0.0.1' })).error instanceof TooManyRequestsError);
    assert.equal((await call(options, { userId: 'u1' })).error, undefined);
  });

  test('[caller-t169] a caller without any key passes uncounted, warned at most once a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const lines = logger.$testCapture();
    const options = { points: 1, windowMs: 60_000 };
    for (let index = 0; index < 5; index++) {
      assert.equal((await call(options, {})).error, undefined);
    }
    // One caller with an IP is not limited by the unknown ones.
    assert.equal((await call(options, { ip: '10.0.0.7' })).error, undefined);
    const warned = (): number =>
      lines.filter((l) => l.message === 'rate limit skipped for callers that cannot be told apart')
        .length;
    assert.equal(warned(), 1);
    vi.setSystemTime(Date.now() + 61_000);
    await call(options, {});
    assert.equal(warned(), 2);
    testMatch.like(lines.at(-1)?.fields, { skipped: 5 });
    rateLimiter.settings.configure({ anonymous: 'skip' });
    assert.equal(
      (await call({ points: 1, windowMs: 60_000, by: 'user' }, { ip: '10.0.0.8' })).error,
      undefined,
    );
    assert.equal(
      (await call({ points: 1, windowMs: 60_000, by: 'user' }, { ip: '10.0.0.8' })).error,
      undefined,
    );
  });

  test('[caller-t483] a limit by IP fails when the transport knows the address and nothing read it', async () => {
    const limited = async (
      options: RateLimitOptions | undefined,
      request: { peer?: string },
      fields: { ip?: string; userId?: string } = {},
    ): Promise<unknown> => {
      const { result } = await inCall(request, (ctx) => {
        caller.setAll(fields);
        return testTool.rejectionOf(() => registry.get(RateLimit).invoke(ctx, options));
      });
      return result;
    };
    const missing = testMatch.error({ code: 'leyyo.caller.limit.no-ip-source' });
    const peer = '10.0.0.9';
    for (const options of [undefined, { points: 5 }, { points: 5, by: 'user' }] as const) {
      const error = await limited(options, { peer });
      assert.throws(() => {
        throw error;
      }, missing);
    }
    // Read, told apart by another field, let through on purpose, or without an address at all.
    assert.equal(await limited(undefined, { peer }, { ip: peer }), undefined);
    assert.equal(await limited({ by: 'user' }, { peer }, { userId: 'u1' }), undefined);
    assert.equal(await limited({ anonymous: 'skip' }, { peer }), undefined);
    assert.equal(await limited({ anonymous: 'shared' }, { peer }), undefined);
    assert.equal(await limited(undefined, {}), undefined);
  });

  test('[caller-t170] CALLER_LIMIT_ANONYMOUS=shared counts unknown callers together; an unknown value fails', async () => {
    config.load({
      sources: [testTool.source({ CALLER_LIMIT_POINTS: '1', CALLER_LIMIT_ANONYMOUS: 'shared' })],
    });
    assert.equal((await call(undefined, {})).error, undefined);
    assert.ok((await call(undefined, {})).error instanceof TooManyRequestsError);
    config.$testReset();
    assert.throws(
      () => config.load({ sources: [testTool.source({ CALLER_LIMIT_ANONYMOUS: 'all' })] }),
      ConfigLoadError,
    );
    assert.throws(
      () => {
        rateLimiter.settings.configure({ anonymous: 'all' as never });
      },
      testMatch.error({ code: 'leyyo.caller.limit.unknown-anonymous' }),
    );
  });
});

describe('IPv6 prefixes', () => {
  /** Whether a call from `ip` with `options` passes. */
  const passes = async (options: RateLimitOptions, ip: string): Promise<boolean> =>
    (await call(options, { ip })).error === undefined;

  test('[caller-t225] a host rotating its addresses in one /64 is one caller; another /64 is apart', async () => {
    const options = { points: 3, windowMs: 60_000, by: 'ip' as const };
    // The attack: a new address of the same /64 on every call.
    for (let index = 1; index <= 3; index++) {
      assert.ok(await passes(options, `2001:db8:0:7:${index.toString(16)}:a:b:c`));
    }
    assert.equal(await passes(options, '2001:db8:0:7:dead:beef:1:2'), false);
    assert.equal(await passes(options, '2001:db8::7:ffff:ffff:ffff:ffff'), false);
    assert.ok(await passes(options, '2001:db8:0:8::1'));
    // The same holds when an unknown caller falls back to its IP.
    const login = { points: 1, windowMs: 60_000, by: 'user' as const, bucket: 'login' };
    assert.ok(await passes(login, '2001:db8:0:9::1'));
    assert.equal(await passes(login, '2001:db8:0:9::2'), false);
  });

  test('[caller-t226] CALLER_LIMIT_IPV6_PREFIX sets the prefix; 128 counts every address; a value out of range fails', async () => {
    config.load({ sources: [testTool.source({ CALLER_LIMIT_IPV6_PREFIX: '56' })] });
    const options = { points: 1, windowMs: 60_000, by: 'ip' as const };
    assert.ok(await passes(options, '2001:db8:0:100::1'));
    assert.equal(await passes(options, '2001:db8:0:1ff::1'), false);
    assert.ok(await passes(options, '2001:db8:0:200::1'));
    rateLimiter.settings.configure({ ipv6Prefix: 128 });
    assert.ok(await passes({ ...options, bucket: 'full' }, '2001:db8::1'));
    assert.ok(await passes({ ...options, bucket: 'full' }, '2001:db8::2'));
    assert.equal(await passes({ ...options, bucket: 'full' }, '2001:db8:0:0:0:0:0:1'), false);
    config.$testReset();
    for (const value of ['0', '129']) {
      assert.throws(
        () => config.load({ sources: [testTool.source({ CALLER_LIMIT_IPV6_PREFIX: value })] }),
        ConfigLoadError,
      );
    }
    assert.throws(
      () => {
        rateLimiter.settings.configure({ ipv6Prefix: 200 });
      },
      testMatch.error({ code: 'leyyo.caller.limit.invalid-ipv6-prefix' }),
    );
  });

  test('[caller-t227] IPv4 addresses, also IPv4-mapped ones, are counted whole; a zone is dropped', async () => {
    const options = { points: 1, windowMs: 60_000, by: 'ip' as const };
    assert.ok(await passes(options, '192.0.2.1'));
    assert.equal(await passes(options, '::ffff:192.0.2.1'), false);
    assert.equal(await passes(options, '::ffff:c000:201'), false);
    // Mapped callers never share the counter of their common /64.
    assert.ok(await passes(options, '::ffff:192.0.2.2'));
    assert.ok(await passes(options, '192.0.2.3'));
    assert.ok(await passes(options, 'fe80::1%eth0'));
    assert.equal(await passes(options, 'fe80::2'), false);
  });

  test('[caller-t314] IPv4-compatible and IPv4-translated addresses are counted as their IPv4 address', async () => {
    // The form is ipAddress.normalize of @leyyo/caller (caller-t316), the one caller.ip has (caller-t320).
    const options = { points: 1, windowMs: 60_000, by: 'ip' as const };
    assert.ok(await passes(options, '192.0.2.10'));
    assert.equal(await passes(options, '::192.0.2.10'), false);
    assert.equal(await passes(options, '::ffff:0:192.0.2.10'), false);
    assert.equal(await passes(options, '::ffff:0:c000:20a'), false);
    // Other addresses that carry one never share the counter of their common /64.
    assert.ok(await passes(options, '::192.0.2.11'));
    assert.ok(await passes(options, '::ffff:0:192.0.2.12'));
    // The unspecified and the loopback address are not IPv4 addresses.
    assert.ok(await passes(options, '::1'));
    assert.equal(await passes(options, '::2:0:0:1'), false);
  });

  test('[caller-t320] the limiter, caller.ip and the known and VPN lists agree on every IPv4-in-IPv6 form', async () => {
    ipResolver.settings.configure({
      geo: false,
      known: ['192.0.2.0/24'],
      vpn: ['::192.0.2.128/121'],
    });
    const options = { points: 1, windowMs: 60_000, by: 'ip' as const };
    const seen: unknown[] = [];
    for (const peer of [
      '192.0.2.200',
      '::ffff:192.0.2.200',
      '::192.0.2.200',
      '::ffff:0:192.0.2.200',
    ]) {
      const { result } = await inCall({ peer }, async (ctx) => {
        await registry.get(CallerIp).invoke(ctx, undefined);
        const error = await testTool.rejectionOf(() =>
          registry.get(RateLimit).invoke(ctx, options),
        );
        return [caller.ip, caller.isKnownIp, caller.isVpn, error === undefined];
      });
      seen.push(result);
    }
    // One caller: the first call is counted, the other forms are over its limit.
    testMatch.same(seen, [
      ['192.0.2.200', true, true, true],
      ['192.0.2.200', true, true, false],
      ['192.0.2.200', true, true, false],
      ['192.0.2.200', true, true, false],
    ]);
    // The limiter takes the same form also from a caller.ip other code set.
    assert.equal(await passes(options, '::ffff:192.0.2.200'), false);
  });
});

describe('standard headers', () => {
  test('[caller-t278] every counted answer carries RateLimit-Policy and RateLimit in their structured form', async () => {
    config.load({ sources: [testTool.source({ CALLER_LIMIT_POINTS: '3' })] });
    const first = await call(undefined);
    assert.equal(first.headers['RateLimit-Policy'], '"app";q=3;w=60');
    assert.match(first.headers['RateLimit'] ?? '', /^"app";a=2;w=(59|60)$/);
    assert.equal(first.headers['RateLimit-Limit'], undefined);
    assert.equal(first.headers['RateLimit-Remaining'], undefined);
    const second = await call({ bucket: 'search', points: 5, windowMs: 1_500 });
    assert.equal(second.headers['RateLimit-Policy'], '"search";q=5;w=2');
    assert.match(second.headers['RateLimit'] ?? '', /^"search";a=4;w=[12]$/);
    rateLimiter.settings.configure({ hasHeaders: false });
    const quiet = await call(undefined);
    assert.equal(quiet.headers['RateLimit-Policy'], undefined);
    assert.equal(quiet.headers['RateLimit'], undefined);
  });

  test('[caller-t279] a refused call has a=0 and a Retry-After no earlier than the end of the window', async () => {
    const options = { bucket: 'login', points: 1, windowMs: 30_000 };
    await call(options);
    const over = await call(options);
    assert.ok(over.error instanceof TooManyRequestsError);
    const window = /;a=0;w=(\d+)$/.exec(over.headers['RateLimit'] ?? '');
    assert.ok(window !== null);
    assert.ok(Number(over.headers['Retry-After']) >= Number(window[1]));
    assert.equal(over.headers['RateLimit-Policy'], '"login";q=1;w=30');
  });

  test('[caller-t432] the error of a refused call carries its headers, also in a call without an HTTP answer', async () => {
    const options = { bucket: 'login', points: 1, windowMs: 30_000 };
    await call(options, undefined, 'graphql');
    const over = await call(options, undefined, 'graphql');
    assert.ok(over.error instanceof TooManyRequestsError);
    assert.equal(over.headers['Retry-After'], undefined);
    const headers = errorHeaders.of(over.error);
    assert.equal(headers?.['Retry-After'], String(over.error.params['retryAfterSeconds']));
    assert.equal(headers['RateLimit-Policy'], '"login";q=1;w=30');
    assert.match(headers['RateLimit'] ?? '', /^"login";a=0;w=\d+$/);
    rateLimiter.settings.configure({ hasHeaders: false });
    const quiet = await call({ ...options, bucket: 'quiet' }, undefined, 'graphql');
    const refused = await call({ ...options, bucket: 'quiet' }, undefined, 'graphql');
    assert.equal(quiet.error, undefined);
    testMatch.same(Object.keys(errorHeaders.of(refused.error) ?? {}), ['Retry-After']);
  });

  test('[caller-t481] a call without an HTTP answer gets the headers of an allowed call in the answer headers its transport opened', async () => {
    const options = { bucket: 'search', points: 3, windowMs: 30_000 };
    const { result } = await inCall(
      {},
      async (ctx) => {
        httpAnswerHeaders.open();
        caller.setAll({ ip: '10.0.0.1' });
        await registry.get(RateLimit).invoke(ctx, options);
        return httpAnswerHeaders.read();
      },
      'graphql',
    );
    assert.equal(result['RateLimit-Policy'], '"search";q=3;w=30');
    assert.match(result['RateLimit'] ?? '', /^"search";a=2;w=\d+$/);
    assert.equal(result['Retry-After'], undefined);
  });

  test('[caller-t482] without an open bag a call without an HTTP answer gets no header, and an HTTP route none in the bag', async () => {
    const options = { bucket: 'plain', points: 3, windowMs: 30_000 };
    const graphql = await inCall(
      {},
      async (ctx) => {
        caller.setAll({ ip: '10.0.0.1' });
        await registry.get(RateLimit).invoke(ctx, options);
        return httpAnswerHeaders.read();
      },
      'graphql',
    );
    testMatch.same(graphql.result, {});
    const http = await inCall({}, async (ctx) => {
      httpAnswerHeaders.open();
      caller.setAll({ ip: '10.0.0.2' });
      await registry.get(RateLimit).invoke(ctx, options);
      return httpAnswerHeaders.read();
    });
    testMatch.same(http.result, {});
    assert.equal(http.answer.headers['RateLimit-Policy'], '"plain";q=3;w=30');
  });

  test('[caller-t280] two limiters of one call list both policies; a route bucket and the caller stay hidden', async () => {
    config.load({ sources: [testTool.source({ CALLER_LIMIT_POINTS: '10' })] });
    const { answer } = await inCall({}, async (ctx) => {
      caller.setAll({ ip: '10.0.0.7', userId: 'alice' });
      await registry.get(RateLimit).invoke(ctx, undefined);
      await registry.get(RateLimit).invoke(ctx, { points: 2, windowMs: 60_000, by: 'user' });
    });
    assert.equal(answer.headers['RateLimit-Policy'], '"app";q=10;w=60, "route";q=2;w=60');
    assert.match(answer.headers['RateLimit'] ?? '', /^"app";a=9;w=\d+, "route";a=1;w=\d+$/);
    const all = Object.values(answer.headers).join(' ');
    assert.ok(!all.includes('alice') && !all.includes('10.0.0.7') && !all.includes('Probe'));
  });
});
