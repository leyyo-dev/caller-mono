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
} from '@leyyo/caller-origin';
import { enrich, runCheck } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  originClassifier.settings.$testReset();
});

describe('originClassifier', () => {
  test('[caller-t173] takes the host of Origin, else of Referer; not a URL gives nothing', () => {
    assert.equal(
      originClassifier.classify('https://App.Leyyo.net:8443', 'https://other.com/x')?.host,
      'app.leyyo.net',
    );
    assert.equal(
      originClassifier.classify(undefined, 'https://other.com/page?q=1')?.host,
      'other.com',
    );
    assert.equal(originClassifier.classify('null', undefined), undefined);
  });

  test('[caller-t174] sorts hosts: forbidden wins, then known, then dev, else other', () => {
    originClassifier.settings.configure({ known: ['*.leyyo.net'], forbidden: ['bad.leyyo.net'] });
    assert.equal(originClassifier.classify('https://app.leyyo.net', undefined)?.kind, 'known');
    assert.equal(originClassifier.classify('https://leyyo.net', undefined)?.kind, 'known');
    assert.equal(originClassifier.classify('https://bad.leyyo.net', undefined)?.kind, 'forbidden');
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
});
