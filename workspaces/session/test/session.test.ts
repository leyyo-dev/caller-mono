import { afterEach, describe, test, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  backgroundWork,
  config,
  Container,
  DeveloperError,
  lifecycleExtensions,
  logger,
  NotFoundError,
  registry,
  TooManyRequestsError,
} from '@leyyo/core';
import { caller } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { RateLimit, rateLimiter } from '@leyyo/caller-limit';
import {
  CallerSession,
  CallerSessionId,
  sessions,
  sessionStores,
  type SessionCollection,
} from '@leyyo/caller-session';
import { inCall, type SetCookie } from '../../../test/support.ts';

/** One call through the middleware with `cookie`; `handler` stands for the route. */
async function call(
  cookie: string | undefined,
  handler: (ctx: HandlerContext) => unknown,
): Promise<{ set: SetCookie[]; error?: unknown }> {
  const { result, answer } = await inCall(
    cookie === undefined ? {} : { headers: { cookie } },
    async (ctx): Promise<{ error?: unknown }> => {
      const error = await testTool.rejectionOf(() =>
        registry.get(CallerSession).invoke(ctx, undefined, () => Promise.resolve(handler(ctx))),
      );
      return error === undefined ? {} : { error };
    },
  );
  return { set: answer.cookies, ...result };
}

afterEach(() => {
  vi.useRealTimers();
  logger.$testReset();
  config.$testReset();
  sessions.settings.$testReset();
  cookieJar.settings.$testReset();
  sessions.$testReset();
  rateLimiter.settings.$testReset();
  rateLimiter.$testReset();
  backgroundWork.$testReset();
});

/** The `caller.sessionId` that `@CallerSessionId()` writes for a call with `cookie`. */
async function identified(cookie: string): Promise<string | undefined> {
  const { result } = await inCall({ headers: { cookie } }, async (ctx) => {
    await registry.get(CallerSessionId).invoke(ctx, undefined);
    return caller.sessionId;
  });
  return result;
}

