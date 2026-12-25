import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import {
  config,
  DeveloperError,
  ForbiddenError,
  Field,
  Input,
  NoInput,
  Output,
  provider,
  registry,
} from '@leyyo/core';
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
import {
  CallerCsrf,
  CrossSiteRequestError,
  csrfContext,
  csrfGuard,
  CsrfTokenError,
} from '@leyyo/caller-csrf';
import { CallerSession, sessions } from '@leyyo/caller-session';
import { dataProtection, keyRing } from '@leyyo/protect';
import { randomBytes } from 'node:crypto';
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

describe('the double-submit token', () => {
  test('[caller-t82] a call that changes something passes only with the token of its cookie', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let token = '';
    const page = await call('GET', {}, (ctx) => {
      token = csrfGuard.token(ctx);
    });
    const cookie = page.set[0] ?? '';
    assert.equal(page.error, undefined);
    assert.equal((await call('POST', { cookie, 'csrf-token': token })).error, undefined);
    assert.ok((await call('POST', { cookie })).error instanceof CsrfTokenError);
    assert.ok(
      (await call('POST', { cookie, 'csrf-token': 'other' })).error instanceof CsrfTokenError,
    );
    assert.ok((await call('DELETE', { 'csrf-token': token })).error instanceof CsrfTokenError);
  });

  test('[caller-t83] the token of a cookie is answered again; safe methods and CALLER_CSRF=off pass', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let first = '';
    const page = await call('GET', {}, (ctx) => {
      first = csrfGuard.token(ctx);
    });
    await call('GET', { cookie: page.set[0] ?? '' }, (ctx) => {
      assert.equal(csrfGuard.token(ctx), first);
    });
    assert.equal((await call('GET', {})).error, undefined);
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_CSRF: 'off' })] });
    assert.equal((await call('POST', {})).error, undefined);
  });

  test('[caller-t462] an answer with the token cookie is never one a shared cache may keep', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const { answer } = await inCall({}, (ctx) => {
      csrfGuard.token(ctx);
      ctx.find(HTTP_RESPONSE)?.setHeader('Cache-Control', 'public, max-age=60');
    });
    assert.equal(answer.cookies.length, 1);
    testMatch.like(answer.headers, { 'Cache-Control': 'private, max-age=60' });
  });

  test('[caller-t353] GET, HEAD and OPTIONS are never checked: no token, a wrong one or cross-site', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    // HEAD and OPTIONS reach the check at run time; the type lists only the methods of a route.
    const safe: readonly string[] = ['GET', 'HEAD', 'OPTIONS'];
    for (const method of safe) {
      for (const headers of [{}, { 'csrf-token': 'other' }, { 'sec-fetch-site': 'cross-site' }]) {
        assert.equal((await call(method as HttpMethod, headers)).error, undefined, method);
      }
    }
    assert.ok((await call('POST', {})).error instanceof CsrfTokenError);
  });

  test('[caller-t84] the cookie is __Host-csrf with Path=/ while Secure applies without a Domain', async () => {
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
    assert.equal(await named(), '__Host-csrf');
    testMatch.like(options[0], { path: '/', secure: true });
    assert.ok(!('domain' in (options[0] as object)));
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_COOKIE_DOMAIN: 'leyyo.dev' }),
      ],
    });
    assert.equal(await named(), 'csrf');
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ CALLER_COOKIE_SECRETS: 'secret', CALLER_COOKIE_IS_SECURE: 'false' }),
      ],
    });
    assert.equal(await named(), 'csrf');
  });

  test('[caller-t85] with a session the token is bound to it: the pair of another session is refused', async () => {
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
    assert.ok(mine.token.includes('.'));
    assert.equal(await post('s1', mine.cookie, mine.token), undefined);
    // An attacker's own valid pair, planted in the victim's browser, does not fit her session.
    const attacker = await pageOf('s2');
    assert.ok((await post('s1', attacker.cookie, attacker.token)) instanceof CsrfTokenError);
    const unbound = await pageOf(undefined);
    assert.ok((await post('s1', unbound.cookie, unbound.token)) instanceof CsrfTokenError);
    // A page of the session replaces a token that does not fit it.
    let replaced = '';
    await call('GET', { cookie: unbound.cookie }, (ctx) => {
      caller.set('sessionId', 's1');
      replaced = csrfGuard.token(ctx);
    });
    assert.notEqual(replaced, unbound.token);
  });
  test('[caller-t86] a sign-in in a call that changes something renews the token for the new session', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    let anonymous = '';
    const page = await call('GET', {}, (ctx) => {
      anonymous = csrfGuard.token(ctx);
    });
    const cookie = page.set[0] ?? '';
    // POST /login: passes with the anonymous pair, then the session starts and the token renews.
    let renewed = '';
    const login = await inCall(
      { method: 'POST', headers: { cookie, 'csrf-token': anonymous } },
      async (ctx) => {
        const passes = await registry.get(CallerCsrf).invoke(ctx, undefined);
        caller.set('sessionId', 's9');
        renewed = csrfGuard.renew(ctx);
        assert.equal(csrfContext.token, renewed);
        return passes;
      },
    );
    assert.equal(login.result, true);
    const renewedCookie = login.answer.cookies.map(
      (c) => `${c.name}=${encodeURIComponent(c.value)}`,
    );
    assert.ok(renewed.includes('.'));
    const post = async (headers: Record<string, string>): Promise<unknown> =>
      (
        await call('POST', headers, () => {
          caller.set('sessionId', 's9');
        })
      ).error;
    // The anonymous pair no longer fits the session; the renewed one does.
    assert.ok((await post({ cookie, 'csrf-token': anonymous })) instanceof CsrfTokenError);
    assert.equal(await post({ cookie: renewedCookie[0] ?? '', 'csrf-token': renewed }), undefined);
  });

  test('[caller-t205] regenerate and destroy of the session renew the token on their own', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    /** A call through the session middleware; `handler` stands for the route. */
    const session = (
      method: HttpMethod,
      headers: Record<string, string>,
      handler: (ctx: HandlerContext) => unknown,
    ): Promise<{ cookies: Record<string, string> }> =>
      inCall({ method, headers }, (ctx) =>
        registry.get(CallerSession).invoke(ctx, undefined, () => Promise.resolve(handler(ctx))),
      ).then(({ answer }) => ({
        cookies: Object.fromEntries(
          answer.cookies.map((c) => [c.name, `${c.name}=${encodeURIComponent(c.value)}`]),
        ),
      }));
    try {
      // GET /login page: an anonymous session and its token.
      let anonymous = '';
      const page = await session('GET', {}, (ctx) => {
        sessions.of(ctx).set('step', 'login');
        anonymous = csrfGuard.token(ctx);
      });
      const sid = page.cookies['__Host-sid'] ?? '';
      const csrf = page.cookies['__Host-csrf'] ?? '';
      // POST /login: no csrfGuard.renew(ctx); regenerate renews the token for the new id.
      let renewed: string | undefined;
      let newId = '';
      const login = await session(
        'POST',
        { cookie: `${sid}; ${csrf}`, 'csrf-token': anonymous },
        (ctx) => {
          sessions.of(ctx).regenerate();
          newId = sessions.of(ctx).id;
          renewed = csrfContext.token;
        },
      );
      assert.ok(renewed !== undefined && renewed !== anonymous);
      const renewedCookie = login.cookies['__Host-csrf'] ?? '';
      assert.notEqual(renewedCookie, '');
      const post = async (cookie: string, token: string): Promise<unknown> =>
        (
          await call('POST', { cookie, 'csrf-token': token }, () => {
            caller.set('sessionId', newId);
          })
        ).error;
      assert.ok((await post(csrf, anonymous)) instanceof CsrfTokenError);
      assert.equal(await post(renewedCookie, renewed), undefined);
      // An explicit renew after it still works: the last token wins.
      let explicit = '';
      const both = await session('POST', { cookie: login.cookies['__Host-sid'] ?? '' }, (ctx) => {
        sessions.of(ctx).regenerate();
        newId = sessions.of(ctx).id;
        explicit = csrfGuard.renew(ctx);
        assert.equal(csrfContext.token, explicit);
      });
      assert.equal(await post(both.cookies['__Host-csrf'] ?? '', explicit), undefined);
      // POST /logout: destroy renews it unbound.
      let unbound: string | undefined;
      await session('POST', { cookie: both.cookies['__Host-sid'] ?? '' }, (ctx) => {
        sessions.of(ctx).destroy();
        unbound = csrfContext.token;
      });
      assert.ok(unbound !== undefined && !unbound.includes('.'));
    } finally {
      sessions.$testReset();
      sessions.settings.$testReset();
    }
  });

  test('[caller-t206] without a cookie secret or protection, regenerate fails with the developer error', async () => {
    let thrown: unknown;
    try {
      await inCall({ method: 'GET', headers: {} }, (ctx) =>
        registry.get(CallerSession).invoke(ctx, undefined, () => {
          try {
            sessions.of(ctx).regenerate();
          } catch (e) {
            thrown = e;
          }
          return Promise.resolve(undefined);
        }),
      );
    } finally {
      sessions.$testReset();
      sessions.settings.$testReset();
    }
    assert.ok(thrown instanceof DeveloperError);
    assert.equal(thrown.code, 'leyyo.caller.cookie.no-secret');
  });
});

