import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ForbiddenError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import type { HttpRequest } from '@leyyo/server';
import {
  CallerOrigin,
  CallerOriginCheck,
  ForbiddenOriginError,
  MissingOriginError,
  originClassifier,
  UnknownOriginError,
} from '@leyyo/caller-origin';
import { enrich, runCheck } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  originClassifier.settings.$testReset();
});

describe('originClassifier', () => {
  test('[caller-t173] takes the host of Origin, else of Referer; not a URL gives nothing', () => {
    assert.equal(
      originClassifier.classify('https://App.Leyyo.dev:8443', 'https://other.com/x')?.host,
      'app.leyyo.dev',
    );
    assert.equal(
      originClassifier.classify(undefined, 'https://other.com/page?q=1')?.host,
      'other.com',
    );
    assert.equal(originClassifier.classify('null', undefined), undefined);
  });

  test('[caller-t174] sorts hosts: forbidden wins, then known, then dev, else other', () => {
    originClassifier.settings.configure({ known: ['*.leyyo.dev'], forbidden: ['bad.leyyo.dev'] });
    assert.equal(originClassifier.classify('https://app.leyyo.dev', undefined)?.kind, 'known');
    assert.equal(originClassifier.classify('https://leyyo.dev', undefined)?.kind, 'known');
    assert.equal(originClassifier.classify('https://bad.leyyo.dev', undefined)?.kind, 'forbidden');
    assert.equal(originClassifier.classify('http://localhost:4200', undefined)?.kind, 'dev');
    assert.equal(originClassifier.classify('http://[::1]:4200', undefined)?.kind, 'dev');
    assert.equal(originClassifier.classify('https://example.com', undefined)?.kind, 'other');
  });

  test('[caller-t175] takes its lists from CALLER_ORIGIN_*', () => {
    config.load({ sources: [testTool.source({ CALLER_ORIGIN_KNOWN: 'a.com;b.com' })] });
    assert.equal(originClassifier.classify('https://b.com', undefined)?.kind, 'known');
  });
});

describe('@CallerOrigin', () => {
  test('[caller-t176] writes caller.originHost and caller.originKind', async () => {
    const { fields } = await enrich(CallerOrigin, { headers: { origin: 'http://localhost:4200' } });
    testMatch.same(fields, { originHost: 'localhost', originKind: 'dev' });
  });

  test('[caller-t177] writes nothing without the headers or when it is off', async () => {
    testMatch.same((await enrich(CallerOrigin, {})).fields, {});
    originClassifier.settings.configure({ isEnabled: false });
    testMatch.same(
      (await enrich(CallerOrigin, { headers: { origin: 'http://localhost' } })).fields,
      {},
    );
  });
});

