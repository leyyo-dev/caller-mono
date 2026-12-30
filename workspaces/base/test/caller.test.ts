import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { asl, CALL_REQUEST, config, logger, propagation, type CallRequest } from '@leyyo/core';
import {
  caller,
  callerWriter,
  callerGatewaySwitch,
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
  callerGatewaySwitch.$testReset();
});

describe('callerHeaders', () => {
  test('[caller-t48] reads a header in any case, trimmed', () => {
    const ctx = context({ headers: { 'accept-language': ' tr ' } });
    assert.equal(callerHeaders.read(ctx, 'Accept-Language'), 'tr');
  });

  test('[caller-t49] falls back to the query with the prefix, a header wins', () => {
    assert.equal(
      callerHeaders.read(context({ query: { '--app': 'web/1.0.0' } }), 'App'),
      'web/1.0.0',
    );
    assert.equal(callerHeaders.read(context({ query: { '--App': ['a/1', 'b/2'] } }), 'app'), 'a/1');
    const both = context({ headers: { app: 'header/1' }, query: { '--app': 'query/1' } });
    assert.equal(callerHeaders.read(both, 'App'), 'header/1');
  });

  test('[caller-t50] the query prefix comes from CALLER_QUERY_PREFIX, CALLER_QUERY=off turns it off', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'h.' })] });
    assert.equal(callerHeaders.read(context({ query: { 'h.app': 'x/1' } }), 'App'), 'x/1');
    config.$testReset();
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    assert.equal(callerHeaders.read(context({ query: { '--app': 'x/1' } }), 'App'), undefined);
  });

  test('[caller-t51] nothing without a request, nothing for an empty value', () => {
    assert.equal(callerHeaders.read(context(), 'App'), undefined);
    assert.equal(callerHeaders.read(context({ headers: { app: '  ' } }), 'App'), undefined);
  });

  test('[caller-t52] never takes Origin or Referer from the query', () => {
    const ctx = context({
      query: { '--origin': 'https://ok.example', '--Referer': 'https://ok.example/page' },
    });
    assert.equal(callerHeaders.read(ctx, 'Origin'), undefined);
    assert.equal(callerHeaders.read(ctx, 'referer'), undefined);
    const sent = context({ headers: { origin: 'https://evil.example' } });
    assert.equal(callerHeaders.read(sent, 'Origin'), 'https://evil.example');
  });

  test('[caller-t53] never takes credentials or forwarding headers from the query', () => {
    const names = [
      'Authorization',
      'Proxy-Authorization',
      'Cookie',
      'Forwarded',
      'X-Forwarded-For',
      'X-Real-Ip',
    ];
    const query = Object.fromEntries(names.map((n) => [`--${n.toLowerCase()}`, 'from-query']));
    const ctx = context({ query: { ...query, '--AUTHORIZATION': 'Bearer upper' } });
    for (const name of names) {
      assert.equal(callerHeaders.read(ctx, name), undefined, name);
    }
    callerHeaders.query.configure({ prefix: 'h.' });
    assert.equal(
      callerHeaders.read(context({ query: { 'h.authorization': 'Bearer q' } }), 'Authorization'),
      undefined,
    );
    const sent = context({
      headers: { authorization: 'Bearer header', cookie: 'sid=1' },
      query: { '--authorization': 'Bearer query' },
    });
    assert.equal(callerHeaders.read(sent, 'authorization'), 'Bearer header');
    assert.equal(callerHeaders.read(sent, 'Cookie'), 'sid=1');
  });
});

describe('CallerSettings', () => {
  test('[caller-t54] uses the defaults before the config is loaded', () => {
    assert.equal(new CallerSettings(CallerQueryConfig).current?.prefix, '--');
  });

  test('[caller-t55] code wins over the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY_PREFIX: 'env.' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    assert.equal(settings.current?.prefix, 'env.');
    settings.configure({ prefix: 'code.' });
    assert.equal(settings.current.prefix, 'code.');
  });

  test('[caller-t56] isEnabled in code wins over the switch of the environment', () => {
    config.load({ sources: [testTool.source({ CALLER_QUERY: 'off' })] });
    const settings = new CallerSettings(CallerQueryConfig);
    testMatch.same(settings.current, undefined);
    settings.configure({ isEnabled: true });
    assert.equal(settings.current?.prefix, '--');
    settings.configure({ isEnabled: false });
    assert.equal(settings.current, undefined);
  });
});

