import { afterEach, describe, expect, it } from 'vitest';
import type { HandlerContext } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { config, Field, Input, provider, registry } from '@leyyo/core';
import { contract, Get, HttpApi, Post, Status } from '@leyyo/common-http';
import {
  Controller,
  HTTP_RESPONSE,
  httpServer,
  MemoryHttpProvider,
  type HttpRequest,
} from '@leyyo/server';
import { caller } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerCsrf, csrfContext, csrfGuard, CsrfTokenError } from '@leyyo/caller-csrf';
import { inCall } from '../../../test/support.ts';

type HttpMethod = HttpRequest['method'];

/** One call with `method` and `headers`; `inside` runs in its context; answers the cookies set. */
async function call(
  method: HttpMethod,
  headers: Record<string, string>,
  inside?: (ctx: HandlerContext) => void,
): Promise<{ set: string[]; error?: unknown }> {
  const { result: error, answer } = await inCall({ method, headers }, async (ctx) => {
    try {
      inside?.(ctx);
      // A check answers false; the pipeline then ends the call with its failure class.
      const passes = await registry.get(CallerCsrf).invoke(ctx, undefined);
      return passes ? undefined : new CsrfTokenError();
    } catch (e) {
      return e;
    }
  });
  const set = answer.cookies.map((c) => `${c.name}=${encodeURIComponent(c.value)}`);
  return error === undefined ? { set } : { set, error };
}

afterEach(() => {
  config.$testReset();
  csrfGuard.settings.$testReset();
  cookieJar.settings.$testReset();
});

describe('[1.1] the double-submit token', () => {
  it('[1.1.1] a call that changes something passes only with the token of its cookie', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let token = '';
    const page = await call('GET', {}, (ctx) => {
      token = csrfGuard.token(ctx);
    });
    const cookie = page.set[0] ?? '';
    expect(page.error).toBeUndefined();
    expect((await call('POST', { cookie, 'csrf-token': token })).error).toBeUndefined();
    expect((await call('POST', { cookie })).error).toBeInstanceOf(CsrfTokenError);
    expect((await call('POST', { cookie, 'csrf-token': 'other' })).error).toBeInstanceOf(
      CsrfTokenError,
    );
    expect((await call('DELETE', { 'csrf-token': token })).error).toBeInstanceOf(CsrfTokenError);
  });

  it('[1.1.2] the token of a cookie is answered again; safe methods and CALLER_CSRF=off pass', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let first = '';
    const page = await call('GET', {}, (ctx) => {
      first = csrfGuard.token(ctx);
    });
    await call('GET', { cookie: page.set[0] ?? '' }, (ctx) => {
      expect(csrfGuard.token(ctx)).toBe(first);
    });
    expect((await call('GET', {})).error).toBeUndefined();
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_CSRF: 'off' })] });
    expect((await call('POST', {})).error).toBeUndefined();
  });

  it('[1.1.3] the cookie is __Host-csrf with Path=/ while Secure applies without a Domain', async () => {
    const options: unknown[] = [];
    const named = async (): Promise<string> => {
      const page = await call('GET', {}, (ctx) => {
        const control = ctx.find(HTTP_RESPONSE);
        if (control !== undefined) {
          ctx.setLocal(HTTP_RESPONSE, {
            ...control,
            setCookie: (name, value, given) => {
              options.push(given);
              control.setCookie(name, value, given);
            },
          });
        }
        csrfGuard.token(ctx);
      });
      return (page.set[0] ?? '').split('=')[0] ?? '';
    };
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    expect(await named()).toBe('__Host-csrf');
    expect(options[0]).toMatchObject({ path: '/', secure: true });
    expect(options[0]).not.toHaveProperty('domain');
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_COOKIE_DOMAIN: 'leyyo.net' }),
      ],
    });
    expect(await named()).toBe('csrf');
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_COOKIE_IS_SECURE: 'false' }),
      ],
    });
    expect(await named()).toBe('csrf');
  });

  it('[1.1.4] with a session the token is bound to it: the pair of another session is refused', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const pageOf = async (
      sessionId: string | undefined,
    ): Promise<{ cookie: string; token: string }> => {
      let token = '';
      const page = await call('GET', {}, (ctx) => {
        if (sessionId !== undefined) {
          caller.set('sessionId', sessionId);
        }
        token = csrfGuard.token(ctx);
      });
      return { cookie: page.set[0] ?? '', token };
    };
    const post = async (sessionId: string, cookie: string, token: string): Promise<unknown> =>
      (
        await call('POST', { cookie, 'csrf-token': token }, () => {
          caller.set('sessionId', sessionId);
        })
      ).error;
    const mine = await pageOf('s1');
    expect(mine.token).toContain('.');
    expect(await post('s1', mine.cookie, mine.token)).toBeUndefined();
    // An attacker's own valid pair, planted in the victim's browser, does not fit her session.
    const attacker = await pageOf('s2');
    expect(await post('s1', attacker.cookie, attacker.token)).toBeInstanceOf(CsrfTokenError);
    const unbound = await pageOf(undefined);
    expect(await post('s1', unbound.cookie, unbound.token)).toBeInstanceOf(CsrfTokenError);
    // A page of the session replaces a token that does not fit it.
    let replaced = '';
    await call('GET', { cookie: unbound.cookie }, (ctx) => {
      caller.set('sessionId', 's1');
      replaced = csrfGuard.token(ctx);
    });
    expect(replaced).not.toBe(unbound.token);
  });
});

