import { afterEach, describe, test, vi, onTestFinished } from 'vitest';
import { randomUUID } from 'node:crypto';
import { AssertionError, strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  auditSignal,
  type AuditSignalEvent,
  backgroundWork,
  config,
  Container,
  DeveloperError,
  developerWarnings,
  lifecycleExtensions,
  logger,
  registry,
  TooManyRequestsError,
  UnauthorizedError,
} from '@leyyo/core';
import { caller, userSignOut } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { RateLimit, rateLimiter } from '@leyyo/caller-limit';
import {
  CallerSession,
  CallerSessionId,
  sessions,
  sessionStores,
  type SessionStore,
} from '@leyyo/caller-session';
import { HTTP_RESPONSE } from '@leyyo/server';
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
  // An assertion of `handler` fails the test; only the route's own errors are answered.
  if (result.error instanceof AssertionError) {
    throw result.error;
  }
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
  developerWarnings.$testReset();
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
    assert.equal(cookie?.name, '__Host-sid');
    testMatch.like(cookie.options, { httpOnly: true, secure: true, maxAge: 86_400 });
    await call(`__Host-sid=${cookie.value}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
      testMatch.same(sessions.of(ctx).get('cart'), [1, 2]);
    });
  });

  test('[caller-t384] a secure session cookie is __Host-sid at Path=/; a plain sid planted by a sibling host is never read', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    const cookie = first.set[0];
    assert.equal(cookie?.name, '__Host-sid');
    testMatch.like(cookie.options, { path: '/', secure: true });
    assert.equal(cookie.options?.domain, undefined);
    // A sibling host plants its own session under the plain name (the cookies of this test are
    // not signed, so the plain id is what a session cookie holds).
    let isNew: boolean | undefined;
    const planted = await call(`sid=${cookie.value}`, (ctx) => {
      isNew = sessions.of(ctx).isNew;
    });
    assert.equal(planted.error, undefined);
    assert.equal(isNew, true);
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
    await call(`__Host-sid=${encodeURIComponent(value)}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('user'), 'u1');
    });
    const id = value.slice(2, value.lastIndexOf('.'));
    await call(`__Host-sid=${id}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
  });

  test('[caller-t188] regenerate gives a new id for the same values; destroy deletes the cookie', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const old = first.set[0]?.value ?? '';
    const regenerated = await call(`__Host-sid=${old}`, (ctx) => {
      sessions.of(ctx).regenerate();
    });
    const fresh = regenerated.set[0]?.value ?? '';
    assert.notEqual(fresh, old);
    await call(`__Host-sid=${old}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    const destroyed = await call(`__Host-sid=${fresh}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('user'), 'u1');
      sessions.of(ctx).destroy();
    });
    testMatch.like(destroyed.set[0]?.options, { maxAge: 0 });
  });

  test('[caller-t453] destroy ends the session of a call that then fails, in the store and in the browser', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('role', 'admin');
    });
    const id = first.set[0]?.value ?? '';
    const kicked = await call(`__Host-sid=${id}`, (ctx) => {
      sessions.of(ctx).destroy();
      throw new UnauthorizedError();
    });
    assert.ok(kicked.error instanceof UnauthorizedError);
    assert.equal(kicked.set[0]?.options?.maxAge, 0);
    assert.equal(await sessions.get().get(id), undefined);
  });

  test('[caller-t454] regenerate moves the session of a call that then fails to the new id, without what the call wrote', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    const id = first.set[0]?.value ?? '';
    const failed = await call(`__Host-sid=${id}`, (ctx) => {
      sessions.signIn(ctx).set('role', 'admin');
      throw new UnauthorizedError();
    });
    assert.equal(await sessions.get().get(id), undefined);
    const fresh = failed.set[0]?.value ?? '';
    assert.notEqual(fresh, '');
    const record = await sessions.get().get(fresh);
    testMatch.same(record?.data, { cart: [1] });
    assert.equal(record?.isSignedIn, undefined);
    // A new session has nothing to move, and a failed store never hides the error of the call.
    const none = await call(undefined, (ctx) => {
      sessions.of(ctx).regenerate();
      throw new UnauthorizedError();
    });
    testMatch.same(none.set, []);
    logger.$testCapture();
    vi.spyOn(sessions.get(), 'destroy').mockRejectedValue(new Error('store is away'));
    const away = await call(`__Host-sid=${fresh}`, (ctx) => {
      sessions.of(ctx).destroy();
      throw new UnauthorizedError();
    });
    assert.ok(away.error instanceof UnauthorizedError);
  });

  test('[caller-t508] an audit trail is told a sign-in once its session is stored, and the sign-out of a user, never the session id', async () => {
    const told: AuditSignalEvent[] = [];
    onTestFinished(auditSignal.listen({ name: 'test', report: (e) => told.push(e) }));
    const signedIn = await call(undefined, (ctx) => {
      sessions.signIn(ctx, { userId: 'u-1' }).set('role', 'rider');
      assert.equal(told.length, 0);
    });
    const cookie = `__Host-sid=${signedIn.set[0]?.value ?? ''}`;
    testMatch.same(told.splice(0), [{ action: 'user.sign-in', kind: 'sign-in', user: 'u-1' }]);
    // A call that failed signed nobody in; an anonymous session has nobody to sign out.
    await call(undefined, (ctx) => {
      sessions.signIn(ctx, { userId: 'u-2' }).set('role', 'rider');
      throw new UnauthorizedError();
    });
    const anonymous = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    await call(`__Host-sid=${anonymous.set[0]?.value ?? ''}`, (ctx) => {
      sessions.of(ctx).destroy();
    });
    testMatch.same(told, []);
    await call(cookie, (ctx) => {
      sessions.of(ctx).destroy();
    });
    testMatch.same(told, [{ action: 'user.sign-out', kind: 'sign-out', user: 'u-1' }]);
  });

  test('[caller-t455] a call that only read moves the end of the session and leaves what another call wrote meanwhile', async () => {
    const first = await call(undefined, (ctx) => {
      const session = sessions.of(ctx);
      session.set('role', 'admin');
      session.set('coupon', 'c1');
    });
    const id = first.set[0]?.value ?? '';
    const cookie = `__Host-sid=${id}`;
    const before = (await sessions.get().get(id))?.expiresAt ?? 0;
    await testTool.settle(5);
    const slow = await call(cookie, async (ctx) => {
      assert.equal(sessions.of(ctx).get('role'), 'admin');
      await call(cookie, (other) => {
        const session = sessions.of(other);
        session.set('role', 'viewer');
        session.delete('coupon');
      });
    });
    assert.equal(slow.set[0]?.value, id);
    const record = await sessions.get().get(id);
    testMatch.same(record?.data, { role: 'viewer' });
    assert.ok((record?.expiresAt ?? 0) > before);
  });

  test('[caller-t456] a store without touch gets the values it holds now, not those of the start of the call', async () => {
    const memory = sessionStores.memory();
    const store: SessionStore = {
      get: (id) => memory.get(id),
      set: (id, record) => memory.set(id, record),
      update: (id, record) => memory.update(id, record),
      destroy: (id) => memory.destroy(id),
      destroyOf: (userId) => memory.destroyOf(userId),
    };
    sessions.attach('main', store);
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    const id = first.set[0]?.value ?? '';
    await call(`__Host-sid=${id}`, async (ctx) => {
      assert.equal(sessions.of(ctx).get('n'), 1);
      await call(`__Host-sid=${id}`, (other) => {
        sessions.of(other).set('n', 2);
      });
    });
    testMatch.same((await store.get(id))?.data, { n: 2 });
  });

  test('[caller-t457] a value changed in place is written too', async () => {
    const memory = sessionStores.memory();
    // A store of a database: what it hands out and takes is a copy.
    const store: SessionStore = {
      get: async (id) => structuredClone(await memory.get(id)),
      set: (id, record) => memory.set(id, structuredClone(record)),
      update: (id, record) => memory.update(id, structuredClone(record)),
      touch: (id, end) => memory.touch?.(id, end) ?? Promise.resolve(false),
      destroy: (id) => memory.destroy(id),
      destroyOf: (userId) => memory.destroyOf(userId),
    };
    sessions.attach('main', store);
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    const id = first.set[0]?.value ?? '';
    await call(`__Host-sid=${id}`, (ctx) => {
      (sessions.of(ctx).get('cart') as number[]).push(2);
    });
    testMatch.same((await store.get(id))?.data, { cart: [1, 2] });
  });

  test('[caller-t458] an answer that sets the session cookie is never one a shared cache may keep', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    const cookie = `__Host-sid=${first.set[0]?.value ?? ''}`;
    const answered = async (value: string): Promise<Record<string, string>> => {
      const { answer } = await inCall({ headers: { cookie } }, (ctx) =>
        registry.get(CallerSession).invoke(ctx, undefined, () => {
          ctx.find(HTTP_RESPONSE)?.setHeader('Cache-Control', value);
          return Promise.resolve();
        }),
      );
      assert.equal(answer.cookies.length, 1);
      return answer.headers;
    };
    testMatch.same(await answered('public, max-age=60, s-maxage=600'), {
      'Cache-Control': 'private, max-age=60',
    });
    testMatch.same(await answered('max-age=60'), { 'Cache-Control': 'private, max-age=60' });
    testMatch.same(await answered('no-store'), { 'Cache-Control': 'no-store' });
    // Without a cookie in the answer nothing changes.
    sessions.settings.configure({ isRolling: false });
    const { answer } = await inCall({ headers: { cookie } }, (ctx) =>
      registry.get(CallerSession).invoke(ctx, undefined, () => {
        ctx.find(HTTP_RESPONSE)?.setHeader('Cache-Control', 'public, max-age=60');
        return Promise.resolve();
      }),
    );
    testMatch.same(answer.headers, { 'Cache-Control': 'public, max-age=60' });
  });

  test('[caller-t190] a rolling call never brings back a session another call ended', async () => {
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const cookie = `__Host-sid=${first.set[0]?.value ?? ''}`;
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

  test('[caller-t191] an ended session is deleted when it is met; one gone from the store is not made again', async () => {
    const store = sessions.attachMemory();
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 1);
    });
    const id = first.set[0]?.value ?? '';
    const cookie = `__Host-sid=${id}`;
    assert.equal((await call(cookie, () => undefined)).set.length, 1);
    await store.destroy(id);
    testMatch.same((await call(cookie, () => undefined)).set, []);
    assert.equal(store.size, 0);
    sessions.settings.configure({ ttlMs: 1 });
    const short = await call(undefined, (ctx) => {
      sessions.of(ctx).set('n', 2);
    });
    assert.equal(store.size, 1);
    await testTool.settle(5);
    await call(`__Host-sid=${short.set[0]?.value ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    assert.equal(store.size, 0);
  });

  test('[caller-t192] with CALLER_COOKIE=off sessions refuse instead of taking unsigned ids', async () => {
    config.load({
      sources: [testTool.source({ CALLER_COOKIE: 'off', CALLER_COOKIE_SECRETS: 'secret' })],
    });
    const { error } = await call('__Host-sid=forged', () => undefined);
    assert.ok(error instanceof DeveloperError);
    testMatch.like(error, { code: 'leyyo.caller.session.cookie-off' });
  });

  test('[caller-t193] the session id is caller.sessionId: after load, regenerate and destroy', async () => {
    const first = await call(undefined, (ctx) => {
      // A new session is the caller's only once it has a value, so it is going to be stored.
      assert.equal(caller.sessionId, undefined);
      sessions.of(ctx).set('user', 'u1');
      assert.equal(caller.sessionId, sessions.of(ctx).id);
    });
    const old = first.set[0]?.value ?? '';
    await call(`__Host-sid=${old}`, (ctx) => {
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
      inCall({ method: 'POST', headers: { cookie: `__Host-sid=${id}` } }, async (ctx) => {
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
    const store = sessions.attachMemory();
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
    const store = sessions.attachMemory('main', { maxRecords: 3 });
    const ids: string[] = [];
    for (let index = 0; index < 5; index++) {
      const { set } = await call(undefined, (ctx) => {
        sessions.of(ctx).set('n', index);
      });
      ids.push(set[0]?.value ?? '');
    }
    assert.equal(store.size, 3);
    assert.equal(store.evicted, 2);
    await call(`__Host-sid=${ids[0] ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    await call(`__Host-sid=${ids[4] ?? ''}`, (ctx) => {
      assert.equal(sessions.of(ctx).get('n'), 4);
    });
    const full = lines.filter((l) => l.message === 'session store full, sessions evicted');
    assert.equal(full.length, 1);
    testMatch.like(full[0]?.fields, { maxRecords: 3 });
  });

  test('[caller-t354] a full memory store warns at most once a minute, with the sessions evicted since', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const lines = logger.$testCapture();
    const store = sessionStores.memory({ maxRecords: 1 });
    const record = (): { data: Record<string, unknown>; expiresAt: number } => ({
      data: { n: 1 },
      expiresAt: Date.now() + 600_000,
    });
    for (let index = 0; index < 4; index++) {
      await store.set(`s-${String(index)}`, record());
    }
    assert.equal(store.evicted, 3);
    const full = (): typeof lines =>
      lines.filter((l) => l.message === 'session store full, sessions evicted');
    assert.equal(full().length, 1);
    vi.setSystemTime(Date.now() + 61_000);
    await store.set('s-4', record());
    assert.equal(full().length, 2);
    testMatch.like(full()[1]?.fields, { evicted: 3 });
  });

  test('[caller-t390] a full memory store evicts the anonymous sessions first, the oldest signed-in one only without them', async () => {
    const store = sessionStores.memory({ maxRecords: 3 });
    const at = Date.now() + 600_000;
    await store.set('user-1', { data: { n: 1 }, expiresAt: at, isSignedIn: true });
    await store.set('user-2', { data: { n: 2 }, expiresAt: at, isSignedIn: true });
    // A flood of anonymous sessions only pushes out each other.
    for (let index = 0; index < 50; index++) {
      await store.set(`bot-${String(index)}`, { data: { cart: index }, expiresAt: at });
    }
    assert.equal(store.size, 3);
    assert.equal(store.evicted, 49);
    assert.equal((await store.get('user-1'))?.isSignedIn, true);
    assert.notEqual(await store.get('user-2'), undefined);
    assert.notEqual(await store.get('bot-49'), undefined);
    assert.equal(await store.get('bot-48'), undefined);
    // Signed in, it moves to the signed-in ones; without anonymous ones the oldest of them goes.
    assert.equal(await store.update('bot-49', { data: {}, expiresAt: at, isSignedIn: true }), true);
    await store.set('user-4', { data: {}, expiresAt: at, isSignedIn: true });
    assert.equal(await store.get('user-1'), undefined);
    assert.notEqual(await store.get('user-2'), undefined);
    assert.notEqual(await store.get('bot-49'), undefined);
    assert.equal(store.size, 3);
    // Destroy and sweep reach both kinds.
    await store.destroy('user-2');
    assert.equal(await store.get('user-2'), undefined);
    assert.equal(store.size, 2);
    await store.set('bot-49', { data: {}, expiresAt: 1, isSignedIn: true });
    await store.set('bot-x', { data: {}, expiresAt: 1 });
    assert.equal(await store.sweep?.(Date.now(), 10), 2);
    assert.equal(store.size, 1);
  });

  test('[caller-t391] a regenerated session, or one written with caller.userId, stays signed in through a flood of anonymous ones', async () => {
    const store = sessions.attachMemory('main', { maxRecords: 3 });
    const signedIn = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
      assert.equal(sessions.of(ctx).isSignedIn, false);
      sessions.of(ctx).regenerate();
      assert.equal(sessions.of(ctx).isSignedIn, true);
    });
    const userId = signedIn.set[0]?.value ?? '';
    const byToken = await call(undefined, (ctx) => {
      caller.set('userId', 'u-7');
      sessions.of(ctx).set('cart', [2]);
    });
    const tokenId = byToken.set[0]?.value ?? '';
    // A later call keeps it signed in without regenerating again.
    await call(`__Host-sid=${userId}`, (ctx) => {
      assert.equal(sessions.of(ctx).isSignedIn, true);
      sessions.of(ctx).set('cart', [1, 3]);
    });
    for (let index = 0; index < 20; index++) {
      await call(undefined, (ctx) => {
        sessions.of(ctx).set('cart', [index]);
      });
    }
    assert.equal(store.evicted, 19);
    await call(`__Host-sid=${userId}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
      testMatch.same(sessions.of(ctx).get('cart'), [1, 3]);
    });
    await call(`__Host-sid=${tokenId}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
    });
  });

  test('[caller-t393] sessions.signIn gives the brought session a new id and marks it signed in; the old id is gone', async () => {
    sessions.attachMemory();
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    const fixedId = first.set[0]?.value ?? '';
    const signedIn = await call(`__Host-sid=${fixedId}`, (ctx) => {
      const session = sessions.signIn(ctx);
      assert.equal(session, sessions.of(ctx));
      assert.notEqual(session.id, fixedId);
      assert.equal(session.isSignedIn, true);
      assert.equal(caller.sessionId, session.id);
      caller.set('userId', 'u-1');
    });
    const newId = signedIn.set[0]?.value ?? '';
    assert.notEqual(newId, fixedId);
    await call(`__Host-sid=${fixedId}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
    await call(`__Host-sid=${newId}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
      assert.equal(sessions.of(ctx).isSignedIn, true);
      testMatch.same(sessions.of(ctx).get('cart'), [1]);
    });
    testMatch.error({ code: 'leyyo.caller.session.off' })(
      await testTool.rejectionOf(() =>
        inCall({}, (ctx) => Promise.resolve(sessions.signIn(ctx))).then(({ result }) => result),
      ),
    );
  });

  test('[caller-t394] a user signed in on the brought anonymous session without a new id is a developer warning', async () => {
    sessions.attachMemory();
    const lines = logger.$testCapture();
    const fixations = (): number =>
      lines.filter((l) => l.error?.code === 'leyyo.caller.session.fixation').length;
    const anonymous = async (): Promise<string> =>
      (
        await call(undefined, (ctx) => {
          sessions.of(ctx).set('cart', [1]);
        })
      ).set[0]?.value ?? '';
    // A new session with a user, a regenerated one, and a call without a user: no warning.
    await call(undefined, (ctx) => {
      caller.set('userId', 'u-1');
      sessions.of(ctx).set('cart', [1]);
    });
    await call(`__Host-sid=${await anonymous()}`, (ctx) => {
      sessions.signIn(ctx);
      caller.set('userId', 'u-2');
    });
    await call(`__Host-sid=${await anonymous()}`, (ctx) => {
      sessions.of(ctx).set('cart', [2]);
    });
    assert.equal(fixations(), 0);
    // The brought anonymous session gets the user and keeps its id.
    const fixedId = await anonymous();
    await call(`__Host-sid=${fixedId}`, (ctx) => {
      caller.set('userId', 'u-3');
      sessions.of(ctx).set('user', 'u-3');
    });
    assert.equal(fixations(), 1);
    // Once stored signed in, the session is no longer reported.
    developerWarnings.$testReset();
    await call(`__Host-sid=${fixedId}`, (ctx) => {
      caller.set('userId', 'u-3');
      sessions.of(ctx).set('n', 2);
    });
    assert.equal(fixations(), 1);
  });

  test('[caller-t374] a memory store runs in development and test; elsewhere only with a reason', async () => {
    const write = (ctx: HandlerContext): void => {
      sessions.of(ctx).set('n', 1);
    };
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    testMatch.error({ code: 'leyyo.caller.session.memory-refused' })(
      (await call(undefined, write)).error,
    );
    sessions.$testReset();
    sessions.attachMemory('main', { memory: { reason: 'a preview deploy' } });
    assert.equal((await call(undefined, write)).error, undefined);
    sessions.$testReset();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_SESSION_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    assert.equal((await call(undefined, write)).error, undefined);
    assert.equal(sessions.get().isProcessLocal, true);
  });

  test('[caller-t429] an empty reason of the option never hides the variable: the memory store runs and is logged once with the reason of the variable', async () => {
    const write = (ctx: HandlerContext): void => {
      sessions.of(ctx).set('n', 1);
    };
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_SESSION_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    const warned = vi.spyOn(developerWarnings, 'warn');
    onTestFinished(() => {
      warned.mockRestore();
    });
    sessions.attachMemory('main', { memory: { reason: '' } });
    assert.equal((await call(undefined, write)).error, undefined);
    assert.equal((await call(undefined, write)).error, undefined);
    assert.deepEqual(
      warned.mock.calls
        .filter((c) => c[0] === 'leyyo.caller.session.memory.exception')
        .map((c) => c[2]?.['reason']),
      ['a preview deploy'],
    );
  });

  test('[caller-t431] before the config stage the memory store is not decided yet; after it the first call with a session is refused without a reason and keeps nothing, and logged once with one', async () => {
    const write = (ctx: HandlerContext): void => {
      sessions.of(ctx).set('n', 1);
    };
    vi.stubEnv('DEPLOY_ENV', 'production');
    const warned = vi.spyOn(developerWarnings, 'warn');
    onTestFinished(() => {
      warned.mockRestore();
      vi.unstubAllEnvs();
    });
    const exceptions = (): unknown[] =>
      warned.mock.calls
        .filter((c) => c[0] === 'leyyo.caller.session.memory.exception')
        .map((c) => c[2]?.['reason']);
    const store = sessions.attachMemory();
    // The variable cannot be read yet: the call is neither refused nor logged.
    assert.equal((await call(undefined, write)).error, undefined);
    assert.deepEqual(exceptions(), []);
    sessions.$testReset();
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const bare = sessions.attachMemory();
    for (let attempt = 0; attempt < 2; attempt++) {
      testMatch.error({ code: 'leyyo.caller.session.memory-refused' })(
        (await call(undefined, write)).error,
      );
    }
    assert.equal(bare.size, 0, 'a refused store keeps nothing');
    assert.equal(store.size, 1);
    sessions.$testReset();
    sessions.attachMemory('main', { memory: { reason: 'one pod' } });
    assert.equal((await call(undefined, write)).error, undefined);
    assert.equal((await call(undefined, write)).error, undefined);
    assert.deepEqual(exceptions(), ['one pod']);
    const hint = warned.mock.calls.find((c) => c[0] === 'leyyo.caller.session.memory.exception');
    assert.match(String(hint?.[2]?.['hint']), /taken as given and cannot be checked/);
  });

  test('[caller-t375] stores are attached by name: a taken name, a bad name and an unknown name are developer errors', () => {
    const store = sessions.attachMemory();
    assert.equal(sessions.get(), store);
    assert.equal(sessions.find('audit'), undefined);
    assert.throws(
      () => sessions.attachMemory(),
      testMatch.error({ code: 'leyyo.caller.session.name-taken' }),
    );
    assert.throws(
      () => sessions.attach('Bad_Name', sessionStores.memory()),
      testMatch.error({ code: 'leyyo.caller.session.invalid-name' }),
    );
    assert.throws(
      () => sessions.get('audit'),
      testMatch.error({ code: 'leyyo.caller.session.unknown' }),
    );
    const audit = sessions.attach('audit', sessionStores.memory());
    assert.equal(sessions.get('audit'), audit);
    testMatch.same(sessions.names, ['main', 'audit']);
  });

  test('[caller-t199] the lifecycle stops the sweep after the drain', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const store = sessions.attachMemory();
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
    sessions.attach('main', {
      get: (id) => store.get(id),
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      destroy: (id) => store.destroy(id),
      destroyOf: (userId) => store.destroyOf(userId),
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
    sessions.attach('main', {
      get: (id) => store.get(id),
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      destroy: (id) => store.destroy(id),
      destroyOf: (userId) => store.destroyOf(userId),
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
    sessions.attach('main', {
      get: (id) => store.get(id),
      set: () => Promise.reject(new Error('store down')),
      update: () => Promise.reject(new Error('store down')),
      destroy: (id) => store.destroy(id),
      destroyOf: (userId) => store.destroyOf(userId),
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
    let cookie = `__Host-sid=${first.set[0]?.value ?? ''}`;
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
      cookie = `__Host-sid=${used.set[0]?.value ?? ''}`;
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
    assert.equal(await identified('__Host-sid=made-up-by-the-client'), undefined);
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first.set[0]?.value ?? '';
    assert.equal(await identified(`__Host-sid=${id}`), id);
    // An ended session's id is not written either.
    vi.advanceTimersByTime(61_000);
    assert.equal(await identified(`__Host-sid=${id}`), undefined);
    // Signed ids: a signed id of a session that was destroyed (a logout) is not written.
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const signed = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u2');
    });
    const cookie = `__Host-sid=${encodeURIComponent(signed.set[0]?.value ?? '')}`;
    assert.notEqual(await identified(cookie), undefined);
    await call(cookie, (ctx) => {
      sessions.of(ctx).destroy();
    });
    assert.equal(await identified(cookie), undefined);
  });

  test('[caller-t229] random session ids get no counters of their own: by session falls back to the IP', async () => {
    const options = { points: 3, windowMs: 60_000, by: 'session' as const };
    /** A call with a fresh random session id from `ip`, through the enricher and the limiter. */
    const attempt = async (ip: string, cookie = `__Host-sid=${randomUUID()}`): Promise<unknown> =>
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
    const cookie = `__Host-sid=${first.set[0]?.value ?? ''}`;
    assert.equal(await attempt('192.0.2.1', cookie), undefined);
  });

  test('[caller-t313] a new session publishes its id only once it is going to be stored: by session after @CallerSession falls back to the IP', async () => {
    const options = { points: 2, windowMs: 60_000, by: 'session' as const };
    /** A call through @CallerSession with a fresh random cookie, then `consume` by session. */
    const attempt = async (write: boolean): Promise<{ id?: string; error?: unknown }> =>
      (
        await inCall({ headers: { cookie: `__Host-sid=${randomUUID()}` } }, async (ctx) => {
          caller.set('ip', '192.0.2.7');
          let seen: { id?: string; error?: unknown } = {};
          await registry.get(CallerSession).invoke(ctx, undefined, async () => {
            if (write) {
              sessions.of(ctx).set('cart', ['bike']);
            }
            const id = caller.sessionId;
            const error = await testTool.rejectionOf(() => rateLimiter.consume(ctx, options));
            seen = { ...(id === undefined ? {} : { id }), error };
          });
          return seen;
        })
      ).result;
    // Nothing written: no id published, so every random cookie counts on the one IP.
    for (let index = 0; index < 2; index++) {
      const { id, error } = await attempt(false);
      assert.equal(id, undefined);
      assert.equal(error, undefined);
    }
    assert.ok((await attempt(false)).error instanceof TooManyRequestsError);
    // A value written: the session is stored at the end of the call, its id is the caller's.
    rateLimiter.$testReset();
    const stored = await attempt(true);
    assert.equal(typeof stored.id, 'string');
    assert.equal(stored.error, undefined);
  });

  test('[caller-t230] @CallerSessionId and @CallerSession read the store once per call', async () => {
    const store = sessionStores.memory();
    let reads = 0;
    sessions.attach('main', {
      ...store,
      get: (id) => {
        reads++;
        return store.get(id);
      },
      set: (id, record) => store.set(id, record),
      update: (id, record) => store.update(id, record),
      touch: (id, end) => store.touch?.(id, end) ?? Promise.resolve(false),
      destroy: (id) => store.destroy(id),
      destroyOf: (userId) => store.destroyOf(userId),
    });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first.set[0]?.value ?? '';
    reads = 0;
    const { result } = await inCall({ headers: { cookie: `__Host-sid=${id}` } }, async (ctx) => {
      await registry.get(CallerSessionId).invoke(ctx, undefined);
      return registry
        .get(CallerSession)
        .invoke(ctx, undefined, () => Promise.resolve(sessions.of(ctx).get('user')));
    });
    assert.equal(result, 'u1');
    assert.equal(reads, 1);
  });
});

describe('sign-out everywhere', () => {
  /** A stored session whose sign-in named the user; its cookie. */
  async function signedIn(userId: string): Promise<string> {
    const { set } = await call(undefined, (ctx) => {
      sessions.signIn(ctx, { userId }).set('role', 'rider');
    });
    return `__Host-sid=${set[0]?.value ?? ''}`;
  }

  const isNew = async (cookie: string): Promise<boolean> => {
    let answer = false;
    await call(cookie, (ctx) => {
      answer = sessions.of(ctx).isNew;
    });
    return answer;
  };

  test('[caller-t485] every session of the user ends with one call; those of others and a new sign-in stay', async () => {
    const [phone, laptop, other] = [
      await signedIn('defne'),
      await signedIn('defne'),
      await signedIn('lars'),
    ];
    assert.equal((await userSignOut.everywhere('defne'))['sessions'], 2);
    assert.deepEqual(
      [await isNew(phone), await isNew(laptop), await isNew(other)],
      [true, true, false],
    );
    assert.equal(await isNew(await signedIn('defne')), false);
  });

  test('[caller-t486] a session takes its user from caller.userId, also a stored one that had none, and its end does not move', async () => {
    sessions.settings.configure({ isRolling: false });
    const { set } = await call(undefined, (ctx) => {
      sessions.of(ctx).set('cart', [1]);
    });
    const id = set[0]?.value ?? '';
    const before = await sessions.get().get(id);
    assert.equal(before?.userId, undefined);
    await call(`__Host-sid=${id}`, (ctx) => {
      caller.set('userId', 'defne');
      assert.equal(sessions.of(ctx).userId, 'defne');
    });
    const after = await sessions.get().get(id);
    assert.equal(after?.userId, 'defne');
    assert.equal(after.expiresAt, before?.expiresAt);
    assert.equal((await userSignOut.everywhere('defne'))['sessions'], 1);
  });

  test('[caller-t487] a call that runs while its user is signed out never brings the session back; signing in again after it keeps the device', async () => {
    const cookie = await signedIn('defne');
    await call(cookie, async (ctx) => {
      sessions.of(ctx).set('late', true);
      await userSignOut.everywhere('defne');
    });
    assert.equal(await isNew(cookie), true);
    const kept = await call(await signedIn('defne'), async (ctx) => {
      await userSignOut.everywhere('defne');
      sessions.signIn(ctx, { userId: 'defne' });
    });
    assert.equal(await isNew(`__Host-sid=${kept.set[0]?.value ?? ''}`), false);
  });

  test('[caller-t488] a new id never takes the user of the session before along', async () => {
    const { set } = await call(await signedIn('defne'), (ctx) => {
      sessions.signIn(ctx, { userId: 'lars' });
    });
    assert.equal((await sessions.get().get(set[0]?.value ?? ''))?.userId, 'lars');
    assert.equal((await userSignOut.everywhere('defne'))['sessions'], 0);
  });
});
