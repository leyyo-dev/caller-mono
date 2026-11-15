import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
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
  test('[1.1.1] reads a header in any case, trimmed', () => {
    const ctx = context({ headers: { 'accept-language': ' tr ' } });
    assert.equal(callerHeaders.read(ctx, 'Accept-Language'), 'tr');
  });

  test('[1.1.2] falls back to the query with the prefix, a header wins', () => {
    assert.equal(
      callerHeaders.read(context({ query: { '--app': 'web/1.0.0' } }), 'App'),
      'web/1.0.0',
    );
    assert.equal(callerHeaders.read(context({ query: { '--App': ['a/1', 'b/2'] } }), 'app'), 'a/1');
    const both = context({ headers: { app: 'header/1' }, query: { '--app': 'query/1' } });
    assert.equal(callerHeaders.read(both, 'App'), 'header/1');
  });

  test('[1.1.3] the query prefix comes from CALLER_QUERY_PREFIX, CALLER_QUERY=off turns it off', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'h.' })] });
    assert.equal(callerHeaders.read(context({ query: { 'h.app': 'x/1' } }), 'App'), 'x/1');
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    assert.equal(callerHeaders.read(context({ query: { '--app': 'x/1' } }), 'App'), undefined);
  });

  test('[1.1.4] nothing without a request, nothing for an empty value', () => {
    assert.equal(callerHeaders.read(context(), 'App'), undefined);
    assert.equal(callerHeaders.read(context({ headers: { app: '  ' } }), 'App'), undefined);
  });

  test('[1.1.5] never takes Origin or Referer from the query', () => {
    const ctx = context({
      query: { '--origin': 'https://ok.example', '--Referer': 'https://ok.example/page' },
    });
    assert.equal(callerHeaders.read(ctx, 'Origin'), undefined);
    assert.equal(callerHeaders.read(ctx, 'referer'), undefined);
    const sent = context({ headers: { origin: 'https://evil.example' } });
    assert.equal(callerHeaders.read(sent, 'Origin'), 'https://evil.example');
  });
});

describe('[1.2] CallerSettings', () => {
  test('[1.2.1] uses the defaults before the config is loaded', () => {
    assert.equal(new CallerSettings(CallerQueryConfig).current?.prefix, '--');
  });

  test('[1.2.2] code wins over the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'env.' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    assert.equal(settings.current?.prefix, 'env.');
    settings.configure({ prefix: 'code.' });
    assert.equal(settings.current.prefix, 'code.');
  });

  test('[1.2.3] isEnabled in code wins over the switch of the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    testMatch.same(settings.current, undefined);
    settings.configure({ isEnabled: true });
    assert.equal(settings.current?.prefix, '--');
    settings.configure({ isEnabled: false });
    assert.equal(settings.current, undefined);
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

  test('[1.3.1] writes into caller in an HTTP call', async () => {
    const name = await asl.run('http', async () => {
      await quiet.invoke(context({}), undefined);
      return caller.appName;
    });
    assert.equal(name, 'probe');
    testMatch.same(calls, ['probe']);
  });

  test('[1.3.2] does nothing without a request', async () => {
    calls.length = 0;
    await asl.run('http', () => quiet.invoke(context(), undefined));
    testMatch.same(calls, []);
  });

  test('[1.3.3] logs an error as a warning and lets the call go on', async () => {
    const lines = logger.$testCapture();
    await asl.run('http', () => failing.invoke(context({}), undefined));
    assert.equal(lines[0]?.level, 'warn');
    assert.equal(lines[0].message, 'caller middleware failed');
  });

  test('[1.3.4] writes into caller in a WebSocket call, from the upgrade request', async () => {
    const ctx = context({ headers: { app: 'web/2.0.0' } }, 'ws');
    const found = await asl.run('ws', async () => {
      await defineCallerEnricher('caller-test.Ws', (c) => {
        caller.set('appName', callerHeaders.read(c, 'App') ?? '');
      }).invoke(ctx, undefined);
      return caller.appName;
    });
    assert.equal(found, 'web/2.0.0');
  });
});

describe('[1.4] caller', () => {
  test('[1.4.1] marks the IP and the user as personal data and knows every origin kind', () => {
    assert.equal(caller.fields.find((f) => f.name === 'ip')?.rule.pii, true);
    assert.equal(caller.fields.find((f) => f.name === 'userId')?.rule.pii, true);
    testMatch.same(OriginKindItems, ['known', 'forbidden', 'dev', 'other']);
  });
});

describe('[1.5] LruCache', () => {
  test('[1.5.1] computes once and forgets the least recently used entry', () => {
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
    assert.equal(computed, 3);
    assert.equal(cache.size, 2);
    cache.get('bb', compute);
    assert.equal(computed, 4);
    cache.clear();
    assert.equal(cache.size, 0);
  });

  test('[1.5.2] counts the entries it evicts; a cache of no size keeps one', () => {
    const cache = new LruCache<string, number>(2);
    for (const key of ['a', 'b', 'c', 'd', 'a']) {
      cache.get(key, () => 1);
    }
    assert.equal(cache.size, 2);
    assert.equal(cache.evicted, 3);
    const tiny = new LruCache<string, number>(0);
    tiny.get('a', () => 1);
    tiny.get('b', () => 1);
    assert.equal(tiny.size, 1);
  });
});
