import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { config, ConfigLoadError, registry } from '@leyyo/core';
import { HTTP_RESPONSE } from '@leyyo/server';
import {
  CallerCookie,
  CallerCookieConfig,
  cookieJar,
  HTTP_COOKIES,
  type RequestCookies,
} from '@leyyo/caller-cookie';
import { dataProtection, keyRing } from '@leyyo/protect';
import { randomBytes } from 'node:crypto';
import { sign } from 'cookie-signature';
import { handlerContext, inCall, ServerControl, type SetCookie } from '../../../test/support.ts';

/** Runs the middleware in an HTTP call, then `after` with its context; answers what it saw. */
async function call(
  cookie: string | undefined,
  after?: (ctx: HandlerContext) => void,
): Promise<{ cookies: RequestCookies | undefined; set: SetCookie[] }> {
  const { result, answer } = await inCall(
    cookie === undefined ? {} : { headers: { cookie } },
    async (ctx) => {
      await registry.get(CallerCookie).invoke(ctx, undefined);
      after?.(ctx);
      return ctx.find(HTTP_COOKIES);
    },
  );
  return { cookies: result, set: answer.cookies };
}

/** The HMAC `cookie-signature` makes of `text` with `secret`, without the text. */
function signatureOf(text: string, secret: string): string {
  const signed = sign(text, secret);
  return signed.slice(signed.lastIndexOf('.') + 1);
}

afterEach(() => {
  config.$testReset();
  cookieJar.settings.$testReset();
});

describe('reading cookies', () => {
  test('[caller-t69] reads the plain cookies; a signed one counts only when a secret verifies it', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const good = `s:u1.${signatureOf('session=u1', 'old')}`;
    const bad = `s:u2.${signatureOf('fake=u2', 'other')}`;
    const { cookies } = await call(
      `theme=dark; session=${encodeURIComponent(good)}; fake=${encodeURIComponent(bad)}`,
    );
    assert.equal(cookies?.plain['theme'], 'dark');
    testMatch.same(cookies.signed, { session: 'u1' });
  });

  test('[caller-t396] an s: cookie is signed over its name: its value is not taken under another name', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'csrf', 'tok.en');
    });
    const value = set[0]?.value ?? '';
    // The value may hold a dot; the HMAC is after the last one.
    const rotated = `s:u1.${signatureOf('session=u1', 'old')}`;
    const { cookies } = await call(
      `csrf=${encodeURIComponent(value)}; session=${encodeURIComponent(value)}; ` +
        `user=${encodeURIComponent(rotated)}; me=${encodeURIComponent(rotated.replace('u1', 'u2'))}; ` +
        `bare=${encodeURIComponent('s:nodot')}; old=${encodeURIComponent(rotated)}`,
    );
    testMatch.same(cookies?.signed, { csrf: 'tok.en' });
    const { cookies: own } = await call(`session=${encodeURIComponent(rotated)}`);
    testMatch.same(own?.signed, { session: 'u1' });
  });

  test('[caller-t397] an s: cookie signed over its value only is not read', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const unbound = `s:${sign('u1', 'old')}`;
    const { cookies } = await call(`session=${encodeURIComponent(unbound)}`);
    testMatch.same(cookies?.signed, {});
  });

  test('[caller-t70] a request without cookies gives empty lists; CALLER_COOKIE=off reads nothing', async () => {
    testMatch.same((await call(undefined)).cookies, { plain: {}, signed: {} });
    config.load({ sources: [testTool.source({ CALLER_COOKIE: 'off' })] });
    assert.equal((await call('a=1')).cookies, undefined);
  });
});

