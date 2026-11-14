import { afterEach, describe, expect, it } from 'vitest';
import type { HandlerContext } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { config, DeveloperError, NotFoundError, registry } from '@leyyo/core';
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
});