describe('@CallerOriginCheck', () => {
  test('[caller-t178] lets every call pass while CALLER_ORIGIN_SHOULD_REFUSE is off', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'] });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(result, true);
  });

  test('[caller-t179] refuses a forbidden host with ForbiddenOriginError (403) and its host', async () => {
    originClassifier.settings.configure({ forbidden: ['*.evil.example'], shouldRefuse: true });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { referer: 'https://app.evil.example/page' },
    });
    assert.ok(result instanceof ForbiddenOriginError);
    assert.ok(result instanceof ForbiddenError);
    testMatch.like(result.params, { host: 'app.evil.example' });
  });

  test('[caller-t180] lets other hosts, calls without the headers and calls without a request pass', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'], shouldRefuse: true });
    const pass = async (given: Partial<HttpRequest> | undefined): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, given)).result;
    assert.equal(await pass({ headers: { origin: 'https://good.example' } }), true);
    assert.equal(await pass({}), true);
    assert.equal(await pass(undefined), true);
    originClassifier.settings.configure({ isEnabled: false });
    assert.equal(await pass({ headers: { origin: 'https://evil.example' } }), true);
  });

  test('[caller-t181] takes CALLER_ORIGIN_SHOULD_REFUSE from the environment', async () => {
    config.load({
      sources: [
        testTool.source({
          CALLER_ORIGIN_FORBIDDEN: 'evil.example',
          CALLER_ORIGIN_SHOULD_REFUSE: 'true',
        }),
      ],
    });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { origin: 'https://evil.example' },
    });
    assert.ok(result instanceof ForbiddenOriginError);
  });

  test('[caller-t182] a query stand-in of Origin never passes a forbidden Referer', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'], shouldRefuse: true });
    const { result } = await runCheck(CallerOriginCheck, {
      method: 'POST',
      query: { '--origin': 'https://ok.example' },
      headers: { referer: 'https://evil.example/page' },
    });
    assert.ok(result instanceof ForbiddenOriginError);
  });

  test('[caller-t183] refuses a call that changes something without a host; safe calls pass', async () => {
    originClassifier.settings.configure({ shouldRefuse: true });
    const run = async (given: Partial<HttpRequest>): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, given)).result;
    const missing = await run({ method: 'POST' });
    assert.ok(missing instanceof MissingOriginError);
    assert.ok(missing instanceof ForbiddenError);
    testMatch.like(missing.params, { method: 'POST' });
    assert.ok(
      (await run({ method: 'DELETE', headers: { origin: 'null' } })) instanceof MissingOriginError,
    );
    assert.ok(
      (await run({ method: 'POST', query: { '--origin': 'https://ok.example' } })) instanceof
        MissingOriginError,
    );
    assert.equal(await run({ method: 'GET', headers: { origin: 'null' } }), true);
    assert.equal(await run({ method: 'POST', headers: { origin: 'https://ok.example' } }), true);
    assert.equal(await run({ method: 'POST', headers: { referer: 'https://ok.example/a' } }), true);
    originClassifier.settings.configure({ shouldRefuse: false });
    assert.equal(await run({ method: 'POST' }), true);
  });

  test('[caller-t398] with CALLER_ORIGIN_SHOULD_ALLOW_ONLY_KNOWN only known hosts call; dev hosts only in development and test', async () => {
    const run = async (origin?: string): Promise<unknown> =>
      (
        await runCheck(CallerOriginCheck, {
          method: 'POST',
          headers: origin === undefined ? {} : { origin },
        })
      ).result;
    originClassifier.settings.configure({
      known: ['*.shop.example'],
      shouldRefuse: true,
      shouldAllowOnlyKnown: true,
    });
    assert.equal(await run('https://app.shop.example'), true);
    const other = await run('https://partner.example');
    assert.ok(other instanceof UnknownOriginError);
    assert.ok(other instanceof ForbiddenError);
    testMatch.like(other.params, { host: 'partner.example' });
    assert.equal(await run('http://localhost:4200'), true);
    assert.ok((await run()) instanceof MissingOriginError);
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    assert.ok((await run('http://localhost:4200')) instanceof UnknownOriginError);
    assert.equal(await run('https://app.shop.example'), true);
    // Off by default: another host still passes.
    originClassifier.settings.configure({ shouldAllowOnlyKnown: false });
    assert.equal(await run('https://partner.example'), true);
  });

  test('[caller-t399] a WebSocket from a page of another host is refused; one without a host passes', async () => {
    originClassifier.settings.configure({ known: ['shop.example'], shouldRefuse: true });
    const ws = async (headers: Record<string, string>): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, { method: 'GET', headers }, 'ws')).result;
    const hijack = await ws({ origin: 'https://evil.example' });
    assert.ok(hijack instanceof UnknownOriginError);
    testMatch.like(hijack.params, { host: 'evil.example' });
    assert.equal(await ws({ origin: 'https://shop.example' }), true);
    assert.equal(await ws({}), true);
    // An HTTP GET of the same host passes: only an upgrade is held to the known hosts.
    assert.equal(
      (
        await runCheck(CallerOriginCheck, {
          method: 'GET',
          headers: { origin: 'https://evil.example' },
        })
      ).result,
      true,
    );
    // Without CALLER_ORIGIN_SHOULD_REFUSE nothing is refused.
    originClassifier.settings.configure({ shouldRefuse: false });
    assert.equal(await ws({ origin: 'https://evil.example' }), true);
  });

  test('[caller-t447] a WebSocket whose page hides its origin (Origin: null) is refused; one without the header passes', async () => {
    originClassifier.settings.configure({ known: ['shop.example'], shouldRefuse: true });
    const ws = async (headers: Record<string, string>): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, { method: 'GET', headers }, 'ws')).result;
    // A sandboxed iframe of any page sends it, with the cookies of the site.
    for (const origin of ['null', 'not a url', 'file://']) {
      const hidden = await ws({ origin });
      assert.ok(hidden instanceof MissingOriginError, origin);
      testMatch.like(hidden.params, { method: 'WebSocket' });
    }
    assert.equal(await ws({}), true);
    // A safe HTTP call with a hidden origin still passes.
    const safe = await runCheck(CallerOriginCheck, { method: 'GET', headers: { origin: 'null' } });
    assert.equal(safe.result, true);
  });
});
