import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, ForbiddenError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import type { HttpRequest } from '@leyyo/server';
import { appParser, CallerApp, semver, CallerAppCheck, OutdatedAppError } from '@leyyo/caller-app';
import { enrich, runCheck } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  appParser.settings.$testReset();
});

describe('appParser', () => {
  test('[caller-t37] reads the name and a cleaned version', () => {
    testMatch.like(appParser.parse('sales-mobile/v2.4'), {
      name: 'sales-mobile',
      version: '2.4.0',
    });
    testMatch.like(appParser.parse('sales-mobile'), {
      name: 'sales-mobile',
      version: undefined,
    });
    assert.equal(appParser.parse('/1.0.0'), undefined);
  });

  test('[caller-t38] knows the known apps and an app older than its minimum', () => {
    appParser.settings.configure({ known: ['sales-mobile'], minimum: { 'sales-mobile': '2.0.0' } });
    testMatch.like(appParser.parse('sales-mobile/1.9.9'), {
      isKnown: true,
      isOutdated: true,
      minimum: '2.0.0',
    });
    assert.equal(appParser.parse('sales-mobile/2.0.0')?.isOutdated, false);
    assert.equal(appParser.parse('sales-mobile')?.isOutdated, true);
    testMatch.like(appParser.parse('other/0.0.1'), { isKnown: false, isOutdated: false });
  });

  test('[caller-t39] takes its settings from CALLER_APP_*', () => {
    config.load({
      sources: [testTool.source({ CALLER_APP_KNOWN: 'a;b', CALLER_APP_MINIMUM: 'a=3.0.0' })],
    });
    testMatch.like(appParser.parse('a/2.0.0'), { isKnown: true, isOutdated: true });
  });
});

describe('@CallerApp', () => {
  test('[caller-t40] writes the app and tells an outdated app the version it needs', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } });
    const { fields, answer } = await enrich(CallerApp, { headers: { app: 'sales-mobile/1.0.0' } });
    testMatch.same(fields, {
      appName: 'sales-mobile',
      appVersion: '1.0.0',
      isKnownApp: false,
      isOutdatedApp: true,
    });
    testMatch.same(answer, { 'App-Expected-Version': '2.0.0' });
  });

  test('[caller-t41] an up-to-date app gets no answer header; an empty answer header turns it off', async () => {
    appParser.settings.configure({ minimum: { web: '1.0.0' } });
    testMatch.same((await enrich(CallerApp, { headers: { app: 'web/1.2.0' } })).answer, {});
    appParser.settings.configure({ answerHeader: '' });
    testMatch.same((await enrich(CallerApp, { headers: { app: 'web/0.1.0' } })).answer, {});
  });

  test('[caller-t42] re-exports semver', () => {
    assert.equal(semver.lt('1.0.0', '2.0.0'), true);
  });
});

describe('@CallerAppCheck', () => {
  test('[caller-t43] lets every call pass while CALLER_APP_SHOULD_REFUSE is off', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } });
    const { result } = await runCheck(CallerAppCheck, { headers: { app: 'sales-mobile/1.0.0' } });
    assert.equal(result, true);
  });

  test('[caller-t44] refuses an outdated app with OutdatedAppError (403) and the version it needs', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' }, shouldRefuse: true });
    const { result, answer } = await runCheck(CallerAppCheck, {
      headers: { app: 'sales-mobile/1.4' },
    });
    assert.ok(result instanceof OutdatedAppError);
    assert.ok(result instanceof ForbiddenError);
    testMatch.like(result.params, {
      app: 'sales-mobile',
      version: '1.4.0',
      minimum: '2.0.0',
    });
    testMatch.same(answer, { 'App-Expected-Version': '2.0.0' });
    const unversioned = await runCheck(CallerAppCheck, { headers: { app: 'sales-mobile' } });
    assert.ok(unversioned.result instanceof OutdatedAppError);
    assert.equal(unversioned.result.params['version'], undefined);
  });

  test('[caller-t45] lets up-to-date apps, apps without a minimum and calls without the header pass', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' }, shouldRefuse: true });
    const pass = async (given: Partial<HttpRequest> | undefined): Promise<unknown> =>
      (await runCheck(CallerAppCheck, given)).result;
    assert.equal(await pass({ headers: { app: 'sales-mobile/2.0.0' } }), true);
    assert.equal(await pass({ headers: { app: 'web/0.0.1' } }), true);
    assert.equal(await pass({}), true);
    assert.equal(await pass(undefined), true);
    appParser.settings.configure({ isEnabled: false });
    assert.equal(await pass({ headers: { app: 'sales-mobile/1.0.0' } }), true);
  });

  test('[caller-t46] takes CALLER_APP_SHOULD_REFUSE from the environment', async () => {
    config.load({
      sources: [
        testTool.source({ CALLER_APP_MINIMUM: 'web=2.0.0', CALLER_APP_SHOULD_REFUSE: 'true' }),
      ],
    });
    const { result } = await runCheck(CallerAppCheck, { headers: { app: 'web/1.0.0' } });
    assert.ok(result instanceof OutdatedAppError);
  });
});