class FormDto {
  @Field('text') title!: string;
}

@HttpApi('/forms')
class FormApi {
  @Get()
  page(): Promise<string> {
    return contract({});
  }

  @Post()
  @Input(FormDto)
  @Status(200)
  save(input: FormDto): Promise<{ title: string; token: string | undefined }> {
    return contract(input);
  }
}

@Controller()
@CallerCsrf()
class FormController extends FormApi {
  /** The page of the form: the token the template writes into its hidden field. */
  override page(_input?: unknown, ctx?: HandlerContext): Promise<string> {
    ctx?.find(HTTP_RESPONSE)?.setContentType('text/html; charset=utf-8');
    return Promise.resolve(
      `<form method="post"><input type="hidden" name="_csrf" value="${csrfContext.token ?? ''}"></form>`,
    );
  }

  override save(input: FormDto): Promise<{ title: string; token: string | undefined }> {
    return Promise.resolve({ title: input.title, token: csrfContext.token });
  }
}

describe('[1.2] forms', () => {
  afterEach(async () => {
    await httpServer.close();
    httpServer.$testReset();
    provider.$testClear('http-server');
  });

  /** A server with the form, and the page's cookie and token. */
  async function open(): Promise<{
    server: MemoryHttpProvider;
    cookie: string;
    token: string;
  }> {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const server = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [FormController] });
    const page = await server.inject({ method: 'GET', path: '/forms' });
    expect(page.status).toBe(200);
    const token = /value="([^"]+)"/.exec(String(page.body))?.[1] ?? '';
    const set = page.headers['Set-Cookie'];
    const cookie = (typeof set === 'string' ? set : (set?.[0] ?? '')).split(';')[0] ?? '';
    expect(token).not.toBe('');
    expect(cookie).toMatch(/^__Host-csrf=/);
    return { server, cookie, token };
  }

  it('[1.2.1] a page gets the token in the context; a url-encoded form sends it back in _csrf', async () => {
    const { server, cookie, token } = await open();
    const form = 'application/x-www-form-urlencoded';
    const saved = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': form },
      body: { title: 'a', _csrf: token },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ title: 'a', token });
    const wrong = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': form },
      body: { title: 'a', _csrf: 'other' },
    });
    expect(wrong.status).toBe(403);
    // A JSON body never carries the token in a field: only forms do.
    const json = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': 'application/json' },
      body: { title: 'a', _csrf: token },
    });
    expect(json.status).toBe(403);
  });

  it('[1.2.2] a multipart form sends it in _csrf too; the header wins when both are there', async () => {
    const { server, cookie, token } = await open();
    const multipart = 'multipart/form-data; boundary=x';
    const saved = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart },
      body: { title: 'b', _csrf: token },
    });
    expect(saved.status).toBe(200);
    const headerWrong = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart, 'csrf-token': 'other' },
      body: { title: 'b', _csrf: token },
    });
    expect(headerWrong.status).toBe(403);
    const headerRight = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart, 'csrf-token': token },
      body: { title: 'b', _csrf: 'other' },
    });
    expect(headerRight.status).toBe(200);
  });

  it('[1.2.3] the field takes its name from CALLER_CSRF_FIELD_NAME; the token is answered again', async () => {
    const { server, cookie, token } = await open();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_CSRF_FIELD_NAME: 'csrfToken' }),
      ],
    });
    const form = 'application/x-www-form-urlencoded';
    const renamed = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': form },
      body: { title: 'c', csrfToken: token },
    });
    expect(renamed.status).toBe(200);
    const again = await server.inject({ method: 'GET', path: '/forms', headers: { cookie } });
    expect(String(again.body)).toContain(`value="${token}"`);
    expect(again.headers['Set-Cookie']).toBeUndefined();
  });
});
