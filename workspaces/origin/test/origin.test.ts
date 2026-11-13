import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  config,
  ForbiddenError,
  HandlerContext,
  registry,
  type ConfigSource,
  type DecoratorFactory,
  type MiddlewareDef,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';
import {
  CallerOrigin,
  CallerOriginCheck,
  ForbiddenOriginError,
  originClassifier,
} from '@leyyo/caller-origin';

class Probe {
  probe(): void {
    // The handler a test call stands for.
  }
}

function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

function request(given: Partial<HttpRequest>): HttpRequest {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: {},
    body: undefined,
    files: {},
    ...given,
  };
}

/** Runs a caller middleware in an HTTP call; returns the caller fields it set and the answer headers. */
async function enrich(
  middleware: DecoratorFactory<MiddlewareDef<undefined, 'enricher'>>,
  given: Partial<HttpRequest>,
): Promise<{ fields: Record<string, unknown>; answer: Record<string, string> }> {
  const answer: Record<string, string> = {};
  const fields = await asl.run('http', async () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    ctx.set(HTTP_REQUEST, request(given));
    ctx.setLocal(CALL_REQUEST, request(given));
    ctx.set(HTTP_RESPONSE, {
      setStatus: () => undefined,
      setHeader: (name, value) => {
        answer[name] = value;
      },
      setContentType: () => undefined,
      setCookie: () => undefined,
    });
    await registry.get(middleware).invoke(ctx, undefined);
    const values = caller as unknown as Record<string, unknown>;
    return Object.fromEntries(
      caller.fields
        .map((f): [string, unknown] => [f.name, values[f.name]])
        .filter(([, value]) => value !== undefined),
    );
  });
  return { fields, answer };
}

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
    config.load({ sources: [source({ CALLER_ORIGIN_KNOWN: 'a.com;b.com' })] });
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

/** Runs a caller check in an HTTP call; returns its answer or the error it threw, and the answer headers. */
async function runCheck(
  middleware: DecoratorFactory<MiddlewareDef<undefined, 'check'>>,
  given: Partial<HttpRequest> | undefined,
): Promise<{ result: unknown; answer: Record<string, string> }> {
  const answer: Record<string, string> = {};
  const result = await asl.run('http', async () => {
    const ctx = new HandlerContext({
      context: 'http',
      host: Probe,
      member: 'probe',
      raw: undefined,
    });
    if (given !== undefined) {
      ctx.set(HTTP_REQUEST, request(given));
      ctx.setLocal(CALL_REQUEST, request(given));
    }
    ctx.set(HTTP_RESPONSE, {
      setStatus: () => undefined,
      setHeader: (name, value) => {
        answer[name] = value;
      },
      setContentType: () => undefined,
      setCookie: () => undefined,
    });
    return registry
      .get(middleware)
      .invoke(ctx, undefined)
      .catch((e: unknown) => e);
  });
  return { result, answer };
}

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
        source({ CALLER_ORIGIN_FORBIDDEN: 'evil.example', CALLER_ORIGIN_SHOULD_REFUSE: 'true' }),
      ],
    });
    const { result } = await runCheck(CallerOriginCheck, {
      headers: { origin: 'https://evil.example' },
    });
    expect(result).toBeInstanceOf(ForbiddenOriginError);
  });
});
