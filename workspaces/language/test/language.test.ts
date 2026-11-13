import { afterEach, describe, expect, it } from 'vitest';
import {
  CALL_REQUEST,
  asl,
  callLanguage,
  config,
  DeveloperError,
  HandlerContext,
  languagePolicy,
  registry,
  testResets,
  type ConfigSource,
  type DecoratorFactory,
  type MiddlewareDef,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';
import { CallerLanguage, languageReader } from '@leyyo/caller-language';
import { locales } from '@leyyo/i18n-locale';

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

afterEach(async () => {
  config.$testReset();
  languageReader.settings.$testReset();
  await testResets.$testRun();
});

describe('[1.1] languageReader.resolve', () => {
  it('[1.1.1] negotiates through the language policy: by q, then by order, ISO 639-1 by default', () => {
    expect(languageReader.resolve('en;q=0.5, tr-tr, de;q=0.8, *, x_y, fr;q=0')).toBe('tr');
    expect(languageReader.resolve('fil, de;q=0.8')).toBe('de');
  });
});

describe('[1.2] the tag of a caller', () => {
  it('[1.2.1] nothing sent or nothing accepted gives no tag', () => {
    expect(languageReader.resolve(undefined)).toBeUndefined();
    expect(languageReader.resolve(' ')).toBeUndefined();
    expect(languageReader.resolve('fil, *')).toBeUndefined();
  });

  it('[1.2.2] the allowed locales of @leyyo/i18n-locale are matched, the closest one first', () => {
    locales.configure({ allowed: ['en', 'tr', 'pt-BR'] });
    locales.attach();
    expect(languageReader.resolve('tr-TR,en;q=0.8')).toBe('tr');
    expect(languageReader.resolve('pt-PT')).toBe('pt-BR');
    expect(languageReader.resolve('de-DE')).toBe('en');
  });

  it('[1.2.3] an alias of @leyyo/i18n-locale leads to its registered locale', () => {
    locales.register('en-x-foo-bar', { parent: 'en', aliases: ['en-Foo-Bar'] });
    locales.attach();
    expect(languageReader.resolve('en-Foo-Bar')).toBe('en-x-foo-bar');
  });

  it('[1.2.4] takes its settings from CALLER_LANGUAGE_*; off gives nothing', async () => {
    config.load({ sources: [source({ CALLER_LANGUAGE_HEADER: 'Language' })] });
    expect(languageReader.settings.current?.header).toBe('Language');
    const byOwnHeader = await enrich(CallerLanguage, { headers: { language: 'de' } });
    expect(byOwnHeader.fields).toEqual({ language: 'de', locale: 'de' });
    config.$testReset();
    config.load({ sources: [source({ CALLER_LANGUAGE: 'off' })] });
    expect(languageReader.resolve('tr')).toBeUndefined();
  });
});

describe('[1.3] @CallerLanguage', () => {
  it('[1.3.1] writes caller.language and caller.locale from Accept-Language or its query stand-in', async () => {
    const byHeader = await enrich(CallerLanguage, { headers: { 'accept-language': 'tr-TR' } });
    expect(byHeader.fields).toEqual({ language: 'tr', locale: 'tr' });
    const byQuery = await enrich(CallerLanguage, { query: { '--accept-language': 'de' } });
    expect(byQuery.fields).toEqual({ language: 'de', locale: 'de' });
  });

  it('[1.3.2] writes nothing when it is off', async () => {
    languageReader.settings.configure({ isEnabled: false });
    expect((await enrich(CallerLanguage, { headers: { 'accept-language': 'tr' } })).fields).toEqual(
      {},
    );
  });

  it('[1.3.3] a caller asking for nothing accepted gets the default language', async () => {
    callLanguage.setDefault('de');
    const { fields } = await enrich(CallerLanguage, { headers: { 'accept-language': 'fil' } });
    expect(fields).toEqual({ language: 'de', locale: 'de' });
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
    expect(given).toBe('tr');
  });
});

describe('[1.4] locales end to end', () => {
  /** The caller fields and the call's language for an Accept-Language value. */
  async function call(header: string): Promise<Record<string, unknown>> {
    return (await enrich(CallerLanguage, { headers: { 'accept-language': header } })).fields;
  }

  it('[1.4.1] without @leyyo/i18n-locale a call carries two-letter languages only', async () => {
    expect(languagePolicy.isUsed).toBe(false);
    expect(await call('pt-BR')).toEqual({ language: 'pt', locale: 'pt' });
    expect(await call('zh-Hant-TW')).toEqual({ language: 'zh', locale: 'zh' });
    expect(await call('en-x-foo-bar')).toEqual({ language: 'en', locale: 'en' });
    expect(await call('en-Foo-Bar')).toEqual({ language: 'en', locale: 'en' });
    asl.$test({}, () => {
      expect(() => {
        callLanguage.set('fil');
      }).toThrow(DeveloperError);
    });
  });

  it('[1.4.2] with it regions, scripts, custom locales and aliases reach the call', async () => {
    locales.register('en-x-foo-bar', { parent: 'en', aliases: ['en-Foo-Bar'] });
    locales.attach();
    expect(await call('pt-br')).toEqual({ language: 'pt', locale: 'pt-BR' });
    expect(await call('zh-hant')).toEqual({ language: 'zh', locale: 'zh-Hant' });
    expect(await call('en-x-foo-bar')).toEqual({ language: 'en', locale: 'en-x-foo-bar' });
    expect(await call('en-Foo-Bar, tr;q=0.5')).toEqual({ language: 'en', locale: 'en-x-foo-bar' });
  });
});