class FormDto {
  @Field('leyyo.core.PlainText')
  title!: string;
}

/** The answer of a saved form: its title and the token of the call. */
class FormSavedDto {
  @Field('leyyo.core.PlainText')
  title!: string;
  @Field('string | undefined')
  token: string | undefined;
}

@HttpApi('/forms')
class FormApi {
  @Get()
  @NoInput()
  @Output('string')
  page(): Promise<string> {
    return contract({});
  }

  @Post()
  @Input(FormDto)
  @Output(FormSavedDto)
  @Status(200)
  save(input: FormDto): Promise<FormSavedDto> {
    return contract(input);
  }
}

@Controller()
@CallerCsrf()
class FormController extends FormApi {
  /** The page of the form: the token the template writes into its hidden field. */
  override page(_input?: undefined, ctx?: HandlerContext): Promise<string> {
    ctx?.find(HTTP_RESPONSE)?.setContentType('text/html; charset=utf-8');
    return Promise.resolve(
      `<form method="post"><input type="hidden" name="_csrf" value="${csrfContext.token ?? ''}"></form>`,
    );
  }

  override save(input: FormDto): Promise<FormSavedDto> {
    return Promise.resolve({ title: input.title, token: csrfContext.token });
  }
}

@Controller({ path: '/cart' })
@CallerCsrf()
@CallerSession()
class CartController {
  /** A page that keeps a session and gives its token. */
  @Get()
  @NoInput()
  @Output('string')
  page(_input?: undefined, ctx?: HandlerContext): string {
    if (ctx !== undefined) {
      sessions.of(ctx).set('cart', 1);
    }
    return csrfContext.token ?? '';
  }

