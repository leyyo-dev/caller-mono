import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  CALL_REQUEST,
  config,
  Field,
  NoInput,
  NotFoundError,
  Output,
  Pii,
  provider,
  testResets,
  type HandlerContext,
} from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { Get, HTTP_REQUEST } from '@leyyo/common-http';
import { Controller, HTTP_RESPONSE, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { caller, defineCallerEnricher } from '@leyyo/caller';
import { dataProtection, keyRing } from '@leyyo/protect';
import {
  CacheResponse,
  memoryResponseStore,
  responseCache,
  type ResponseCacheStore,
} from '@leyyo/caller-cache';

/** Writes `caller.userId` from the `user` header, as an authentication check would. */
const userDef = defineCallerEnricher('test.CacheUser', (ctx) => {
  const user = ctx.find(CALL_REQUEST)?.headers['user'];
  if (user !== undefined) {
    caller.set('userId', user);
  }
});
const TestUser = userDef.factory(() => userDef.decorate());

class ProfileDto {
  @Field('leyyo.core.PlainText')
  id!: string;
  @Field('leyyo.core.Integer')
  run!: number;
  @Field('leyyo.core.PlainText')
  @Pii()
  email!: string;
}

/** How many times the handlers ran. */
const runs = { count: 0 };

@Controller({ path: '/profiles' })
@TestUser()
class ProfileController {
  @Get('/:id')
  @CacheResponse()
  @NoInput()
  @Output(ProfileDto)
  one(_input: undefined, ctx: HandlerContext): ProfileDto {
    runs.count++;
    const id = ctx.find(HTTP_REQUEST)?.params['id'] ?? '';
    if (id === 'missing') {
      throw new NotFoundError();
    }
    ctx.find(HTTP_RESPONSE)?.setHeader('X-Run', String(runs.count));
    return Object.assign(new ProfileDto(), { id, run: runs.count, email: 'ada@shop.example' });
  }

  @Get('/shared/news')
  @CacheResponse({ isShared: true, maxAgeSeconds: 30 })
  @NoInput()
  @Output('string')
  news(): string {
    runs.count++;
    return `news ${String(runs.count)}`;
  }

  @Get('/session/start')
  @CacheResponse()
  @NoInput()
  @Output('string')
  start(_input: undefined, ctx: HandlerContext): string {
    runs.count++;
    ctx.find(HTTP_RESPONSE)?.setCookie('sid', 's-1');
    return 'started';
  }
}

let server: MemoryHttpProvider;

/** Starts the server with the given config values. */
async function open(values: Record<string, string> = {}): Promise<void> {
  config.load({
    sources: [
      testTool.source({ PROTECT_MASTER_KEYS: randomBytes(32).toString('base64'), ...values }),
    ],
  });
  dataProtection.attachMemory();
  await keyRing.refresh();
  server = MemoryHttpProvider.create().attach();
  httpServer.mount({ controllers: [ProfileController] });
}

function get(
  path: string,
  headers: Record<string, string> = {},
): ReturnType<MemoryHttpProvider['inject']> {
  return server.inject({ method: 'GET', path, headers });
}

beforeEach(() => {
  runs.count = 0;
});

afterEach(async () => {
  await httpServer.close();
  httpServer.$testReset();
  provider.$testClear('http-server');
  dataProtection.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('@CacheResponse', () => {
  test('[caller-t408] a repeat of a GET is answered from the cache, with its ETag and Cache-Status', async () => {
    await open();
    const first = await get('/profiles/7', { user: 'ada' });
    const second = await get('/profiles/7', { user: 'ada' });
    assert.equal(first.status, 200);
    assert.equal(runs.count, 1);
    assert.deepEqual(second.body, first.body);
    assert.equal(second.status, 200);
    const etag = first.headers['ETag'];
    assert.ok(typeof etag === 'string' && etag.startsWith('W/"'));
    assert.equal(second.headers['ETag'], etag);
    assert.equal(first.headers['Cache-Status'], 'leyyo; fwd=miss; stored');
    assert.equal(second.headers['Cache-Status'], 'leyyo; hit');
    assert.equal(second.headers['Cache-Control'], 'private, no-cache');
    assert.equal(second.headers['Vary'], 'Accept, Accept-Language');
    assert.ok(typeof second.headers['Age'] === 'string');
    // Only the kept headers come back: X-Run is not among them.
    assert.equal(second.headers['X-Run'], undefined);
  });

  test('[caller-t409] If-None-Match with the ETag answers 304 without a body, kept or fresh', async () => {
    await open();
    const first = await get('/profiles/7', { user: 'ada' });
    const etag = String(first.headers['ETag']);
    const again = await get('/profiles/7', { user: 'ada', 'if-none-match': etag });
    assert.equal(again.status, 304);
    assert.equal(again.body, undefined);
    assert.equal(again.headers['ETag'], etag);
    // An entry kept by another pod: the first call of this scope runs, and still answers 304.
    const other = await get('/profiles/8', { user: 'ada', 'if-none-match': '*' });
    assert.equal(other.status, 304);
    assert.equal(runs.count, 2);
  });

  test('[caller-t410] the entries of two callers, two parameters, two queries or two languages never meet', async () => {
    await open();
    await get('/profiles/7', { user: 'ada' });
    await get('/profiles/7', { user: 'bob' });
    await get('/profiles/8', { user: 'ada' });
    await get('/profiles/7?view=full', { user: 'ada' });
    await get('/profiles/7', { user: 'ada', 'accept-language': 'tr' });
    assert.equal(runs.count, 5);
    // The order of the query's keys does not count.
    await get('/profiles/7?a=1&b=2', { user: 'ada' });
    await get('/profiles/7?b=2&a=1', { user: 'ada' });
    assert.equal(runs.count, 6);
  });

  test('[caller-t411] a shared route has one entry for every caller and says public', async () => {
    await open();
    const ada = await get('/profiles/shared/news', { user: 'ada' });
    const bob = await get('/profiles/shared/news', { user: 'bob' });
    assert.equal(runs.count, 1);
    assert.deepEqual(bob.body, ada.body);
    assert.equal(bob.headers['Cache-Control'], 'public, max-age=30');
  });

  test('[caller-t412] errors, answers that set a cookie and calls with no-store are never kept; no-cache runs again', async () => {
    await open();
    await get('/profiles/missing');
    const missing = await get('/profiles/missing');
    assert.equal(missing.status, 404);
    assert.equal(runs.count, 2);
    await get('/profiles/session/start');
    await get('/profiles/session/start');
    assert.equal(runs.count, 4);
    await get('/profiles/7', { 'cache-control': 'no-store' });
    await get('/profiles/7');
    assert.equal(runs.count, 6);
    const fresh = await get('/profiles/7', { 'cache-control': 'no-cache' });
    assert.equal(runs.count, 7);
    assert.equal(fresh.headers['Cache-Status'], 'leyyo; fwd=miss; stored');
  });

  test('[caller-t413] personal fields are sealed in the store and given back whole', async () => {
    await open();
    const kept: Record<string, string> = {};
    const store: ResponseCacheStore = {
      get: (key) => Promise.resolve(kept[key]),
      set: (key, value) => {
        kept[key] = value;
        return Promise.resolve();
      },
    };
    responseCache.use(store);
    const first = await get('/profiles/7', { user: 'ada' });
    const second = await get('/profiles/7', { user: 'ada' });
    assert.equal(runs.count, 1);
    assert.deepEqual(second.body, first.body);
    const texts = Object.values(kept);
    assert.equal(texts.length, 1);
    assert.equal(texts[0]?.includes('ada@shop.example'), false);
  });

  test('[caller-t414] a store that fails lets the call run; CALLER_CACHE=off keeps nothing', async () => {
    await open();
    responseCache.use({
      get: () => Promise.reject(new Error('down')),
      set: () => Promise.reject(new Error('down')),
    });
    const answer = await get('/profiles/7', { user: 'ada' });
    assert.equal(answer.status, 200);
    await get('/profiles/7', { user: 'ada' });
    assert.equal(runs.count, 2);
    await httpServer.close();
    httpServer.$testReset();
    provider.$testClear('http-server');
    dataProtection.$testReset();
    config.$testReset();
    await testResets.$testRun();
    runs.count = 0;
    await open({ CALLER_CACHE: 'off' });
    await get('/profiles/7', { user: 'ada' });
    const off = await get('/profiles/7', { user: 'ada' });
    assert.equal(runs.count, 2);
    assert.equal(off.headers['ETag'], undefined);
  });

  test('[caller-t415] the memory store keeps at most maxEntries and forgets expired answers', async () => {
    let now = 1_000;
    const store = memoryResponseStore({ maxEntries: 2, now: () => now });
    await store.set('a', '1', 10);
    await store.set('b', '2', 10);
    await store.set('c', '3', 10);
    assert.equal(store.size, 2);
    assert.equal(await store.get('a'), undefined);
    assert.equal(await store.get('b'), '2');
    now += 11_000;
    assert.equal(await store.get('c'), undefined);
    store.clear();
    assert.equal(store.size, 0);
  });
});
