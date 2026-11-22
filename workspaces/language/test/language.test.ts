import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  asl,
  callLanguage,
  config,
  DeveloperError,
  languagePolicy,
  registry,
  testResets,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { CallerLanguage, languageReader } from '@leyyo/caller-language';
import { locales } from '@leyyo/i18n-locale';
import { enrich, inCall } from '../../../test/support.ts';

afterEach(async () => {
  config.$testReset();
  languageReader.settings.$testReset();
  await testResets.$testRun();
});

describe('languageReader.resolve', () => {
  test('[caller-t148] negotiates through the language policy: by q, then by order, ISO 639-1 by default', () => {
    assert.equal(languageReader.resolve('en;q=0.5, tr-tr, de;q=0.8, *, x_y, fr;q=0'), 'tr');
    assert.equal(languageReader.resolve('fil, de;q=0.8'), 'de');
  });
});

describe('the tag of a caller', () => {
  test('[caller-t149] nothing sent or nothing accepted gives no tag', () => {
    assert.equal(languageReader.resolve(undefined), undefined);
    assert.equal(languageReader.resolve(' '), undefined);
    assert.equal(languageReader.resolve('fil, *'), undefined);
  });

  test('[caller-t150] the allowed locales of @leyyo/i18n-locale are matched, the closest one first', () => {
    locales.configure({ allowed: ['en', 'tr', 'pt-BR'] });
    locales.attach();
    assert.equal(languageReader.resolve('tr-TR,en;q=0.8'), 'tr');
    assert.equal(languageReader.resolve('pt-PT'), 'pt-BR');
    // No allowed locale is close: no tag; the call keeps the default language (the enricher).
    assert.equal(languageReader.resolve('de-DE'), undefined);
  });

  test('[caller-t151] an alias of @leyyo/i18n-locale leads to its registered locale', () => {
    locales.register('en-x-foo-bar', { parent: 'en', aliases: ['en-Foo-Bar'] });
    locales.attach();
    assert.equal(languageReader.resolve('en-Foo-Bar'), 'en-x-foo-bar');
  });

  test('[caller-t152] takes its settings from CALLER_LANGUAGE_*; off gives nothing', async () => {
    config.load({ sources: [testTool.source({ CALLER_LANGUAGE_HEADER: 'Language' })] });
    assert.equal(languageReader.settings.current?.header, 'Language');
    const byOwnHeader = await enrich(CallerLanguage, { headers: { language: 'de' } });
    testMatch.same(byOwnHeader.fields, { language: 'de', locale: 'de' });
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_LANGUAGE: 'off' })] });
    assert.equal(languageReader.resolve('tr'), undefined);
  });
});

describe('@CallerLanguage', () => {
  test('[caller-t153] writes caller.language and caller.locale from Accept-Language or its query stand-in', async () => {
    const byHeader = await enrich(CallerLanguage, { headers: { 'accept-language': 'tr-TR' } });
    testMatch.same(byHeader.fields, { language: 'tr', locale: 'tr' });
    const byQuery = await enrich(CallerLanguage, { query: { '--accept-language': 'de' } });
    testMatch.same(byQuery.fields, { language: 'de', locale: 'de' });
  });

  test('[caller-t154] writes nothing when it is off', async () => {
    languageReader.settings.configure({ isEnabled: false });
    testMatch.same(
      (await enrich(CallerLanguage, { headers: { 'accept-language': 'tr' } })).fields,
      {},
    );
  });

  test('[caller-t155] a caller asking for nothing accepted gets the default language', async () => {
    callLanguage.setDefault('de');
    const { fields } = await enrich(CallerLanguage, { headers: { 'accept-language': 'fil' } });
    testMatch.same(fields, { language: 'de', locale: 'de' });
  });

  test('[caller-t156] writes the language of the call of leyyo/core', async () => {
    const { result: given } = await inCall(
      { headers: { 'accept-language': 'tr-tr' } },
      async (ctx) => {
        await registry.get(CallerLanguage).invoke(ctx, undefined);
        return callLanguage.given;
      },
    );
    assert.equal(given, 'tr');
  });
});

describe('locales end to end', () => {
  /** The caller fields and the call's language for an Accept-Language value. */
  async function call(header: string): Promise<Record<string, unknown>> {
    return (await enrich(CallerLanguage, { headers: { 'accept-language': header } })).fields;
  }

  test('[caller-t157] without @leyyo/i18n-locale a call carries two-letter languages only', async () => {
    assert.equal(languagePolicy.isUsed, false);
    testMatch.same(await call('pt-BR'), { language: 'pt', locale: 'pt' });
    testMatch.same(await call('zh-Hant-TW'), { language: 'zh', locale: 'zh' });
    testMatch.same(await call('en-x-foo-bar'), { language: 'en', locale: 'en' });
    testMatch.same(await call('en-Foo-Bar'), { language: 'en', locale: 'en' });
    asl.$test({}, () => {
      assert.throws(() => {
        callLanguage.set('fil');
      }, DeveloperError);
    });
  });

  test('[caller-t158] with it regions, scripts, custom locales and aliases reach the call', async () => {
    locales.register('en-x-foo-bar', { parent: 'en', aliases: ['en-Foo-Bar'] });
    locales.attach();
    testMatch.same(await call('pt-br'), { language: 'pt', locale: 'pt-BR' });
    testMatch.same(await call('zh-hant'), { language: 'zh', locale: 'zh-Hant' });
    testMatch.same(await call('en-x-foo-bar'), { language: 'en', locale: 'en-x-foo-bar' });
    testMatch.same(await call('en-Foo-Bar, tr;q=0.5'), { language: 'en', locale: 'en-x-foo-bar' });
  });
});