  /** A page of a caller without a session: its token is bound to nothing. */
  @Get('/anonymous')
  @NoInput()
  @Output('string')
  anonymous(): string {
    return csrfContext.token ?? '';
  }

  @Post()
  @NoInput()
  @Output('string')
  @Status(200)
  buy(): string {
    return 'bought';
  }
}

describe('a session without @CallerSessionId (caller-214)', () => {
  afterEach(async () => {
    await httpServer.close();
    httpServer.$testReset();
    provider.$testClear('http-server');
    sessions.$testReset();
    sessions.settings.$testReset();
  });

  test('[caller-t385] a token bound to no session is refused while the call carries a session', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const server = MemoryHttpProvider.create().attach();
    httpServer.mount({ controllers: [CartController] });
    const cookiesOf = (set: unknown): string[] =>
      (Array.isArray(set) ? (set as string[]) : typeof set === 'string' ? [set] : []).map(
        (c) => c.split(';')[0] ?? '',
      );
    // The attacker's token: fetched without a session, so bound to none.
    const fetched = await server.inject({ method: 'GET', path: '/cart/anonymous' });
    const unbound = String(fetched.body);
    const plantedCsrf =
      cookiesOf(fetched.headers['Set-Cookie']).find((c) => c.includes('csrf=')) ?? '';
    assert.ok(!unbound.includes('.'));
    // The victim's session and its own token.
    const page = await server.inject({ method: 'GET', path: '/cart' });
    const own = cookiesOf(page.headers['Set-Cookie']);
    const session = own.find((c) => c.startsWith('__Host-sid=')) ?? '';
    const csrf = own.find((c) => c.includes('csrf=')) ?? '';
    assert.notEqual(session, '');
    const buy = (cookie: string, token: string) =>
      server.inject({ method: 'POST', path: '/cart', headers: { cookie, 'csrf-token': token } });
    assert.equal((await buy(`${session}; ${plantedCsrf}`, unbound)).status, 403);
    // The next page of the session gives a token bound to it, which passes.
    const next = await server.inject({
      method: 'GET',
      path: '/cart',
      headers: { cookie: `${session}; ${csrf}` },
    });
    const bound = cookiesOf(next.headers['Set-Cookie']).find((c) => c.includes('csrf=')) ?? csrf;
    assert.ok(String(next.body).includes('.'));
    assert.equal((await buy(`${session}; ${bound}`, String(next.body))).status, 200);
  });
});