describe('sessions', () => {
  test('[caller-t185] a value set in one call is there in the next one, through the cookie', async () => {
    const first = await call(undefined, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
      sessions.of(ctx).set('cart', [1, 2]);
    });
    const cookie = first.set[0];
    assert.equal(cookie?.name, 'sid');
    testMatch.like(cookie.options, { httpOnly: true, secure: true, maxAge: 86_400 });
    await call(`sid=${cookie.value}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
      testMatch.same(sessions.of(ctx).get('cart'), [1, 2]);
    });
  });

  test('[caller-t186] a call that keeps nothing sets no cookie; a failed call writes nothing', async () => {
    testMatch.same((await call(undefined, () => undefined)).set, []);
    const failed = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
      throw new Error('broken');
    });
    assert.notEqual(failed.error, undefined);
    testMatch.same(failed.set, []);
  });

  test('[caller-t187] with cookie secrets the id is signed, and an unsigned id is not taken', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const value = first.set[0]?.value ?? '';
    assert.equal(value.startsWith('s:'), true);
    await call(`sid=${encodeURIComponent(value)}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('user'), 'u1');
    });
    const id = value.slice(2, value.lastIndexOf('.'));
    await call(`sid=${id}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
  });

  test('[caller-t188] regenerate gives a new id for the same values; destroy deletes the cookie', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const old = first.set[0]?.value ?? '';
    const regenerated = await call(`sid=${old}`, (ctx) => {
      sessions.of(ctx).regenerate();
    });
    const fresh = regenerated.set[0]?.value ?? '';
    assert.notEqual(fresh, old);
    await call(`sid=${old}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    const destroyed = await call(`sid=${fresh}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('user'), 'u1');
      sessions.of(ctx).destroy();
    });
    testMatch.like(destroyed.set[0]?.options, { maxAge: 0 });
  });

  test('[caller-t189] the document store keeps sessions in a collection', async () => {
    const rows = new Map<string, unknown>();
    const collection: SessionCollection = {
      get: (key) => Promise.resolve(rows.has(key) ? { value: rows.get(key) } : undefined),
      upsert: (key, value) => {
        rows.set(key, value);
        return Promise.resolve(key);
      },
      replace: (key, value) => {
        rows.set(key, value);
        return Promise.resolve(key);
      },
      remove: (key) => {
        rows.delete(key);
        return Promise.resolve();
      },
    };
    sessions.useStore(sessionStores.document(collection));
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    assert.equal(rows.size, 1);
    await call(`sid=${first.set[0]?.value ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('n'), 1);
    });
  });

  test('[caller-t190] a rolling call never brings back a session another call ended', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const cookie = `sid=${first.set[0]?.value ?? ''}`;
    // A slow call of the session; a logout ends it while the slow call runs.
    const slow = await call(cookie, async (ctx) => {
      assert.equal(sessions.of(ctx).get('user'), 'u1');
      await call(cookie, (inner) => {
        sessions.of(inner).destroy();
      });
    });
    testMatch.same(slow.set, []);
    await call(cookie, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
  });

  test('[caller-t191] an ended session is deleted when it is met; the document store updates by replace', async () => {
    const rows = new Map<string, unknown>();
    const collection: SessionCollection = {
      get: (key) => Promise.resolve(rows.has(key) ? { value: rows.get(key) } : undefined),
      upsert: (key, value) => {
        rows.set(key, value);
        return Promise.resolve(key);
      },
      replace: (key, value) => {
        if (!rows.has(key)) {
          return Promise.reject(new NotFoundError());
        }
        rows.set(key, value);
        return Promise.resolve(key);
      },
      remove: (key) => {
        rows.delete(key);
        return Promise.resolve();
      },
    };
    sessions.useStore(sessionStores.document(collection));
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    const cookie = `sid=${first.set[0]?.value ?? ''}`;
    assert.equal((await call(cookie, () => undefined)).set.length, 1);
    rows.clear();
    testMatch.same((await call(cookie, () => undefined)).set, []);
    assert.equal(rows.size, 0);
    sessions.settings.configure({ ttlMs: 1 });
    const short = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 2);
    });
    assert.equal(rows.size, 1);
    await testTool.settle(5);
    await call(`sid=${short.set[0]?.value ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    assert.equal(rows.size, 0);
  });

  test('[caller-t192] with CALLER_COOKIE=off sessions refuse instead of taking unsigned ids', async () => {
    config.load({
      sources: [testTool.source({ CALLER_COOKIE: 'off', CALLER_COOKIE_SECRETS: 'secret' })],
    });
    const { error } = await call('sid=forged', () => undefined);
    assert.ok(error instanceof DeveloperError);
    testMatch.like(error, { code: 'leyyo.caller.session.cookie-off' });
  });

  test('[caller-t193] the session id is caller.sessionId: after load, regenerate and destroy', async () => {
    const first = await call(undefined, (ctx) => {
      assert.equal(caller.sessionId, sessions.of(ctx).id);
      sessions.of(ctx).set('user', 'u1');
    });
    const old = first.set[0]?.value ?? '';
    await call(`sid=${old}`, (ctx) => {
      assert.equal(caller.sessionId, old);
      sessions.of(ctx).regenerate();
      assert.equal(caller.sessionId, sessions.of(ctx).id);
      assert.notEqual(caller.sessionId, old);
      sessions.of(ctx).destroy();
      assert.equal(caller.sessionId, undefined);
    });
  });

  test('[caller-t194] @CallerSessionId writes the cookie id before the checks; a token id wins', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first.set[0]?.value ?? '';
    /** Runs the enricher, then the session, with `tokenId` set first as a token check would. */
    const run = (tokenId: string | undefined): Promise<(string | undefined)[]> =>
      inCall({ method: 'POST', headers: { cookie: `sid=${id}` } }, async (ctx) => {
        if (tokenId !== undefined) {
          caller.set('sessionId', tokenId);
        }
        await registry.get(CallerSessionId).invoke(ctx, undefined);
        const seen = [caller.sessionId];
        await registry.get(CallerSession).invoke(ctx, undefined, () => {
          seen.push(caller.sessionId);
          sessions.of(ctx).regenerate();
          seen.push(caller.sessionId);
          return Promise.resolve();
        });
        return seen;
      }).then((r) => r.result);
    const [early, loaded, regenerated] = await run(undefined);
    assert.equal(early, id);
    assert.equal(loaded, id);
    assert.notEqual(regenerated, id);
    testMatch.same(await run('jwt-sid'), ['jwt-sid', 'jwt-sid', 'jwt-sid']);
  });

  test('[caller-t195] the memory store deletes ended sessions every sweep, without waiting for their id', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const store = sessionStores.memory();
    sessions.useStore(store);
    sessions.settings.configure({ ttlMs: 10_000, sweepIntervalMs: 60_000 });
    for (let index = 0; index < 3; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    assert.equal(store.size, 3);
    await vi.advanceTimersByTimeAsync(30_000);
    assert.equal(store.size, 3);
    await vi.advanceTimersByTimeAsync(31_000);
    assert.equal(store.size, 0);
    sessions.close();
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 9);
    });
    await vi.advanceTimersByTimeAsync(600_000);
    assert.equal(store.size, 1);
  });

  test('[caller-t196] a full memory store evicts the session that ends first, counted and logged', async () => {
    const lines = logger.$testCapture();
    const store = sessionStores.memory({ maxRecords: 3 });
    sessions.useStore(store);
    const ids: string[] = [];
    for (let index = 0; index < 5; index++) {
      const { set } = await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
      ids.push(set[0]?.value ?? '');
    }
    assert.equal(store.size, 3);
    assert.equal(store.evicted, 2);
    await call(`sid=${ids[0] ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    await call(`sid=${ids[4] ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('n'), 4);
    });
    const full = lines.filter((l) => l.message === 'session store full, sessions evicted');
    assert.equal(full.length, 1);
    testMatch.like(full[0]?.fields, { maxRecords: 3 });
  });

  test('[caller-t197] the memory store warns once outside a local run; never on a developer machine', async () => {
    const lines = logger.$testCapture();
    const warned = (): number =>
      lines.filter((l) => l.message === 'sessions are kept in the memory of the process').length;
    config.load({ sources: [testTool.source({ IS_LOCAL: 'false' })] });
    for (let index = 0; index < 2; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    assert.equal(warned(), 1);
    sessions.$testReset();
    config.$testReset();
    config.load({ sources: [testTool.source({ IS_LOCAL: 'true' })] });
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    assert.equal(warned(), 1);
  });

  test('[caller-t198] the document store deletes ended sessions in batches; without find it warns once', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const lines = logger.$testCapture();
    const rows = new Map<string, { expiresAt: number }>();
    const queries: unknown[] = [];
    const collection: SessionCollection = {
      get: (key) => Promise.resolve(rows.has(key) ? { value: rows.get(key) } : undefined),
      upsert: (key, value) => {
        rows.set(key, value as { expiresAt: number });
        return Promise.resolve(key);
      },
      replace: (key, value) => {
        rows.set(key, value as { expiresAt: number });
        return Promise.resolve(key);
      },
      remove: (key) => {
        if (!rows.delete(key)) {
          return Promise.reject(new NotFoundError());
        }
        return Promise.resolve();
      },
      find: (query) => {
        queries.push(query);
        const now = query.where[0]?.values[0] ?? 0;
        return Promise.resolve(
          [...rows]
            .filter(([, value]) => value.expiresAt < now)
            .slice(0, query.limit)
            .map(([key]) => ({ key })),
        );
      },
    };
    sessions.useStore(sessionStores.document(collection));
    sessions.settings.configure({ ttlMs: 10_000, sweepIntervalMs: 60_000, sweepBatch: 2 });
    for (let index = 0; index < 3; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    assert.equal(rows.size, 3);
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(rows.size, 1);
    testMatch.like(queries[0], {
      where: [{ path: 'expiresAt', op: 'lt' }],
      limit: 2,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(rows.size, 0);
    sessions.$testReset();
    const withoutFind: SessionCollection = {
      get: (key) => collection.get(key),
      upsert: (key, value) => collection.upsert(key, value),
      replace: (key, value) => collection.replace(key, value),
      remove: (key) => collection.remove(key),
    };
    sessions.useStore(sessionStores.document(withoutFind));
    for (let index = 0; index < 2; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    const cannot = lines.filter((l) => l.message === 'session store cannot delete ended sessions');
    assert.equal(cannot.length, 1);
  });

  test('[caller-t199] the lifecycle stops the sweep after the drain', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const store = sessionStores.memory();
    sessions.useStore(store);
    sessions.settings.configure({ ttlMs: 10_000, sweepIntervalMs: 60_000 });
    const detach = lifecycleExtensions
      .list()
      .find((e) => e.name === 'leyyo.caller.sessions')
      ?.attach(new Container({ classes: [] }));
    assert.ok(detach);
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    detach();
    await vi.advanceTimersByTimeAsync(600_000);
    assert.equal(store.size, 1);
  });

  test('[caller-t201] a sweep the store never answers is given up after sweepTimeoutMs; the next one runs', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    const lines = logger.$testCapture();
    let sweeps = 0;
    const store = sessionStores.memory();
    sessions.useStore({
      get: (id) => store.get(id),
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      destroy: (id) => store.destroy(id),
      sweep: () => {
        sweeps++;
        // A database that never answers.
        return new Promise<number>(() => undefined);
      },
    });
    sessions.settings.configure({ sweepIntervalMs: 60_000, sweepTimeoutMs: 10_000 });
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(sweeps, 1);
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(sweeps, 2);
    const timedOut = lines.filter(
      (l) => l.message === 'session sweep timed out; the next sweep starts again',
    );
    assert.ok(timedOut.length >= 1);
    testMatch.like(timedOut[0]?.fields, { timeoutMs: 10_000 });
  });

  test('[caller-t234] a running sweep is deferred work of backgroundWork, so the stop waits for it', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    let release!: (deleted: number) => void;
    const store = sessionStores.memory();
    sessions.useStore({
      get: (id) => store.get(id),
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      destroy: (id) => store.destroy(id),
      sweep: () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    });
    sessions.settings.configure({ sweepIntervalMs: 60_000 });
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    assert.equal(backgroundWork.pending, 0);
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(backgroundWork.pending, 1);
    release(0);
    await backgroundWork.settle();
    assert.equal(backgroundWork.pending, 0);
  });

  test('[caller-t203] a store that fails to save after the handler is logged; the call keeps its answer', async () => {
    const lines = logger.$testCapture();
    const store = sessionStores.memory();
    sessions.useStore({
      get: (id) => store.get(id),
      set: () => Promise.reject(new Error('store down')),
      update: () => Promise.reject(new Error('store down')),
      destroy: (id) => store.destroy(id),
    });
    const { result } = await inCall({}, (ctx) =>
      registry.get(CallerSession).invoke(ctx, undefined, () => {
        sessions.of(ctx).set('user', 'u1');
        return Promise.resolve('done');
      }),
    );
    assert.equal(result, 'done');
    const failed = lines.filter((l) => l.message === 'session could not be saved after the call');
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.level, 'error');
  });

  test('[caller-t204] a rolling session ends maxLifetimeMs after its creation however often it is used', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    sessions.settings.configure({ ttlMs: 60_000, maxLifetimeMs: 150_000, sweepIntervalMs: 0 });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    testMatch.like(first.set[0]?.options, { maxAge: 60 });
    let cookie = `sid=${first.set[0]?.value ?? ''}`;
    // Used every 50 seconds: the idle time never runs out.
    for (const step of [1, 2]) {
      vi.advanceTimersByTime(50_000);
      const used = await call(cookie, (ctx) => {
        assert.equal(sessions.of(ctx).isNew, false);
        if (step === 2) {
          // regenerate keeps the creation time.
          sessions.of(ctx).regenerate();
        }
      });
      cookie = `sid=${used.set[0]?.value ?? ''}`;
      // The cookie never outlives the session: 100 s after creation 50 s are left.
      testMatch.like(used.set[0]?.options, { maxAge: step === 1 ? 60 : 50 });
    }
    vi.advanceTimersByTime(50_000);
    await call(cookie, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
      assert.equal(sessions.of(ctx).get('user'), undefined);
    });
  });
});

describe('session ids the limiter counts', () => {
  test('[caller-t228] only the id of a stored session that has not ended goes into caller.sessionId', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    sessions.settings.configure({ ttlMs: 60_000, sweepIntervalMs: 0 });
    // Unsigned ids: one the client made up is not written.
    assert.equal(await identified('sid=made-up-by-the-client'), undefined);
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first.set[0]?.value ?? '';
    assert.equal(await identified(`sid=${id}`), id);
    // An ended session's id is not written either.
    vi.advanceTimersByTime(61_000);
    assert.equal(await identified(`sid=${id}`), undefined);
    // Signed ids: a signed id of a session that was destroyed (a logout) is not written.
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const signed = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u2');
    });
    const cookie = `sid=${encodeURIComponent(signed.set[0]?.value ?? '')}`;
    assert.notEqual(await identified(cookie), undefined);
    await call(cookie, (ctx) => {
      sessions.of(ctx).destroy();
    });
    assert.equal(await identified(cookie), undefined);
  });

  test('[caller-t229] random session ids get no counters of their own: by session falls back to the IP', async () => {
    const options = { points: 3, windowMs: 60_000, by: 'session' as const };
    /** A call with a fresh random session id from `ip`, through the enricher and the limiter. */
    const attempt = async (ip: string, cookie = `sid=${randomUUID()}`): Promise<unknown> =>
      (
        await inCall({ headers: { cookie } }, async (ctx) => {
          caller.set('ip', ip);
          await registry.get(CallerSessionId).invoke(ctx, undefined);
          return testTool.rejectionOf(() => registry.get(RateLimit).invoke(ctx, options));
        })
      ).result;
    for (let index = 0; index < 3; index++) {
      assert.equal(await attempt('192.0.2.1'), undefined);
    }
    assert.ok((await attempt('192.0.2.1')) instanceof TooManyRequestsError);
    // A stored session keeps its own counter, apart from its IP's.
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const cookie = `sid=${first.set[0]?.value ?? ''}`;
    assert.equal(await attempt('192.0.2.1', cookie), undefined);
  });

  test('[caller-t230] @CallerSessionId and @CallerSession read the store once per call', async () => {
    const store = sessionStores.memory();
    let reads = 0;
    sessions.useStore({
      ...store,
      get: (id) => {
        reads++;
        return store.get(id);
      },
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      destroy: (id) => store.destroy(id),
    });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first.set[0]?.value ?? '';
    reads = 0;
    const { result } = await inCall({ headers: { cookie: `sid=${id}` } }, async (ctx) => {
      await registry.get(CallerSessionId).invoke(ctx, undefined);
      return registry
        .get(CallerSession)
        .invoke(ctx, undefined, () => Promise.resolve(sessions.of(ctx).get('user')));
    });
    assert.equal(result, 'u1');
    assert.equal(reads, 1);
  });
});
