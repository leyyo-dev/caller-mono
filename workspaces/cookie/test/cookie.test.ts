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
import { CallerCookie, cookieJar, HTTP_COOKIES, type RequestCookies } from '@leyyo/caller-cookie';
import { sign } from 'cookie-signature';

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

/** Runs the middleware in an HTTP call, then `after` with its context; answers what it saw. */
async function call(
  cookie: string | undefined,
  after?: (ctx: HandlerContext) => void,
): Promise<{ cookies: RequestCookies | undefined; set: SetCookie[] }> {
  const set: SetCookie[] = [];
  const cookies = await asl.run('http', async () => {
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
    await registry.get(CallerCookie).invoke(ctx, undefined);
    after?.(ctx);
    return ctx.find(HTTP_COOKIES);
  });
  return { cookies, set };
}

afterEach(() => {
  config.$testReset();
  cookieJar.settings.$testReset();
});

describe('[1.1] reading cookies', () => {
  it('[1.1.1] reads the plain cookies; a signed one counts only when a secret verifies it', async () => {
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const good = `s:${sign('u1', 'old')}`;
    const bad = `s:${sign('u2', 'other')}`;
    const { cookies } = await call(
      `theme=dark; session=${encodeURIComponent(good)}; fake=${encodeURIComponent(bad)}`,
    );
    expect(cookies?.plain['theme']).toBe('dark');
    expect(cookies?.signed).toEqual({ session: 'u1' });
  });

  it('[1.1.2] a request without cookies gives empty lists; CALLER_COOKIE=off reads nothing', async () => {
    expect((await call(undefined)).cookies).toEqual({ plain: {}, signed: {} });
    config.load({ sources: [source({ CALLER_COOKIE: 'off' })] });
    expect((await call('a=1')).cookies).toBeUndefined();
  });
});

describe('[1.2] setting cookies', () => {
  it('[1.2.1] the answer sets cookies with the secure defaults; a cookie wins with its own', async () => {
    config.load({ sources: [source({ CALLER_COOKIE_DOMAIN: 'leyyo.net' })] });
    const { set } = await call(undefined, (ctx) => {
      const control = ctx.find(HTTP_RESPONSE);
      control?.setCookie('theme', 'dark');
      control?.setCookie('open', 'x', { httpOnly: false, sameSite: 'strict' });
    });
    expect(set[0]?.options).toEqual({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: 'leyyo.net',
    });
    expect(set[1]?.options).toMatchObject({ httpOnly: false, sameSite: 'strict', secure: true });
  });

  it('[1.2.2] setSigned signs with the first secret; without one it is a developer error', async () => {
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'session', 'u1');
    });
    expect(set[0]?.value).toBe(`s:${sign('u1', 'new')}`);
    config.$testReset();
    await expect(
      call(undefined, (ctx) => {
        cookieJar.setSigned(ctx, 'session', 'u1');
      }),
    ).rejects.toMatchObject({ code: 'leyyo.caller.cookie.no-secret' });
  });
});

describe('[1.3] writing and deleting', () => {
  it('[1.3.1] set writes with the defaults also without the middleware; clear deletes', () => {
    const set: { name: string; value: string; options: CookieOptions | undefined }[] = [];
    asl.run('http', () => {
      const ctx = new HandlerContext({
        context: 'http',
        host: Probe,
        member: 'probe',
        raw: undefined,
      });
      ctx.setLocal(HTTP_RESPONSE, {
        setStatus: () => undefined,
        setHeader: () => undefined,
        setContentType: () => undefined,
        setCookie: (name, value, options) => {
          set.push({ name, value, options });
        },
      });
      cookieJar.set(ctx, 'cart', '3', { maxAge: 3600 });
      cookieJar.clear(ctx, 'cart');
    });
    expect(set[0]).toEqual({
      name: 'cart',
      value: '3',
      options: { secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 3600 },
    });
    expect(set[1]?.options).toMatchObject({ maxAge: 0, path: '/' });
  });

  it('[1.3.2] outside an HTTP call writing is a developer error', () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    expect(() => {
      cookieJar.set(ctx, 'cart', '3');
    }).toThrow(expect.objectContaining({ code: 'leyyo.caller.cookie.no-answer' }));
  });
});