describe('forms', () => {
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
    assert.equal(page.status, 200);
    const token = /value="([^"]+)"/.exec(String(page.body))?.[1] ?? '';
    const set = page.headers['Set-Cookie'];
    const cookie = (typeof set === 'string' ? set : (set?.[0] ?? '')).split(';')[0] ?? '';
    assert.notEqual(token, '');
    assert.match(cookie, /^__Host-csrf=/);
    return { server, cookie, token };
  }

  test('[caller-t87] a page gets the token in the context; a url-encoded form sends it back in _csrf', async () => {
    const { server, cookie, token } = await open();
    const form = 'application/x-www-form-urlencoded';
    const saved = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': form },
      body: { title: 'a', _csrf: token },
    });
    assert.equal(saved.status, 200);
    testMatch.same(saved.body, { title: 'a', token });
    const wrong = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': form },
      body: { title: 'a', _csrf: 'other' },
    });
    assert.equal(wrong.status, 403);
    // A JSON body never carries the token in a field: only forms do.
    const json = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': 'application/json' },
      body: { title: 'a', _csrf: token },
    });
    assert.equal(json.status, 403);
  });

  test('[caller-t88] a multipart form sends it in _csrf too; the header wins when both are there', async () => {
    const { server, cookie, token } = await open();
    const multipart = 'multipart/form-data; boundary=x';
    const saved = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart },
      body: { title: 'b', _csrf: token },
    });
    assert.equal(saved.status, 200);
    const headerWrong = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart, 'csrf-token': 'other' },
      body: { title: 'b', _csrf: token },
    });
    assert.equal(headerWrong.status, 403);
    const headerRight = await server.inject({
      method: 'POST',
      path: '/forms',
      headers: { cookie, 'content-type': multipart, 'csrf-token': token },
      body: { title: 'b', _csrf: 'other' },
    });
    assert.equal(headerRight.status, 200);
  });

  test('[caller-t89] the field takes its name from CALLER_CSRF_FIELD_NAME; the token is answered again', async () => {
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
    assert.equal(renamed.status, 200);
    const again = await server.inject({ method: 'GET', path: '/forms', headers: { cookie } });
    assert.ok(String(again.body).includes(`value="${token}"`));
    assert.equal(again.headers['Set-Cookie'], undefined);
  });
});

/** Sets up `@leyyo/protect` on a memory store, with the given config values besides the master key. */
async function useProtection(values: Record<string, string> = {}): Promise<void> {
  config.$testReset();
  config.load({
    sources: [
      testTool.source({ PROTECT_MASTER_KEYS: randomBytes(32).toString('base64'), ...values }),
    ],
  });
  // A fresh ring per test: the key store `main` is attached once.
  dataProtection.$testReset();
  dataProtection.attachMemory();
  await keyRing.refresh();
}

