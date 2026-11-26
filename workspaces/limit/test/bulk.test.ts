import { afterEach, describe, test } from 'vitest';
import { config, NoInput, Output, pipeline, provider, registry, testResets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Get } from '@leyyo/common-http';
import { Controller, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { BulkController } from '@leyyo/app-bulk';
import type { BulkResponseBody } from '@leyyo/app-types';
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

  @Get('/free')
  @NoInput()
  @Output('string')
  free(): string {
    return 'pong';
  }
}

/** Posts a bulk request of `entries` GETs of `path`; answers the statuses of the results. */
async function bulkStatuses(
  memory: MemoryHttpProvider,
  path: string,
  entries: number,
): Promise<{ status: number; results: number[] }> {
  const body = Object.fromEntries(
    Array.from({ length: entries }, (_, i) => [`e${String(i)}`, { method: 'GET', path }]),
  );
  const reply = await memory.inject({ method: 'POST', path: '/bulk', body });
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
});
