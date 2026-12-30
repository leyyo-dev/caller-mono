import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  CALL_REQUEST,
  config,
  developerWarnings,
  Field,
  NoInput,
  NotFoundError,
  Output,
  Pii,
  provider,
  registry,
  testResets,
  type HandlerContext,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Get, HTTP_REQUEST } from '@leyyo/common-http';
import { Controller, HTTP_RESPONSE, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { callerWriter, defineCallerEnricher } from '@leyyo/caller';
import { dataProtection, keyRing } from '@leyyo/protect';
import {
  CacheResponse,
  memoryResponseStore,
  responseCache,
  type ResponseCacheStore,
} from '@leyyo/caller-cache';
import { inCall, ServerControl } from '../../../test/support.ts';

/** Writes `caller.userId` and `tenantId` from two headers, as an authentication check would. */
const userDef = defineCallerEnricher('test.CacheUser', (ctx) => {
  const headers = ctx.find(CALL_REQUEST)?.headers;
  callerWriter.identify({ userId: headers?.['user'], tenantId: headers?.['tenant'] });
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

  @Get('/:id/plain')
  @CacheResponse()
  @NoInput()
  @Output(ProfileDto)
  plain(): ProfileDto {
    runs.count++;
    return { id: 'plain', run: runs.count, email: 'ada@shop.example' };
  }

  @Get('/shared/news')
  @CacheResponse({ isShared: true, maxAgeSeconds: 30 })
  @NoInput()
  @Output('string')
  news(): string {
    runs.count++;
    return `news ${String(runs.count)}`;
  }

  /** Reads the caller's key itself, so nothing of the caller is in `caller`. */
  @Get('/own/data')
  @CacheResponse()
  @NoInput()
  @Output('string')
  own(_input: undefined, ctx: HandlerContext): string {
    runs.count++;
    return `data of ${ctx.find(CALL_REQUEST)?.headers['shop-key'] ?? 'nobody'}`;
  }

  /** Answers with the headers the call asks for, as a handler with rules of its own. */
  @Get('/rules/shared')
  @CacheResponse({ isShared: true, maxAgeSeconds: 300, vary: ['Shop-Region'] })
  @NoInput()
  @Output('string')
  rules(_input: undefined, ctx: HandlerContext): string {
    return this._ruled(ctx);
  }

  @Get('/rules/own')
  @CacheResponse()
  @NoInput()
  @Output('string')
  ownRules(_input: undefined, ctx: HandlerContext): string {
    return this._ruled(ctx);
  }

  private _ruled(ctx: HandlerContext): string {
    runs.count++;
    for (const [name, value] of Object.entries(ctx.find(HTTP_REQUEST)?.query ?? {})) {
      ctx.find(HTTP_RESPONSE)?.setHeader(name, String(value));
    }
    return `rules ${String(runs.count)}`;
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

/** A header of an answer, whatever the case of its name. */
function headerOf(
  answer: { readonly headers: Readonly<Record<string, unknown>> },
  name: string,
): unknown {
  return Object.entries(answer.headers).find(([n]) => n.toLowerCase() === name)?.[1];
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

  test('[caller-t511] two tenants never share an answer, without any wiring; a shared one stays in its tenant and is private', async () => {
    await open();
    // One account that works in two organizations.
    await get('/profiles/7', { user: 'ada', tenant: 't1' });
    await get('/profiles/7', { user: 'ada', tenant: 't2' });
    assert.equal(runs.count, 2);
    await get('/profiles/7', { user: 'ada', tenant: 't1' });
    assert.equal(runs.count, 2);
    runs.count = 0;
    const path = '/profiles/shared/news';
    const first = await get(path, { user: 'ada', tenant: 't1' });
    await get(path, { user: 'bob', tenant: 't1' });
    assert.equal(runs.count, 1);
    await get(path, { user: 'bob', tenant: 't2' });
    assert.equal(runs.count, 2);
    // A proxy in between knows no tenant.
    assert.equal(first.headers['Cache-Control'], 'private, max-age=30');
    // A reader of the application wins over the field.
    responseCache.useTenant(() => 'one');
    runs.count = 0;
    await get(path, { user: 'ada', tenant: 't1' });
    await get(path, { user: 'ada', tenant: 't2' });
    assert.equal(runs.count, 1);
  });

  test('[caller-t439] without a user, client or session nothing is kept: one caller never gets the answer of another', async () => {
    await open();
    const warned = vi.spyOn(developerWarnings, 'warn');
    const ada = await get('/profiles/own/data', { 'shop-key': 'k-ada' });
    const can = await get('/profiles/own/data', { 'shop-key': 'k-can' });
    const nobody = await get('/profiles/own/data');
    assert.equal(ada.body, 'data of k-ada');
    assert.equal(can.body, 'data of k-can');
    assert.equal(nobody.body, 'data of nobody');
    assert.equal(runs.count, 3);
    assert.equal(ada.headers['Cache-Status'], undefined);
    // Calls at the same time do not share the running one either.
    await Promise.all([get('/profiles/own/data'), get('/profiles/own/data')]);
    assert.equal(runs.count, 5);
    assert.equal(warned.mock.calls[0]?.[0], 'leyyo.caller.cache.anonymous');
    warned.mockRestore();
  });

  test('[caller-t440] no-store, no-cache and (on a shared route) private of the handler win: the answer is not kept', async () => {
    await open();
    for (const rule of ['no-store', 'No-Cache', 'private, max-age=60']) {
      runs.count = 0;
      const path = `/profiles/rules/shared?cache-control=${encodeURIComponent(rule)}`;
      const first = await get(path);
      const second = await get(path);
      assert.equal(first.body, 'rules 1', rule);
      assert.equal(second.body, 'rules 2', rule);
      assert.equal(headerOf(first, 'cache-control'), rule);
      assert.equal(first.headers['Cache-Status'], undefined);
    }
    // `private` is what an answer of one caller is anyway, so it is kept there.
    runs.count = 0;
    const own = '/profiles/rules/own?cache-control=private';
    await get(own, { user: 'ada' });
    assert.equal((await get(own, { user: 'ada' })).body, 'rules 1');
  });

  test('[caller-t441] an answer whose Vary names a header outside the key is not kept', async () => {
    await open();
    for (const vary of ['Shop-Plan', 'Accept, Shop-Plan', '*']) {
      runs.count = 0;
      const path = `/profiles/rules/shared?vary=${encodeURIComponent(vary)}`;
      const first = await get(path);
      assert.equal((await get(path)).body, 'rules 2', vary);
      assert.equal(headerOf(first, 'vary'), vary);
    }
    runs.count = 0;
    const known = '/profiles/rules/shared?vary=shop-region';
    await get(known);
    const hit = await get(known);
    assert.equal(hit.body, 'rules 1');
    assert.equal(hit.headers['Cache-Status'], 'leyyo; hit');
  });

  test('[caller-t412] errors, answers that set a cookie and calls with no-store are never kept; no-cache runs again', async () => {
    await open();
    await get('/profiles/missing', { user: 'ada' });
    const missing = await get('/profiles/missing', { user: 'ada' });
    assert.equal(missing.status, 404);
    assert.equal(runs.count, 2);
    await get('/profiles/session/start', { user: 'ada' });
    await get('/profiles/session/start', { user: 'ada' });
    assert.equal(runs.count, 4);
    await get('/profiles/7', { user: 'ada', 'cache-control': 'no-store' });
    await get('/profiles/7', { user: 'ada' });
    assert.equal(runs.count, 6);
    const fresh = await get('/profiles/7', { user: 'ada', 'cache-control': 'no-cache' });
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

  test('[caller-t437] a plain object of the declared type has its personal fields sealed too', async () => {
    await open();
    const store = memoryResponseStore({ maxEntries: 10 });
    const kept: string[] = [];
    responseCache.use({
      get: (key) => store.get(key),
      set: (key, value, ttlSeconds) => {
        kept.push(value);
        return store.set(key, value, ttlSeconds);
      },
    });
    const first = await get('/profiles/7/plain', { user: 'ada' });
    const second = await get('/profiles/7/plain', { user: 'ada' });
    assert.equal(runs.count, 1);
    assert.deepEqual(second.body, first.body);
    assert.equal((second.body as { email?: unknown }).email, 'ada@shop.example');
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.includes('ada@shop.example'), false);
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

describe('the answer control of the server', () => {
  test('[caller-t450] a miss and a hit write on it, and what the server writes on the wrapped one reaches it', async () => {
    const answered = async (): Promise<ServerControl> => {
      const control = new ServerControl();
      await inCall({ path: '/control' }, async (ctx) => {
        ctx.setLocal(HTTP_RESPONSE, control);
        const options = { isShared: true, maxAgeSeconds: 60 };
        await registry.get(CacheResponse).invoke(ctx, options, () => {
          const inner = ctx.find(HTTP_RESPONSE);
          inner?.setHeader('Content-Language', 'tr');
          return Promise.resolve('news');
        });
        const wrapped = ctx.find(HTTP_RESPONSE);
        assert.ok(wrapped instanceof ServerControl);
        wrapped.after = 'tr';
      });
      return control;
    };
    const miss = await answered();
    const hit = await answered();
    for (const control of [miss, hit]) {
      assert.equal(control.after, 'tr');
      testMatch.like(control.headers, { 'Cache-Control': 'public, max-age=60' });
    }
    assert.equal(miss.headers['Content-Language'], 'tr');
    assert.match(hit.headers['Cache-Status'] ?? '', /hit/);
  });
});
