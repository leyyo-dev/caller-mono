import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, NoInput, Output, pipeline, provider, registry, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Get } from '@leyyo/common-http';
import { Controller, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { BulkController } from '@leyyo/app-bulk';
import type { BulkResponseBody } from '@leyyo/app-types';
import { CallerIp } from '@leyyo/caller-ip';
import { RateLimit, rateLimiter } from '@leyyo/caller-limit';

@Controller({ path: '/ping' })
class PingController {
  @Get()
  @RateLimit({ points: 2, windowMs: 60_000, anonymous: 'shared' })
  @NoInput()
  @Output('string')
  limited(): string {
    return 'pong';
  }

  @Get('/by-ip')
  @RateLimit({ points: 2, windowMs: 60_000, by: 'ip' })
  @NoInput()
  @Output('string')
  byIp(): string {
    return 'pong';
  }

  @Get('/free')
  @NoInput()
  @Output('string')
  free(): string {
    return 'pong';
  }
}

/**
 * Posts a bulk request of `entries` GETs of `path`, from `ip` when given; answers the statuses of
 * the results.
 */
async function bulkStatuses(
  memory: MemoryHttpProvider,
  path: string,
  entries: number,
  ip?: string,
): Promise<{ status: number; results: number[] }> {
  const body = Object.fromEntries(
    Array.from({ length: entries }, (_, i) => [`e${String(i)}`, { method: 'GET', path }]),
  );
  const reply = await memory.inject({
    method: 'POST',
    path: '/bulk',
    body,
    ...(ip === undefined ? {} : { ip }),
  });
  const results = reply.body as BulkResponseBody | undefined;
  return {
    status: reply.status,
    results: Object.values(results ?? {}).map((r) => r.status),
  };
}

afterEach(async () => {
  pipeline.$testReset();
  httpServer.$testReset();
  provider.$testClear('http-server');
  rateLimiter.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('bulk requests', () => {
  test('[caller-t208] each entry of a bulk request counts in the limit of the route it names', async () => {
    config.load({ sources: [testTool.source({})] });
    const memory = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [PingController, BulkController] });
    // The route's own limit (2 a minute): the third entry is refused alone.
    testMatch.same(await bulkStatuses(memory, '/ping', 3), {
      status: 200,
      results: [200, 200, 429],
    });
  });

  test('[caller-t209] the app-wide limit counts the bulk call and each of its entries', async () => {
    config.load({
      sources: [testTool.source({ CALLER_LIMIT_POINTS: '3', CALLER_LIMIT_ANONYMOUS: 'shared' })],
    });
    pipeline.use(registry.get(RateLimit));
    const memory = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [PingController, BulkController] });
    // 3 a minute: the bulk call takes one, its first two entries the rest, the third is refused.
    testMatch.same(await bulkStatuses(memory, '/ping/free', 3), {
      status: 200,
      results: [200, 200, 429],
    });
  });

  test('[caller-t315] by ip, each entry of a bulk request counts on the address of the bulk call', async () => {
    config.load({ sources: [testTool.source({ CALLER_IP_GEO: 'false' })] });
    // Every entry gets the peer of the bulk call (@leyyo/app-bulk 2.0.19), so @CallerIp finds it.
    pipeline.use(registry.get(CallerIp));
    const memory = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [PingController, BulkController] });
    const body = Object.fromEntries(
      Array.from({ length: 3 }, (_, i) => [
        `e${String(i)}`,
        { method: 'GET', path: '/ping/by-ip' },
      ]),
    );
    const reply = await memory.inject({ method: 'POST', path: '/bulk', body, ip: '192.0.2.44' });
    assert.equal(reply.status, 200);
    const results = Object.values(reply.body as BulkResponseBody);
    testMatch.same(
      results.map((r) => r.status),
      [200, 200, 429],
    );
    const retryAfter = results[2]?.headers['Retry-After'];
    assert.ok(
      typeof retryAfter === 'string' && Number(retryAfter) >= 1,
      `Retry-After ${String(retryAfter)}`,
    );
    // Another address has its own counter.
    testMatch.same(await bulkStatuses(memory, '/ping/by-ip', 1, '192.0.2.45'), {
      status: 200,
      results: [200],
    });
  });
});
