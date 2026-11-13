import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  HandlerContext,
  registry,
  type ConfigSource,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type CookieOptions, type HttpRequest } from '@leyyo/server';
import { cookieJar } from '@leyyo/caller-cookie';
import {
  CallerSession,
  sessions,
  sessionStores,
  type SessionCollection,
} from '@leyyo/caller-session';

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
}

interface SetCookie {
  readonly name: string;
  readonly value: string;
  readonly options: CookieOptions | undefined;
}

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

/** One call through the middleware with `cookie`; `handler` stands for the route. */
async function call(
  cookie: string | undefined,
  handler: (ctx: HandlerContext) => unknown,
): Promise<{ set: SetCookie[]; error?: unknown }> {
  const set: SetCookie[] = [];
  return asl.run('http', async () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    const request: HttpRequest = {
      method: 'GET',
      path: '/',
      params: {},
      query: {},
      headers: cookie === undefined ? {} : { cookie },
      body: undefined,
      files: {},
    };
    ctx.setLocal(HTTP_REQUEST, request);
    ctx.setLocal(CALL_REQUEST, request);
    ctx.setLocal(HTTP_RESPONSE, {
      setStatus: () => undefined,
      setHeader: () => undefined,
      setContentType: () => undefined,
      setCookie: (name, value, options) => {
        set.push({ name, value, options });
      },
    });
    try {
      await registry.get(CallerSession).invoke(ctx, undefined, () => Promise.resolve(handler(ctx)));
      return { set };
    } catch (e) {
      return { set, error: e };
    }
  });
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
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'secret' })] });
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
});