/** A page of the session: its cookie and its token. */
async function pageOf(sessionId: string | undefined): Promise<{ cookie: string; token: string }> {
  let token = '';
  const page = await call('GET', {}, (ctx) => {
    if (sessionId !== undefined) {
      caller.set('sessionId', sessionId);
    }
    token = csrfGuard.token(ctx);
  });
  return { cookie: page.set[0] ?? '', token };
}

/** A POST of the session with a cookie and a token; answers its error. */
async function postOf(sessionId: string, cookie: string, token: string): Promise<unknown> {
  return (
    await call('POST', { cookie, 'csrf-token': token }, () => {
      caller.set('sessionId', sessionId);
    })
  ).error;
}

describe('with the key ring of @leyyo/protect', () => {
  afterEach(() => {
    dataProtection.$testReset();
  });

  test('[caller-t90] the cookie is encrypted and the token bound to the session by the key ring, without secrets', async () => {
    await useProtection();
    // A session id with a `~`, which base64url never has: the token cannot hold it by chance.
    const session = 'session~1';
    const mine = await pageOf(session);
    assert.ok(decodeURIComponent(mine.cookie.split('=')[1] ?? '').startsWith('p:'));
    assert.ok(mine.token.includes('.'));
    assert.equal(mine.token.includes(session), false);
    assert.equal(await postOf(session, mine.cookie, mine.token), undefined);
    const attacker = await pageOf('s2');
    assert.ok((await postOf(session, attacker.cookie, attacker.token)) instanceof CsrfTokenError);
    const unbound = await pageOf(undefined);
    assert.ok((await postOf(session, unbound.cookie, unbound.token)) instanceof CsrfTokenError);
  });

  test('[caller-t91] a pair made with the secrets before the key ring was set up keeps working', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const before = await pageOf('s1');
    await useProtection({ CALLER_COOKIE_SECRETS: 'secret' });
    assert.equal(await postOf('s1', before.cookie, before.token), undefined);
    const after = await pageOf('s1');
    assert.notEqual(after.token, before.token);
    assert.equal(await postOf('s1', after.cookie, after.token), undefined);
  });
});

