import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  Field,
  HandlerContext,
  Input,
  provider,
  registry,
  type ConfigSource,
} from '@leyyo/core';
import { contract, Get, HttpApi, Post, Status } from '@leyyo/common-http';
import {
  Controller,
  HTTP_REQUEST,
  HTTP_RESPONSE,
  httpServer,
  MemoryHttpProvider,
  type HttpRequest,
} from '@leyyo/server';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerCsrf, csrfContext, csrfGuard, CsrfTokenError } from '@leyyo/caller-csrf';

type HttpMethod = HttpRequest['method'];

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
}

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

/** One call with `method` and `headers`; `inside` runs in its context; answers the cookies set. */
async function call(
  method: HttpMethod,
  headers: Record<string, string>,
  inside?: (ctx: HandlerContext) => void,
): Promise<{ set: string[]; error?: unknown }> {
  const set: string[] = [];
  return asl.run('http', async () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    const request: HttpRequest = {
      method,
      path: '/',
      params: {},
      query: {},
      headers,
      body: undefined,
      files: {},
    };
    ctx.setLocal(HTTP_REQUEST, request);
    ctx.setLocal(CALL_REQUEST, request);
    ctx.setLocal(HTTP_RESPONSE, {
      setStatus: () => undefined,
      setHeader: () => undefined,
      setContentType: () => undefined,
      setCookie: (name, value) => {
        set.push(`${name}=${encodeURIComponent(value)}`);
      },
    });
    try {
      inside?.(ctx);
      // A check answers false; the pipeline then ends the call with its failure class.
      const passes = await registry.get(CallerCsrf).invoke(ctx, undefined);
      return passes ? { set } : { set, error: new CsrfTokenError() };
    } catch (e) {
      return { set, error: e };
    }
  });
}

afterEach(() => {
  config.$testReset();
  csrfGuard.settings.$testReset();
  cookieJar.settings.$testReset();
});

describe('[1.1] the double-submit token', () => {
  it('[1.1.1] a call that changes something passes only with the token of its cookie', async () => {
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'secret' })] });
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
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let first = '';
    const page = await call('GET', {}, (ctx) => {
      first = csrfGuard.token(ctx);
    });
    await call('GET', { cookie: page.set[0] ?? '' }, (ctx) => {
      expect(csrfGuard.token(ctx)).toBe(first);
    });
    expect((await call('GET', {})).error).toBeUndefined();
    config.$testReset();
    config.load({ sources: [source({ CALLER_CSRF: 'off' })] });
    expect((await call('POST', {})).error).toBeUndefined();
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
    config.load({ sources: [source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const server = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [FormController] });
    const page = await server.inject({ method: 'GET', path: '/forms' });
    expect(page.status).toBe(200);
    const token = /value="([^"]+)"/.exec(String(page.body))?.[1] ?? '';
    const set = page.headers['Set-Cookie'];
    const cookie = (typeof set === 'string' ? set : (set?.[0] ?? '')).split(';')[0] ?? '';
    expect(token).not.toBe('');
    expect(cookie).toMatch(/^csrf=/);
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
      sources: [source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_CSRF_FIELD_NAME: 'csrfToken' })],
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