describe('setting cookies', () => {
  test('[caller-t71] the answer sets cookies with the secure defaults; a cookie wins with its own', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_DOMAIN: 'leyyo.dev' })] });
    const { set } = await call(undefined, (ctx) => {
      const control = ctx.find(HTTP_RESPONSE);
      control?.setCookie('theme', 'dark');
      control?.setCookie('open', 'x', { httpOnly: false, sameSite: 'strict' });
    });
    testMatch.same(set[0]?.options, {
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      domain: 'leyyo.dev',
    });
    testMatch.like(set[1]?.options, { httpOnly: false, sameSite: 'strict', secure: true });
  });

  test('[caller-t449] the answer control of the server keeps its setters, its class and what the server writes on it', async () => {
    const control = new ServerControl();
    await inCall({}, async (ctx) => {
      ctx.setLocal(HTTP_RESPONSE, control);
      await registry.get(CallerCookie).invoke(ctx, undefined);
      const wrapped = ctx.find(HTTP_RESPONSE);
      wrapped?.setStatus(202);
      wrapped?.setHeader('X-Run', '1');
      wrapped?.setContentType('text/plain');
      wrapped?.setCookie('a', '1');
      assert.ok(wrapped instanceof ServerControl);
      wrapped.after = 'tr';
    });
    testMatch.like(control, {
      status: 202,
      headers: { 'X-Run': '1' },
      contentType: 'text/plain',
      after: 'tr',
    });
    testMatch.like(control.cookies[0]?.options, { httpOnly: true, secure: true });
  });

  test('[caller-t72] setSigned signs with the first secret; without one it is a developer error', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SECRETS: 'new;old' })] });
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'session', 'u1');
    });
    assert.equal(set[0]?.value, `s:u1.${signatureOf('session=u1', 'new')}`);
    config.$testReset();
    await assert.rejects(
      call(undefined, (ctx) => {
        cookieJar.setSigned(ctx, 'session', 'u1');
      }),
      testMatch.error({ code: 'leyyo.caller.cookie.no-secret' }),
    );
  });
});

describe('writing and deleting', () => {
  test('[caller-t73] set writes with the defaults also without the middleware; clear deletes', async () => {
    const { answer } = await inCall(undefined, (ctx) => {
      cookieJar.set(ctx, 'cart', '3', { maxAge: 3600 });
      cookieJar.clear(ctx, 'cart');
    });
    const set = answer.cookies;
    testMatch.same(set[0], {
      name: 'cart',
      value: '3',
      options: { secure: true, httpOnly: true, sameSite: 'lax', path: '/', maxAge: 3600 },
    });
    testMatch.like(set[1]?.options, { maxAge: 0, path: '/' });
  });

  test('[caller-t74] outside an HTTP call writing is a developer error', () => {
    const ctx = handlerContext();
    assert.throws(
      () => {
        cookieJar.set(ctx, 'cart', '3');
      },
      testMatch.error({ code: 'leyyo.caller.cookie.no-answer' }),
    );
  });

  test('[caller-t75] with CALLER_COOKIE=off a cookie still gets the secure defaults', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE: 'off' })] });
    const { answer } = await inCall(undefined, (ctx) => {
      cookieJar.set(ctx, 'sid', 'x');
    });
    const set = answer.cookies;
    testMatch.same(set[0]?.options, { secure: true, httpOnly: true, sameSite: 'lax', path: '/' });
  });

  test('[caller-t207] a cookie made SameSite=None by its own options is Secure also with CALLER_COOKIE_IS_SECURE=false', async () => {
    config.load({ sources: [testTool.source({ CALLER_COOKIE_IS_SECURE: 'false' })] });
    const { answer } = await inCall(undefined, (ctx) => {
      cookieJar.set(ctx, 'plain', 'x');
      cookieJar.set(ctx, 'embed', 'x', { sameSite: 'none' });
      cookieJar.set(ctx, 'forced', 'x', { sameSite: 'none', secure: false });
    });
    const set = answer.cookies;
    testMatch.like(set[0]?.options, { secure: false, sameSite: 'lax' });
    testMatch.like(set[1]?.options, { secure: true, sameSite: 'none' });
    testMatch.like(set[2]?.options, { secure: true, sameSite: 'none' });
    const { set: wrapped } = await call(undefined, (ctx) => {
      ctx.find(HTTP_RESPONSE)?.setCookie('embed', 'x', { sameSite: 'none' });
    });
    testMatch.like(wrapped[0]?.options, { secure: true, sameSite: 'none' });
  });

  test('[caller-t76] an unknown CALLER_COOKIE_SAME_SITE fails the config load', () => {
    assert.throws(
      () => config.load({ sources: [testTool.source({ CALLER_COOKIE_SAME_SITE: 'loose' })] }),
      ConfigLoadError,
    );
    config.load({ sources: [testTool.source({ CALLER_COOKIE_SAME_SITE: 'strict' })] });
    assert.equal(config.get(CallerCookieConfig).sameSite, 'strict');
  });
});