describe('defineCallerEnricher', () => {
  const calls: string[] = [];
  const quiet = defineCallerEnricher('caller-test.Quiet', (ctx) => {
    calls.push(ctx.member);
    caller.set('appName', 'probe');
  });
  const failing = defineCallerEnricher('caller-test.Failing', () => {
    throw new Error('boom');
  });

  test('[caller-t57] writes into caller in an HTTP call', async () => {
    const name = await asl.run('http', async () => {
      await quiet.invoke(context({}), undefined);
      return caller.appName;
    });
    assert.equal(name, 'probe');
    testMatch.same(calls, ['probe']);
  });

  test('[caller-t58] does nothing without a request', async () => {
    calls.length = 0;
    await asl.run('http', () => quiet.invoke(context(), undefined));
    testMatch.same(calls, []);
  });

  test('[caller-t59] logs an error as a warning and lets the call go on', async () => {
    const lines = logger.$testCapture();
    await asl.run('http', () => failing.invoke(context({}), undefined));
    assert.equal(lines[0]?.level, 'warn');
    assert.equal(lines[0].message, 'caller middleware failed');
  });

  test('[caller-t60] writes into caller in a WebSocket call, from the upgrade request', async () => {
    const ctx = context({ headers: { app: 'web/2.0.0' } }, 'ws');
    const found = await asl.run('ws', async () => {
      await defineCallerEnricher('caller-test.Ws', (c) => {
        caller.set('appName', callerHeaders.read(c, 'App') ?? '');
      }).invoke(ctx, undefined);
      return caller.appName;
    });
    assert.equal(found, 'web/2.0.0');
  });

  test('[caller-t61] an enricher the gateway replaces does nothing while the switch is on', async () => {
    const replaced = defineCallerEnricher(
      'caller-test.Replaced',
      () => {
        caller.set('appName', 'from-headers');
      },
      { isReplacedByGateway: true },
    );
    const own = defineCallerEnricher('caller-test.Own', () => {
      caller.set('browser', 'own');
    });
    const run = (): Promise<unknown[]> =>
      asl.run('http', async () => {
        const ctx = context({});
        await replaced.invoke(ctx, undefined);
        await own.invoke(ctx, undefined);
        return [caller.appName, caller.browser];
      });
    testMatch.same(await run(), ['from-headers', 'own']);
    callerGatewaySwitch.useCheck(() => true);
    testMatch.same(await run(), [undefined, 'own']);
  });
});

describe('caller', () => {
  test('[caller-t62] marks the IP and the user as personal data and knows every origin kind', () => {
    assert.equal(caller.fields.find((f) => f.name === 'ip')?.rule.pii, true);
    assert.equal(caller.fields.find((f) => f.name === 'userId')?.rule.pii, true);
    testMatch.same(OriginKindItems, ['known', 'forbidden', 'dev', 'other']);
  });

  test('[caller-t63] propagates the bounded fields; device details, the personal data, the token fields and isTimeZoneStated stay', () => {
    const kept = caller.fields.filter((f) => f.rule.propagate !== true).map((f) => f.name);
    testMatch.same(kept, [
      'browserVersion',
      'osVersion',
      'deviceVendor',
      'deviceModel',
      'deviceId',
      'engine',
      'cpu',
      'ip',
      'isTimeZoneStated',
      'originHost',
      'userId',
      'clientId',
      'sessionId',
      'actorId',
      'tenantId',
    ]);
    const unbounded = caller.fields
      .filter((f) => f.rule.propagate === true && f.rule.type !== 'boolean')
      .filter((f) => f.rule.maxLength === undefined)
      .map((f) => f.name);
    testMatch.same(unbounded, []);
  });

  test('[caller-t510] identify writes the fields it names, clears those without a value and leaves the others', async () => {
    const seen = await asl.run('ws', () => {
      callerWriter.identify({ userId: 'u1', sessionId: 's1', actorId: 'a1', tenantId: 't1' });
      callerWriter.identify({ userId: 'u2', actorId: undefined, tenantId: '' });
      const { userId, sessionId, actorId, tenantId, clientId } = caller;
      return Promise.resolve([userId, sessionId, actorId, tenantId, clientId]);
    });
    testMatch.same(seen, ['u2', 's1', undefined, undefined, undefined]);
  });

  test('[caller-t64] the language and locale from baggage go through the language policy', () => {
    const read = (baggage: string): unknown[] =>
      asl.run('http', () => {
        propagation.fromHeaders({ baggage });
        return [caller.language, caller.locale, caller.country];
      });
    testMatch.same(
      read(
        'leyyo.caller.Caller.language=%22tr-TR%22,leyyo.caller.Caller.locale=%22tr-tr%22,leyyo.caller.Caller.country=%22TR%22',
      ),
      ['tr', 'tr', 'TR'],
    );
    testMatch.same(
      read('leyyo.caller.Caller.language=%2212%22,leyyo.caller.Caller.locale=%22xx_bad%22'),
      [undefined, undefined, undefined],
    );
  });
});

describe('LruCache', () => {
  test('[caller-t65] computes once and forgets the least recently used entry', () => {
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

  test('[caller-t66] counts the entries it evicts; a cache of no size keeps one', () => {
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

describe('callerGatewaySwitch', () => {
  test('[caller-t67] is off without a check and asks the check it was given', () => {
    const ctx = context({});
    assert.equal(callerGatewaySwitch.isOn(ctx), false);
    callerGatewaySwitch.useCheck((c) => c === ctx);
    assert.equal(callerGatewaySwitch.isOn(ctx), true);
    assert.equal(callerGatewaySwitch.isOn(context({})), false);
  });
});

describe('callerWriter', () => {
  test('[caller-t377] leaves out a value past the field maxLength instead of failing the call', () => {
    const written = asl.run('http', () => [
      callerWriter.set('appName', 'x'.repeat(33)),
      caller.appName,
      callerWriter.set('appName', 'shop'),
      caller.appName,
      callerWriter.set('deviceModel', 'y'.repeat(200)),
      caller.deviceModel,
    ]);
    testMatch.same(written, [false, undefined, true, 'shop', true, 'y'.repeat(200)]);
  });
});
