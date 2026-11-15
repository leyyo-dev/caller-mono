import { afterEach, describe, expect, it } from 'vitest';
import type { HandlerContext } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { asl, CALL_REQUEST, config, logger, type CallRequest } from '@leyyo/core';
import {
  caller,
  CallerQueryConfig,
  callerHeaders,
  CallerSettings,
  defineCallerEnricher,
  LruCache,
  OriginKindItems,
} from '@leyyo/caller';
import { handlerContext } from '../../../test/support.ts';

/** A handler context of `kind`, with the caller's request `given` when there is one. */
function context(given?: Partial<CallRequest>, kind = 'http'): HandlerContext {
  const ctx = handlerContext(kind);
  if (given !== undefined) {
    ctx.setLocal(CALL_REQUEST, { query: {}, headers: {}, ...given });
  }
  return ctx;
}

afterEach(() => {
  config.$testReset();
  callerHeaders.query.$testReset();
  logger.$testReset();
});

describe('[1.1] callerHeaders', () => {
  it('[1.1.1] reads a header in any case, trimmed', () => {
    const ctx = context({ headers: { 'accept-language': ' tr ' } });
    expect(callerHeaders.read(ctx, 'Accept-Language')).toBe('tr');
  });

  it('[1.1.2] falls back to the query with the prefix, a header wins', () => {
    expect(callerHeaders.read(context({ query: { '--app': 'web/1.0.0' } }), 'App')).toBe(
      'web/1.0.0',
    );
    expect(callerHeaders.read(context({ query: { '--App': ['a/1', 'b/2'] } }), 'app')).toBe('a/1');
    const both = context({ headers: { app: 'header/1' }, query: { '--app': 'query/1' } });
    expect(callerHeaders.read(both, 'App')).toBe('header/1');
  });

  it('[1.1.3] the query prefix comes from CALLER_QUERY_PREFIX, CALLER_QUERY=off turns it off', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'h.' })] });
    expect(callerHeaders.read(context({ query: { 'h.app': 'x/1' } }), 'App')).toBe('x/1');
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    expect(callerHeaders.read(context({ query: { '--app': 'x/1' } }), 'App')).toBeUndefined();
  });

  it('[1.1.4] nothing without a request, nothing for an empty value', () => {
    expect(callerHeaders.read(context(), 'App')).toBeUndefined();
    expect(callerHeaders.read(context({ headers: { app: '  ' } }), 'App')).toBeUndefined();
  });

  it('[1.1.5] never takes Origin or Referer from the query', () => {
    const ctx = context({
      query: { '--origin': 'https://ok.example', '--Referer': 'https://ok.example/page' },
    });
    expect(callerHeaders.read(ctx, 'Origin')).toBeUndefined();
    expect(callerHeaders.read(ctx, 'referer')).toBeUndefined();
    const sent = context({ headers: { origin: 'https://evil.example' } });
    expect(callerHeaders.read(sent, 'Origin')).toBe('https://evil.example');
  });
});

describe('[1.2] CallerSettings', () => {
  it('[1.2.1] uses the defaults before the config is loaded', () => {
    expect(new CallerSettings(CallerQueryConfig).current?.prefix).toBe('--');
  });

  it('[1.2.2] code wins over the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'env.' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    expect(settings.current?.prefix).toBe('env.');
    settings.configure({ prefix: 'code.' });
    expect(settings.current?.prefix).toBe('code.');
  });

  it('[1.2.3] isEnabled in code wins over the switch of the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    expect(settings.current).toBeUndefined();
    settings.configure({ isEnabled: true });
    expect(settings.current?.prefix).toBe('--');
    settings.configure({ isEnabled: false });
    expect(settings.current).toBeUndefined();
  });
});

describe('[1.3] defineCallerEnricher', () => {
  const calls: string[] = [];
  const quiet = defineCallerEnricher('caller-test.Quiet', (ctx) => {
    calls.push(ctx.member);
    caller.set('appName', 'probe');
  });
  const failing = defineCallerEnricher('caller-test.Failing', () => {
    throw new Error('boom');
  });

  it('[1.3.1] writes into caller in an HTTP call', async () => {
    const name = await asl.run('http', async () => {
      await quiet.invoke(context({}), undefined);
      return caller.appName;
    });
    expect(name).toBe('probe');
    expect(calls).toEqual(['probe']);
  });

  it('[1.3.2] does nothing without a request', async () => {
    calls.length = 0;
    await asl.run('http', () => quiet.invoke(context(), undefined));
    expect(calls).toEqual([]);
  });

  it('[1.3.3] logs an error as a warning and lets the call go on', async () => {
    const lines = logger.$testCapture();
    await asl.run('http', () => failing.invoke(context({}), undefined));
    expect(lines[0]?.level).toBe('warn');
    expect(lines[0]?.message).toBe('caller middleware failed');
  });

  it('[1.3.4] writes into caller in a WebSocket call, from the upgrade request', async () => {
    const ctx = context({ headers: { app: 'web/2.0.0' } }, 'ws');
    const found = await asl.run('ws', async () => {
      await defineCallerEnricher('caller-test.Ws', (c) => {
        caller.set('appName', callerHeaders.read(c, 'App') ?? '');
      }).invoke(ctx, undefined);
      return caller.appName;
    });
    expect(found).toBe('web/2.0.0');
  });
});

describe('[1.4] caller', () => {
  it('[1.4.1] marks the IP and the user as personal data and knows every origin kind', () => {
    expect(caller.fields.find((f) => f.name === 'ip')?.rule.pii).toBe(true);
    expect(caller.fields.find((f) => f.name === 'userId')?.rule.pii).toBe(true);
    expect(OriginKindItems).toEqual(['known', 'forbidden', 'dev', 'other']);
  });
});

describe('[1.5] LruCache', () => {
  it('[1.5.1] computes once and forgets the least recently used entry', () => {
    const cache = new LruCache<string, number>(2);
    let computed = 0;
    const compute = (key: string): number => {
      computed++;
      return key.length;
    };
    cache.get('a', compute);
    cache.get('bb', compute);
    cache.get('a', compute);
    cache.get('ccc', compute);
    expect(computed).toBe(3);
    expect(cache.size).toBe(2);
    cache.get('bb', compute);
    expect(computed).toBe(4);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('[1.5.2] counts the entries it evicts; a cache of no size keeps one', () => {
    const cache = new LruCache<string, number>(2);
    for (const key of ['a', 'b', 'c', 'd', 'a']) {
      cache.get(key, () => 1);
    }
    expect(cache.size).toBe(2);
    expect(cache.evicted).toBe(3);
    const tiny = new LruCache<string, number>(0);
    tiny.get('a', () => 1);
    tiny.get('b', () => 1);
    expect(tiny.size).toBe(1);
  });
});
