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
import { appParser, CallerApp, semver, CallerAppCheck, OutdatedAppError } from '@leyyo/caller-app';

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
    config.load({ sources: [source({ CALLER_APP_KNOWN: 'a;b', CALLER_APP_MINIMUM: 'a=3.0.0' })] });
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
      sources: [source({ CALLER_APP_MINIMUM: 'web=2.0.0', CALLER_APP_SHOULD_REFUSE: 'true' })],
    });
    const { result } = await runCheck(CallerAppCheck, { headers: { app: 'web/1.0.0' } });
    expect(result).toBeInstanceOf(OutdatedAppError);
  });
});
