import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  HandlerContext,
  registry,
  type ConfigSource,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerCsrf, csrfGuard, CsrfTokenError } from '@leyyo/caller-csrf';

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
