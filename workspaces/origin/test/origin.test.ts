import { afterEach, describe, expect, it } from 'vitest';
import { config, ForbiddenError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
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

describe('[1.1] originClassifier', () => {
  it('[1.1.1] takes the host of Origin, else of Referer; not a URL gives nothing', () => {
    expect(
      originClassifier.classify('https://App.Leyyo.net:8443', 'https://other.com/x')?.host,
    ).toBe('app.leyyo.net');
    expect(originClassifier.classify(undefined, 'https://other.com/page?q=1')?.host).toBe(
      'other.com',
    );
    expect(originClassifier.classify('null', undefined)).toBeUndefined();
  });

  it('[1.1.2] sorts hosts: forbidden wins, then known, then dev, else other', () => {
    originClassifier.settings.configure({ known: ['*.leyyo.net'], forbidden: ['bad.leyyo.net'] });
    expect(originClassifier.classify('https://app.leyyo.net', undefined)?.kind).toBe('known');
    expect(originClassifier.classify('https://leyyo.net', undefined)?.kind).toBe('known');
    expect(originClassifier.classify('https://bad.leyyo.net', undefined)?.kind).toBe('forbidden');
    expect(originClassifier.classify('http://localhost:4200', undefined)?.kind).toBe('dev');
    expect(originClassifier.classify('http://[::1]:4200', undefined)?.kind).toBe('dev');
    expect(originClassifier.classify('https://example.com', undefined)?.kind).toBe('other');
  });

  it('[1.1.3] takes its lists from CALLER_ORIGIN_*', () => {
    config.load({ sources: [testTool.source({ CALLER_ORIGIN_KNOWN: 'a.com;b.com' })] });
    expect(originClassifier.classify('https://b.com', undefined)?.kind).toBe('known');
  });
});

describe('[1.2] @CallerOrigin', () => {
  it('[1.2.1] writes caller.originHost and caller.originKind', async () => {
    const { fields } = await enrich(CallerOrigin, { headers: { origin: 'http://localhost:4200' } });
    expect(fields).toEqual({ originHost: 'localhost', originKind: 'dev' });
  });

  it('[1.2.2] writes nothing without the headers or when it is off', async () => {
    expect((await enrich(CallerOrigin, {})).fields).toEqual({});
    originClassifier.settings.configure({ isEnabled: false });
    expect(
      (await enrich(CallerOrigin, { headers: { origin: 'http://localhost' } })).fields,
    ).toEqual({});
  });
});

describe('[1.3] @CallerOriginCheck', () => {
  it('[1.3.1] lets every call pass while CALLER_ORIGIN_SHOULD_REFUSE is off', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'] });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { origin: 'https://evil.example' },
    });
    expect(result).toBe(true);
  });

  it('[1.3.2] refuses a forbidden host with ForbiddenOriginError (403) and its host', async () => {
    originClassifier.settings.configure({ forbidden: ['*.evil.example'], shouldRefuse: true });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { referer: 'https://app.evil.example/page' },
    });
    expect(result).toBeInstanceOf(ForbiddenOriginError);
    expect(result).toBeInstanceOf(ForbiddenError);
    expect((result as ForbiddenOriginError).params).toMatchObject({ host: 'app.evil.example' });
  });

  it('[1.3.3] lets other hosts, calls without the headers and calls without a request pass', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'], shouldRefuse: true });
    const pass = async (given: Partial<HttpRequest> | undefined): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, given)).result;
    expect(await pass({ headers: { origin: 'https://good.example' } })).toBe(true);
    expect(await pass({})).toBe(true);
    expect(await pass(undefined)).toBe(true);
    originClassifier.settings.configure({ isEnabled: false });
    expect(await pass({ headers: { origin: 'https://evil.example' } })).toBe(true);
  });

  it('[1.3.4] takes CALLER_ORIGIN_SHOULD_REFUSE from the environment', async () => {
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
    expect(result).toBeInstanceOf(ForbiddenOriginError);
  });

  it('[1.3.5] a query stand-in of Origin never passes a forbidden Referer', async () => {
    originClassifier.settings.configure({ forbidden: ['evil.example'], shouldRefuse: true });
    const { result } = await runCheck(CallerOriginCheck, {
      method: 'POST',
      query: { '--origin': 'https://ok.example' },
      headers: { referer: 'https://evil.example/page' },
    });
    expect(result).toBeInstanceOf(ForbiddenOriginError);
  });

  it('[1.3.6] refuses a call that changes something without a host; safe calls pass', async () => {
    originClassifier.settings.configure({ shouldRefuse: true });
    const run = async (given: Partial<HttpRequest>): Promise<unknown> =>
      (await runCheck(CallerOriginCheck, given)).result;
    const missing = await run({ method: 'POST' });
    expect(missing).toBeInstanceOf(MissingOriginError);
    expect(missing).toBeInstanceOf(ForbiddenError);
    expect((missing as MissingOriginError).params).toMatchObject({ method: 'POST' });
    expect(await run({ method: 'DELETE', headers: { origin: 'null' } })).toBeInstanceOf(
      MissingOriginError,
    );
    expect(
      await run({ method: 'POST', query: { '--origin': 'https://ok.example' } }),
    ).toBeInstanceOf(MissingOriginError);
    expect(await run({ method: 'GET', headers: { origin: 'null' } })).toBe(true);
    expect(await run({ method: 'POST', headers: { origin: 'https://ok.example' } })).toBe(true);
    expect(await run({ method: 'POST', headers: { referer: 'https://ok.example/a' } })).toBe(true);
    originClassifier.settings.configure({ shouldRefuse: false });
    expect(await run({ method: 'POST' })).toBe(true);
  });
});
