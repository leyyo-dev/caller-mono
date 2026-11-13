import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  callLanguage,
  config,
  HandlerContext,
  registry,
  type ConfigSource,
  type DecoratorFactory,
  type MiddlewareDef,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';
import { CallerLanguage, languageMatcher, match } from '@leyyo/caller-language';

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
  languageMatcher.settings.$testReset();
});

describe('[1.1] languageMatcher.parse', () => {
  it('[1.1.1] orders tags by q, then by order, canonical, without malformed ones', () => {
    expect(languageMatcher.parse('en;q=0.5, tr-tr, de;q=0.8, *, x_y, fr;q=0')).toEqual([
      'tr-TR',
      'de',
      'en',
    ]);
  });
});

describe('[1.2] languageMatcher.resolve', () => {
  it('[1.2.1] without available languages takes the first choice, else the default', () => {
    expect(languageMatcher.resolve('tr-TR,en;q=0.8')).toEqual({ language: 'tr', locale: 'tr-TR' });
    expect(languageMatcher.resolve(undefined)).toEqual({ language: 'en', locale: 'en' });
  });

  it('[1.2.2] matches the available languages and keeps the requested region', () => {
    languageMatcher.settings.configure({ available: ['en', 'tr'], default: 'en' });
    expect(languageMatcher.resolve('tr-TR,en;q=0.8')).toEqual({ language: 'tr', locale: 'tr-TR' });
    expect(languageMatcher.resolve('de-DE')).toEqual({ language: 'en', locale: 'en' });
  });

  it('[1.2.3] replaces tags before matching', () => {
    languageMatcher.settings.configure({ available: ['he', 'en'], replace: { iw: 'he' } });
    expect(languageMatcher.resolve('iw')?.language).toBe('he');
  });

  it('[1.2.4] takes its settings from CALLER_LANGUAGE_*; off gives nothing', () => {
    config.load({
      sources: [source({ CALLER_LANGUAGE_AVAILABLE: 'en;de', CALLER_LANGUAGE_DEFAULT: 'de' })],
    });
    expect(languageMatcher.resolve('fr')?.language).toBe('de');
    config.$testReset();
    config.load({ sources: [source({ CALLER_LANGUAGE: 'off' })] });
    expect(languageMatcher.resolve('tr')).toBeUndefined();
  });
});

describe('[1.3] @CallerLanguage', () => {
  it('[1.3.1] writes caller.language and caller.locale from Accept-Language or its query stand-in', async () => {
    const byHeader = await enrich(CallerLanguage, { headers: { 'accept-language': 'tr-TR' } });
    expect(byHeader.fields).toEqual({ language: 'tr', locale: 'tr-TR' });
    const byQuery = await enrich(CallerLanguage, { query: { '--accept-language': 'de' } });
    expect(byQuery.fields).toEqual({ language: 'de', locale: 'de' });
  });

  it('[1.3.2] writes nothing when it is off', async () => {
    languageMatcher.settings.configure({ isEnabled: false });
    expect((await enrich(CallerLanguage, { headers: { 'accept-language': 'tr' } })).fields).toEqual(
      {},
    );
  });

  it('[1.3.3] re-exports the matcher of the library', () => {
    expect(match(['tr-TR'], ['en', 'tr'], 'en')).toBe('tr');
  });

  it('[1.3.4] writes the language of the call of leyyo/core', async () => {
    const given = await asl.run('http', async () => {
      const ctx = new HandlerContext({
        context: 'http',
        host: Probe,
        member: 'probe',
        raw: undefined,
      });
      ctx.set(HTTP_REQUEST, request({ headers: { 'accept-language': 'tr-tr' } }));
      ctx.setLocal(CALL_REQUEST, request({ headers: { 'accept-language': 'tr-tr' } }));
      await registry.get(CallerLanguage).invoke(ctx, undefined);
      return callLanguage.given;
    });
    expect(given).toBe('tr-TR');
  });
});