describe('Fetch Metadata', () => {
  /** The cookie and the token of a page. */
  async function page(): Promise<{ cookie: string; token: string }> {
    let token = '';
    const opened = await call('GET', {}, (ctx) => {
      token = csrfGuard.token(ctx);
    });
    return { cookie: opened.set[0] ?? '', token };
  }

  test('[caller-t281] a same-origin call or one the user started passes without a token', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const sameOrigin = {
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      'sec-fetch-dest': 'empty',
    };
    assert.equal((await call('POST', sameOrigin)).error, undefined);
    assert.equal((await call('DELETE', { 'sec-fetch-site': 'none' })).error, undefined);
    // Without the header, the token decides as before.
    assert.ok((await call('POST', {})).error instanceof CsrfTokenError);
  });

  test('[caller-t282] a cross-site call that changes something is refused, also with a good token or as a navigation', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'secret' })] });
    const { cookie, token } = await page();
    const fetched = await call('POST', {
      cookie,
      'csrf-token': token,
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'cors',
      'sec-fetch-dest': 'empty',
      origin: 'https://evil.example',
    });
    assert.ok(fetched.error instanceof CrossSiteRequestError);
    testMatch.like(fetched.error.params, { site: 'cross-site', mode: 'cors', dest: 'empty' });
    assert.ok(fetched.error instanceof ForbiddenError);
    const posted = await call('POST', {
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'document',
    });
    assert.ok(posted.error instanceof CrossSiteRequestError);
    // A safe method is never checked: a link from another site still opens the page.
    assert.equal((await call('GET', { 'sec-fetch-site': 'cross-site' })).error, undefined);
  });

  test('[caller-t283] same-site, an allowed cross-site origin and an unknown value fall back to the token', async () => {
    config.load({
      sources: [
        testTool.source({
          CALLER_COOKIE_SECRETS: 'secret',
          CALLER_CSRF_CROSS_SITE_ORIGINS: 'https://Partner.example/',
        }),
      ],
    });
    const { cookie, token } = await page();
    for (const headers of [
      { 'sec-fetch-site': 'same-site' },
      { 'sec-fetch-site': 'cross-site', origin: 'https://partner.example' },
      { 'sec-fetch-site': 'other' },
    ]) {
      assert.equal(
        (await call('POST', { ...headers, cookie, 'csrf-token': token })).error,
        undefined,
      );
      assert.ok((await call('POST', { ...headers, cookie })).error instanceof CsrfTokenError);
    }
    const nullOrigin = await call('POST', { 'sec-fetch-site': 'cross-site', origin: 'null' });
    assert.ok(nullOrigin.error instanceof CrossSiteRequestError);
  });

  test('[caller-t284] CALLER_CSRF_SHOULD_USE_FETCH_METADATA=false checks the token only', async () => {
    config.load({
      sources: [
        testTool.source({
          CALLER_COOKIE_SECRETS: 'secret',
          CALLER_CSRF_SHOULD_USE_FETCH_METADATA: 'false',
        }),
      ],
    });
    const { cookie, token } = await page();
    assert.ok(
      (await call('POST', { 'sec-fetch-site': 'same-origin' })).error instanceof CsrfTokenError,
    );
    const crossSite = { 'sec-fetch-site': 'cross-site', cookie, 'csrf-token': token };
    assert.equal((await call('POST', crossSite)).error, undefined);
  });

  test('[caller-t386] without Fetch Metadata a foreign Origin is refused before the token; the own origin still needs it', async () => {
    config.load({
      sources: [
        testTool.source({
          CALLER_COOKIE_SECRETS: 'secret',
          CALLER_CSRF_CROSS_SITE_ORIGINS: 'https://partner.example',
        }),
      ],
    });
    const { cookie, token } = await page();
    const tokens = { cookie, 'csrf-token': token };
    const good = { ...tokens, host: 'shop.example' };
    for (const origin of ['https://evil.example', 'null', 'https://shop.example:8443']) {
      const refused = await call('POST', { ...good, origin });
      assert.ok(refused.error instanceof CrossSiteRequestError, origin);
      testMatch.like(refused.error.params, { site: '', origin });
    }
    // The own origin, by Host (default port left out) or by the proxy's X-Forwarded-Host.
    for (const headers of [
      { origin: 'https://shop.example' },
      { origin: 'https://SHOP.example', host: 'shop.example:443' },
      {
        origin: 'https://www.shop.example',
        host: 'orders:8080',
        'x-forwarded-host': 'www.shop.example, x',
      },
      { origin: 'https://partner.example' },
      {},
    ]) {
      const withoutToken = { host: 'shop.example', ...headers };
      assert.equal((await call('POST', { ...tokens, ...withoutToken })).error, undefined);
      assert.ok((await call('POST', withoutToken)).error instanceof CsrfTokenError);
    }
    // A known Sec-Fetch-Site decides instead: a sibling subdomain falls back to the token.
    const sibling = { ...good, origin: 'https://app.shop.example', 'sec-fetch-site': 'same-site' };
    assert.equal((await call('POST', sibling)).error, undefined);
    assert.equal((await call('GET', { origin: 'https://evil.example' })).error, undefined);
  });

  test('[caller-t387] CALLER_CSRF_SHOULD_CHECK_ORIGIN=false leaves a foreign Origin to the token', async () => {
    config.load({
      sources: [
        testTool.source({
          CALLER_COOKIE_SECRETS: 'secret',
          CALLER_CSRF_SHOULD_CHECK_ORIGIN: 'false',
        }),
      ],
    });
    const { cookie, token } = await page();
    const foreign = { host: 'shop.example', origin: 'https://evil.example' };
    assert.equal(
      (await call('POST', { ...foreign, cookie, 'csrf-token': token })).error,
      undefined,
    );
    assert.ok((await call('POST', foreign)).error instanceof CsrfTokenError);
  });
});
