import { afterEach, describe, expect, it } from 'vitest';
import { config, ForbiddenError } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import type { HttpRequest } from '@leyyo/server';
import { appParser, CallerApp, semver, CallerAppCheck, OutdatedAppError } from '@leyyo/caller-app';
import { enrich, runCheck } from '../../../test/support.ts';

afterEach(() => {
  config.$testReset();
  appParser.settings.$testReset();
});

describe('[1.1] appParser', () => {
  it('[1.1.1] reads the name and a cleaned version', () => {
    expect(appParser.parse('sales-mobile/v2.4')).toMatchObject({
      name: 'sales-mobile',
      version: '2.4.0',
    });
    expect(appParser.parse('sales-mobile')).toMatchObject({
      name: 'sales-mobile',
      version: undefined,
    });
    expect(appParser.parse('/1.0.0')).toBeUndefined();
  });

  it('[1.1.2] knows the known apps and an app older than its minimum', () => {
    appParser.settings.configure({ known: ['sales-mobile'], minimum: { 'sales-mobile': '2.0.0' } });
    expect(appParser.parse('sales-mobile/1.9.9')).toMatchObject({
      isKnown: true,
      isOutdated: true,
      minimum: '2.0.0',
    });
    expect(appParser.parse('sales-mobile/2.0.0')?.isOutdated).toBe(false);
    expect(appParser.parse('sales-mobile')?.isOutdated).toBe(true);
    expect(appParser.parse('other/0.0.1')).toMatchObject({ isKnown: false, isOutdated: false });
  });

  it('[1.1.3] takes its settings from CALLER_APP_*', () => {
    config.load({
      sources: [testTool.source({ CALLER_APP_KNOWN: 'a;b', CALLER_APP_MINIMUM: 'a=3.0.0' })],
    });
    expect(appParser.parse('a/2.0.0')).toMatchObject({ isKnown: true, isOutdated: true });
  });
});

describe('[1.2] @CallerApp', () => {
  it('[1.2.1] writes the app and tells an outdated app the version it needs', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } });
    const { fields, answer } = await enrich(CallerApp, { headers: { app: 'sales-mobile/1.0.0' } });
    expect(fields).toEqual({
      appName: 'sales-mobile',
      appVersion: '1.0.0',
      isKnownApp: false,
      isOutdatedApp: true,
    });
    expect(answer).toEqual({ 'App-Expected-Version': '2.0.0' });
  });

  it('[1.2.2] an up-to-date app gets no answer header; an empty answer header turns it off', async () => {
    appParser.settings.configure({ minimum: { web: '1.0.0' } });
    expect((await enrich(CallerApp, { headers: { app: 'web/1.2.0' } })).answer).toEqual({});
    appParser.settings.configure({ answerHeader: '' });
    expect((await enrich(CallerApp, { headers: { app: 'web/0.1.0' } })).answer).toEqual({});
  });

  it('[1.2.3] re-exports semver', () => {
    expect(semver.lt('1.0.0', '2.0.0')).toBe(true);
  });
});

describe('[1.3] @CallerAppCheck', () => {
  it('[1.3.1] lets every call pass while CALLER_APP_SHOULD_REFUSE is off', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } });
    const { result } = await runCheck(CallerAppCheck, { headers: { app: 'sales-mobile/1.0.0' } });
    expect(result).toBe(true);
  });

  it('[1.3.2] refuses an outdated app with OutdatedAppError (403) and the version it needs', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' }, shouldRefuse: true });
    const { result, answer } = await runCheck(CallerAppCheck, {
      headers: { app: 'sales-mobile/1.4' },
    });
    expect(result).toBeInstanceOf(OutdatedAppError);
    expect(result).toBeInstanceOf(ForbiddenError);
    expect((result as OutdatedAppError).params).toMatchObject({
      app: 'sales-mobile',
      version: '1.4.0',
      minimum: '2.0.0',
    });
    expect(answer).toEqual({ 'App-Expected-Version': '2.0.0' });
    const unversioned = await runCheck(CallerAppCheck, { headers: { app: 'sales-mobile' } });
    expect(unversioned.result).toBeInstanceOf(OutdatedAppError);
    expect((unversioned.result as OutdatedAppError).params['version']).toBeUndefined();
  });

  it('[1.3.3] lets up-to-date apps, apps without a minimum and calls without the header pass', async () => {
    appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' }, shouldRefuse: true });
    const pass = async (given: Partial<HttpRequest> | undefined): Promise<unknown> =>
      (await runCheck(CallerAppCheck, given)).result;
    expect(await pass({ headers: { app: 'sales-mobile/2.0.0' } })).toBe(true);
    expect(await pass({ headers: { app: 'web/0.0.1' } })).toBe(true);
    expect(await pass({})).toBe(true);
    expect(await pass(undefined)).toBe(true);
    appParser.settings.configure({ isEnabled: false });
    expect(await pass({ headers: { app: 'sales-mobile/1.0.0' } })).toBe(true);
  });

  it('[1.3.4] takes CALLER_APP_SHOULD_REFUSE from the environment', async () => {
    config.load({
      sources: [
        testTool.source({ CALLER_APP_MINIMUM: 'web=2.0.0', CALLER_APP_SHOULD_REFUSE: 'true' }),
      ],
    });
    const { result } = await runCheck(CallerAppCheck, { headers: { app: 'web/1.0.0' } });
    expect(result).toBeInstanceOf(OutdatedAppError);
  });
});