/** Sets up `@leyyo/protect` on a memory store with a master key and the given config values. */
async function useProtection(values: Record<string, string> = {}): Promise<void> {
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

describe('protected by the key ring of @leyyo/protect', () => {
  afterEach(() => {
    dataProtection.$testReset();
  });

  test('[caller-t77] setSigned encrypts the value; it is read back in signed, unreadable in the header', async () => {
    await useProtection();
    assert.equal(cookieJar.protection, dataProtection);
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'session', 'user-42');
    });
    const value = set[0]?.value ?? '';
    assert.ok(value.startsWith('p:'));
    assert.equal(value.includes('user-42'), false);
    const { cookies } = await call(`session=${encodeURIComponent(value)}`);
    testMatch.same(cookies?.signed, { session: 'user-42' });
  });

  test('[caller-t78] a changed value, or one moved to another cookie, is left out', async () => {
    await useProtection();
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'session', 'user-42');
    });
    const value = set[0]?.value ?? '';
    const changed = `${value.slice(0, -2)}${value.endsWith('AA') ? 'BB' : 'AA'}`;
    const { cookies } = await call(
      `session=${encodeURIComponent(changed)}; admin=${encodeURIComponent(value)}; junk=p%3Axyz`,
    );
    testMatch.same(cookies?.signed, {});
    assert.equal(cookies?.plain['admin'], value);
  });

  test('[caller-t79] with a key ring, cookies signed with the secrets are still read', async () => {
    await useProtection({ CALLER_COOKIE_SECRETS: 'new;old' });
    const signed = `s:u1.${signatureOf('session=u1', 'old')}`;
    const { cookies } = await call(`session=${encodeURIComponent(signed)}`);
    testMatch.same(cookies?.signed, { session: 'u1' });
  });

  test('[caller-t80] without a loaded key ring a protected cookie is not read and secrets sign', async () => {
    await useProtection({ CALLER_COOKIE_SECRETS: 'new' });
    const { set } = await call(undefined, (ctx) => {
      cookieJar.setSigned(ctx, 'session', 'u1');
    });
    dataProtection.$testReset();
    assert.equal(cookieJar.protection, undefined);
    const { cookies, set: signed } = await call(
      `session=${encodeURIComponent(set[0]?.value ?? '')}`,
      (ctx) => {
        cookieJar.setSigned(ctx, 'other', 'u2');
      },
    );
    testMatch.same(cookies?.signed, {});
    assert.equal(signed[0]?.value, `s:u2.${signatureOf('other=u2', 'new')}`);
  });
});

describe('Cache-Control of an answer with a cookie', () => {
  test('[caller-t468] a header set before the cookie becomes private too, with and without the middleware', async () => {
    config.load({ sources: [testTool.source({})] });
    for (const [given, kept] of [
      ['public, max-age=60', 'private, max-age=60'],
      ['no-store', 'no-store'],
    ] as const) {
      const control = new ServerControl();
      await inCall({}, (ctx) => {
        ctx.setLocal(HTTP_RESPONSE, control);
        control.setHeader('cache-control', given);
        cookieJar.set(ctx, 'a', '1');
      });
      testMatch.same(control.headers, { 'cache-control': kept });
      const { answer } = await inCall({}, async (ctx) => {
        await registry.get(CallerCookie).invoke(ctx, undefined);
        ctx.find(HTTP_RESPONSE)?.setHeader('Cache-Control', given);
        cookieJar.set(ctx, 'a', '1');
      });
      testMatch.same(answer.headers, { 'Cache-Control': kept });
    }
  });
});
