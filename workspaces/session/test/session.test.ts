import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandlerContext } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { config, DeveloperError, logger, NotFoundError, registry } from '@leyyo/core';
import { caller } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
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
});

describe('[1.1] sessions', () => {
  it('[1.1.1] a value set in one call is there in the next one, through the cookie', async () => {
    const first = await call(undefined, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
      sessions.of(ctx).set('cart', [1, 2]);
    });
    const cookie = first.set[0];
    expect(cookie?.name).toBe('sid');
    expect(cookie?.options).toMatchObject({ httpOnly: true, secure: true, maxAge: 86_400 });
    await call(`sid=${cookie?.value ?? ''}`, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(false);
      expect(sessions.of(ctx).get('cart')).toEqual([1, 2]);
    });
  });

  it('[1.1.2] a call that keeps nothing sets no cookie; a failed call writes nothing', async () => {
    expect((await call(undefined, () => undefined)).set).toEqual([]);
    const failed = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
      throw new Error('broken');
    });
    expect(failed.error).toBeDefined();
    expect(failed.set).toEqual([]);
  });

  it('[1.1.3] with cookie secrets the id is signed, and an unsigned id is not taken', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const value = first.set[0]?.value ?? '';
    expect(value.startsWith('s:')).toBe(true);
    await call(`sid=${encodeURIComponent(value)}`, (ctx) => {
      expect(sessions.of(ctx).get('user')).toBe('u1');
    });
    const id = value.slice(2, value.lastIndexOf('.'));
    await call(`sid=${id}`, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
    });
  });

  it('[1.1.4] regenerate gives a new id for the same values; destroy deletes the cookie', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const old = first.set[0]?.value ?? '';
    const regenerated = await call(`sid=${old}`, (ctx) => {
      sessions.of(ctx).regenerate();
    });
    const fresh = regenerated.set[0]?.value ?? '';
    expect(fresh).not.toBe(old);
    await call(`sid=${old}`, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
    });
    const destroyed = await call(`sid=${fresh}`, (ctx) => {
      expect(sessions.of(ctx).get('user')).toBe('u1');
      sessions.of(ctx).destroy();
    });
    expect(destroyed.set[0]?.options).toMatchObject({ maxAge: 0 });
  });

  it('[1.1.5] the document store keeps sessions in a collection', async () => {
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
    expect(rows.size).toBe(1);
    await call(`sid=${first.set[0]?.value ?? ''}`, (ctx) => {
      expect(sessions.of(ctx).get('n')).toBe(1);
    });
  });

  it('[1.1.6] a rolling call never brings back a session another call ended', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const cookie = `sid=${first.set[0]?.value ?? ''}`;
    // A slow call of the session; a logout ends it while the slow call runs.
    const slow = await call(cookie, async (ctx) => {
      expect(sessions.of(ctx).get('user')).toBe('u1');
      await call(cookie, (inner) => {
        sessions.of(inner).destroy();
      });
    });
    expect(slow.set).toEqual([]);
    await call(cookie, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
    });
  });

  it('[1.1.7] an ended session is deleted when it is met; the document store updates by replace', async () => {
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
    expect((await call(cookie, () => undefined)).set).toHaveLength(1);
    rows.clear();
    expect((await call(cookie, () => undefined)).set).toEqual([]);
    expect(rows.size).toBe(0);
    sessions.settings.configure({ ttlMs: 1 });
    const short = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 2);
    });
    expect(rows.size).toBe(1);
    await testTool.settle(5);
    await call(`sid=${short.set[0]?.value ?? ''}`, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
    });
    expect(rows.size).toBe(0);
  });

  it('[1.1.8] with CALLER_COOKIE=off sessions refuse instead of taking unsigned ids', async () => {
    config.load({
      sources: [testTool.source({ CALLER_COOKIE: 'off', CALLER_COOKIE_SECRETS: 'secret' })],
    });
    const { error } = await call('sid=forged', () => undefined);
    expect(error).toBeInstanceOf(DeveloperError);
    expect(error).toMatchObject({ code: 'leyyo.caller.session.cookie-off' });
  });

  it('[1.1.9] the session id is caller.sessionId: after load, regenerate and destroy', async () => {
    const first = await call(undefined, (ctx) => {
      expect(caller.sessionId).toBe(sessions.of(ctx).id);
      sessions.of(ctx).set('user', 'u1');
    });
    const old = first.set[0]?.value ?? '';
    await call(`sid=${old}`, (ctx) => {
      expect(caller.sessionId).toBe(old);
      sessions.of(ctx).regenerate();
      expect(caller.sessionId).toBe(sessions.of(ctx).id);
      expect(caller.sessionId).not.toBe(old);
      sessions.of(ctx).destroy();
      expect(caller.sessionId).toBeUndefined();
    });
  });

  it('[1.1.10] @CallerSessionId writes the cookie id before the checks; a token id wins', async () => {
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
    expect(early).toBe(id);
    expect(loaded).toBe(id);
    expect(regenerated).not.toBe(id);
    expect(await run('jwt-sid')).toEqual(['jwt-sid', 'jwt-sid', 'jwt-sid']);
  });

  it('[1.1.11] the memory store deletes ended sessions every sweep, without waiting for their id', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const store = sessionStores.memory();
    sessions.useStore(store);
    sessions.settings.configure({ ttlMs: 10_000, sweepIntervalMs: 60_000 });
    for (let index = 0; index < 3; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    expect(store.size).toBe(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(store.size).toBe(3);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(store.size).toBe(0);
    sessions.close();
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 9);
    });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(store.size).toBe(1);
  });

  it('[1.1.12] a full memory store evicts the session that ends first, counted and logged', async () => {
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
    expect(store.size).toBe(3);
    expect(store.evicted).toBe(2);
    await call(`sid=${ids[0] ?? ''}`, (ctx) => {
      expect(sessions.of(ctx).isNew).toBe(true);
    });
    await call(`sid=${ids[4] ?? ''}`, (ctx) => {
      expect(sessions.of(ctx).get('n')).toBe(4);
    });
    const full = lines.filter((l) => l.message === 'session store full, sessions evicted');
    expect(full).toHaveLength(1);
    expect(full[0]?.fields).toMatchObject({ maxRecords: 3 });
  });

  it('[1.1.13] the memory store warns once outside a local run; never on a developer machine', async () => {
    const lines = logger.$testCapture();
    const warned = (): number =>
      lines.filter((l) => l.message === 'sessions are kept in the memory of the process').length;
    config.load({ sources: [testTool.source({ IS_LOCAL: 'false' })] });
    for (let index = 0; index < 2; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
    }
    expect(warned()).toBe(1);
    sessions.$testReset();
    config.$testReset();
    config.load({ sources: [testTool.source({ IS_LOCAL: 'true' })] });
    await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    expect(warned()).toBe(1);
  });

  it('[1.1.14] the document store deletes ended sessions in batches; without find it warns once', async () => {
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
    expect(rows.size).toBe(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(rows.size).toBe(1);
    expect(queries[0]).toMatchObject({
      where: [{ path: 'expiresAt', op: 'lt' }],
      limit: 2,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(rows.size).toBe(0);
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
    expect(cannot).toHaveLength(1);
  });
});
