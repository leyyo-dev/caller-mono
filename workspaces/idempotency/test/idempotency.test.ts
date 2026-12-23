import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, onTestFinished, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  CALL_REQUEST,
  config,
  ConfigLoadError,
  Field,
  Input,
  InternalServerError,
  NotFoundError,
  Output,
  Pii,
  provider,
  testResets,
  HandlerContext,
  developerWarnings,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Post, type HttpFile } from '@leyyo/common-http';
import { Controller, HTTP_RESPONSE, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { caller, defineCallerEnricher } from '@leyyo/caller';
import { LockHost, locks } from '@leyyo/lock';
import { answerCodecs } from '@leyyo/caller';

const answerCodec = answerCodecs.of('leyyo.caller.idempotency');
import { fakeLockClock, type FakeLockClock } from '@leyyo/lock-testing';
import { dataProtection, keyRing } from '@leyyo/protect';
import {
  CallerIdempotencyConfig,
  idempotency,
  IdempotencyHost,
  Idempotent,
  type MemoryIdempotencyStore,
} from '@leyyo/caller-idempotency';

/** Writes `caller.userId` from the `user` header, as an authentication check would. */
const userDef = defineCallerEnricher('test.TestUser', (ctx) => {
  const user = ctx.find(CALL_REQUEST)?.headers['user'];
  if (user !== undefined) {
    caller.set('userId', user);
  }
  const session = ctx.find(CALL_REQUEST)?.headers['session'];
  if (session !== undefined) {
    caller.set('sessionId', session);
  }
});
const TestUser = userDef.factory(() => userDef.decorate());

class OrderInput {
  @Field('leyyo.core.PlainText')
  shop!: string;
  @Field('leyyo.core.PlainText')
  item!: string;
  @Field('leyyo.core.Integer')
  qty!: number;
}

/** An order input that carries its key in a field of the key format. */
class KeyedOrderInput {
  @Field('leyyo.core.PlainText')
  shop!: string;
  @Field('leyyo.caller.IdempotencyKey')
  requestId!: string;
  @Field('leyyo.core.PlainText')
  item!: string;
}

class OrderDto {
  @Field('leyyo.core.PlainText')
  id!: string;
  @Field('leyyo.core.PlainText')
  item!: string;
  @Field('leyyo.core.Integer')
  qty!: number;
  @Field('leyyo.core.PlainText')
  @Pii()
  email!: string;
}

/** What the handler does on its next run: answer, wait, or throw. */
const handler = {
  runs: 0,
  gate: undefined as Promise<void> | undefined,
  fail: undefined as (() => unknown) | undefined,
};

@Controller({ path: '/orders' })
@TestUser()
class OrderController {
  @Post('/:shop')
  @Idempotent()
  @Input(OrderInput)
  @Output(OrderDto)
  async create(input: OrderInput, ctx: HandlerContext): Promise<OrderDto> {
    handler.runs++;
    const run = handler.runs;
    await handler.gate;
    if (handler.fail !== undefined) {
      throw handler.fail();
    }
    ctx.find(HTTP_RESPONSE)?.setHeader('Location', `/orders/${String(run)}`);
    ctx.find(HTTP_RESPONSE)?.setHeader('X-Run', String(run));
    const order = new OrderDto();
    Object.assign(order, {
      id: `o-${String(run)}`,
      item: input.item,
      qty: input.qty,
      email: 'buyer@shop.example',
    });
    return order;
  }

  @Post('/:shop/keyed')
  @Idempotent()
  @Input(KeyedOrderInput)
  @Output(OrderDto)
  keyed(input: KeyedOrderInput): Promise<OrderDto> {
    handler.runs++;
    return Promise.resolve(
      Object.assign(new OrderDto(), {
        id: `o-k${String(handler.runs)}`,
        item: input.item,
        qty: 1,
        email: 'a@b.example',
      }),
    );
  }

  @Post('/:shop/charge')
  @Idempotent({ keepServerErrors: true })
  @Input(OrderInput)
  @Output(OrderDto)
  async charge(input: OrderInput): Promise<OrderDto> {
    handler.runs++;
    await handler.gate;
    if (handler.fail !== undefined) {
      throw handler.fail();
    }
    return Object.assign(new OrderDto(), {
      id: 'o-c',
      item: input.item,
      qty: input.qty,
      email: 'a@b.example',
    });
  }

  @Post('/:shop/strict')
  @Idempotent({ required: true })
  @Input(OrderInput)
  @Output(OrderDto)
  strict(input: OrderInput): Promise<OrderDto> {
    handler.runs++;
    return Promise.resolve(
      Object.assign(new OrderDto(), {
        id: 'o-s',
        item: input.item,
        qty: input.qty,
        email: 'a@b.example',
      }),
    );
  }
}

let server: MemoryHttpProvider;
let store: MemoryIdempotencyStore;
let lockClock: FakeLockClock;

/** Starts the server with the given config values; `protect` sets up `@leyyo/protect`. */
async function open(values: Record<string, string> = {}, protect = true): Promise<void> {
  config.load({
    sources: [
      testTool.source({ PROTECT_MASTER_KEYS: randomBytes(32).toString('base64'), ...values }),
    ],
  });
  if (protect) {
    dataProtection.attachMemory();
    await keyRing.refresh();
  }
  store = idempotency.attachMemory();
  lockClock = fakeLockClock(1_000_000);
  locks.attachMemory('main', { clock: lockClock });
  server = MemoryHttpProvider.create().attach();
  httpServer.mount({ controllers: [OrderController] });
}

/** Posts an order with the key (none when `undefined`) and extra headers. */
function post(
  key: string | undefined,
  body: unknown = { item: 'tyre', qty: 2 },
  headers: Record<string, string> = {},
  path = '/orders/main',
): ReturnType<MemoryHttpProvider['inject']> {
  return server.inject({
    method: 'POST',
    path,
    headers: {
      'content-type': 'application/json',
      ...(key === undefined ? {} : { 'idempotency-key': key }),
      ...headers,
    },
    body,
  });
}

/** The name of an error answer. */
const nameOf = (body: unknown): unknown => (body as { name?: unknown } | undefined)?.name;

beforeEach(() => {
  handler.runs = 0;
  handler.gate = undefined;
  handler.fail = undefined;
});

afterEach(async () => {
  await httpServer.close();
  httpServer.$testReset();
  provider.$testClear('http-server');
  locks.$testReset();
  dataProtection.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('replays', () => {
  test('[caller-t245] a repeat gets the first answer again, exactly, and the handler ran once', async () => {
    await open();
    const first = await post('k-1');
    const second = await post('k-1');
    assert.equal(first.status, 201);
    assert.equal(handler.runs, 1);
    assert.equal(second.status, first.status);
    assert.deepEqual(second.body, first.body);
    assert.equal(second.headers['Location'], '/orders/1');
    assert.equal(second.headers['Idempotent-Replayed'], 'true');
    assert.equal(second.headers['Idempotency-Key'], 'k-1');
    assert.equal(second.headers['Cache-Status'], 'leyyo-idempotency; hit');
    assert.equal(first.headers['Idempotent-Replayed'], undefined);
    // Only the kept headers come back: X-Run is not among them.
    assert.equal(second.headers['X-Run'], undefined);
  });

  test('[caller-t246] two calls with one key at the same time run the handler once; the other gets 409', async () => {
    await open();
    let open_ = (): void => undefined;
    handler.gate = new Promise((resolve) => {
      open_ = resolve;
    });
    const first = post('k-2');
    await vi.waitFor(() => {
      assert.equal(handler.runs, 1);
    });
    const second = await post('k-2');
    open_();
    assert.equal((await first).status, 201);
    assert.equal(second.status, 409);
    assert.equal(nameOf(second.body), 'leyyo.caller.IdempotencyKeyRunningError');
    assert.equal(second.headers['Retry-After'], '1');
    assert.equal(handler.runs, 1);
    const third = await post('k-2');
    assert.equal(third.status, 201);
    assert.equal(third.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });

  test('[caller-t247] the key with another body is refused with 422, after the call and while it runs', async () => {
    await open();
    await post('k-3');
    const other = await post('k-3', { item: 'tyre', qty: 3 });
    assert.equal(other.status, 422);
    assert.equal(nameOf(other.body), 'leyyo.caller.IdempotencyKeyReusedError');
    let release = (): void => undefined;
    handler.gate = new Promise((resolve) => {
      release = resolve;
    });
    const running = post('k-4');
    await vi.waitFor(() => {
      assert.equal(handler.runs, 2);
    });
    const meanwhile = await post('k-4', { item: 'chain', qty: 1 });
    release();
    await running;
    assert.equal(meanwhile.status, 422);
    assert.equal(handler.runs, 2);
  });

  test('[caller-t248] the order of the body fields does not matter; another route parameter does', async () => {
    await open();
    await post('k-5', { item: 'tyre', qty: 2 });
    const reordered = await post('k-5', { qty: 2, item: 'tyre' });
    assert.equal(reordered.headers['Idempotent-Replayed'], 'true');
    const otherShop = await post('k-5', { item: 'tyre', qty: 2 }, {}, '/orders/second');
    assert.equal(otherShop.status, 422);
    assert.equal(handler.runs, 1);
  });

  test('[caller-t347] the key is read from the header only, never from the query', async () => {
    await open();
    const query = { '--idempotency-key': 'k-q', 'idempotency-key': 'k-q' };
    const first = await server.inject({
      method: 'POST',
      path: '/orders/main',
      query,
      headers: { 'content-type': 'application/json' },
      body: { item: 'tyre', qty: 2 },
    });
    const second = await server.inject({
      method: 'POST',
      path: '/orders/main',
      query,
      headers: { 'content-type': 'application/json' },
      body: { item: 'tyre', qty: 2 },
    });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(second.headers['Idempotent-Replayed'], undefined);
    assert.equal(handler.runs, 2);
    assert.equal(store.size, 0);
  });

  test('[caller-t349] a key from a field of the input is never echoed as a header', async () => {
    await open();
    const body = { requestId: 'r-1', item: 'tyre' };
    const keyed = (): ReturnType<MemoryHttpProvider['inject']> =>
      server.inject({
        method: 'POST',
        path: '/orders/main/keyed',
        headers: { 'content-type': 'application/json' },
        body,
      });
    const first = await keyed();
    const second = await keyed();
    assert.equal(first.status, 201);
    assert.equal(handler.runs, 1);
    assert.equal(second.headers['Idempotent-Replayed'], 'true');
    assert.deepEqual(second.body, first.body);
    assert.equal(second.headers['Idempotency-Key'], undefined);
  });

  test('[caller-t249] a quoted key (an sf-string, as the draft writes it) is the same key as a bare one', async () => {
    await open();
    await post('"k-6"');
    const bare = await post('k-6');
    assert.equal(bare.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });
});

describe('failures', () => {
  test('[caller-t250] a call whose holder died is taken over once its lease ended', async () => {
    await open();
    let release = (): void => undefined;
    handler.gate = new Promise((resolve) => {
      release = resolve;
    });
    const dead = post('k-7');
    await vi.waitFor(() => {
      assert.equal(handler.runs, 1);
    });
    // The pod "dies": its renewals stop, and its lease runs out by the clock of the lock store.
    locks.stop();
    assert.equal((await post('k-7')).status, 409);
    lockClock.advance(30_001);
    handler.gate = undefined;
    const taken = await post('k-7');
    assert.equal(taken.status, 201);
    assert.equal(handler.runs, 2);
    release();
    await dead;
    // The dead call's late answer does not overwrite the one that took over.
    const replay = await post('k-7');
    assert.equal(replay.headers['Location'], '/orders/2');
  });

  test('[caller-t251] a 5xx frees the key: the repeat runs the handler again', async () => {
    await open();
    handler.fail = () => new InternalServerError();
    assert.equal((await post('k-8')).status, 500);
    handler.fail = undefined;
    const again = await post('k-8');
    assert.equal(again.status, 201);
    assert.equal(again.headers['Idempotent-Replayed'], undefined);
    assert.equal(handler.runs, 2);
  });

  test('[caller-t406] with keepServerErrors a 5xx is kept: the repeat gets it again, unrun', async () => {
    await open();
    handler.fail = () => new InternalServerError();
    const first = await post('k-10', undefined, {}, '/orders/main/charge');
    handler.fail = undefined;
    const again = await post('k-10', undefined, {}, '/orders/main/charge');
    assert.equal(first.status, 500);
    assert.equal(again.status, 500);
    assert.equal(again.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });

  test('[caller-t252] a 4xx is kept: the repeat gets the same error without running the handler', async () => {
    await open();
    handler.fail = () => new NotFoundError({ entity: 'shop' });
    const first = await post('k-9');
    handler.fail = undefined;
    const again = await post('k-9');
    assert.equal(first.status, 404);
    assert.equal(again.status, 404);
    assert.equal(nameOf(again.body), nameOf(first.body));
    assert.equal(again.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });
});

describe('keys', () => {
  test('[caller-t253] a route that requires the key refuses a call without it with 400; others run it', async () => {
    await open();
    const refused = await post(undefined, undefined, {}, '/orders/main/strict');
    assert.equal(refused.status, 400);
    assert.equal(nameOf(refused.body), 'leyyo.caller.IdempotencyKeyMissingError');
    assert.equal(handler.runs, 0);
    await post(undefined);
    await post(undefined);
    assert.equal(handler.runs, 2);
  });

  test('[caller-t254] an empty, too long or non-ASCII key is refused with 400', async () => {
    await open({ CALLER_IDEMPOTENCY_MAX_KEY_LENGTH: '8' });
    for (const key of ['', '""', '123456789', 'k-ü']) {
      const reply = await post(key);
      assert.equal(reply.status, 400, key);
      assert.equal(nameOf(reply.body), 'leyyo.caller.IdempotencyKeyInvalidError');
    }
    assert.equal(handler.runs, 0);
  });

  test('[caller-t255] keys are scoped by the caller and the tenant, never shared between them', async () => {
    await open();
    idempotency.useTenant((ctx) => ctx.find(CALL_REQUEST)?.headers['tenant']);
    await post('k-10', undefined, { user: 'u1', tenant: 't1' });
    assert.equal(
      (await post('k-10', undefined, { user: 'u1', tenant: 't1' })).headers['Idempotent-Replayed'],
      'true',
    );
    await post('k-10', undefined, { user: 'u2', tenant: 't1' });
    await post('k-10', undefined, { user: 'u1', tenant: 't2' });
    await post('k-10', undefined, { tenant: 't1' });
    assert.equal(handler.runs, 4);
  });
});

describe('scope without an identity', () => {
  test('[caller-t348] the address never scopes a key: callers without an identity share it across IPs', async () => {
    await open();
    const from = (ip: string): ReturnType<MemoryHttpProvider['inject']> =>
      server.inject({
        method: 'POST',
        path: '/orders/main',
        headers: { 'content-type': 'application/json', 'idempotency-key': 'k-ip' },
        body: { item: 'tyre', qty: 2 },
        ip,
      });
    const first = await from('198.51.100.1');
    const other = await from('203.0.113.9');
    assert.equal(first.status, 201);
    assert.equal(other.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });
});

describe('scope and request of anonymous callers and uploads (server-453)', () => {
  test('[caller-t404] a caller without a user or a client is scoped by its session', async () => {
    await open();
    await post('k-s', undefined, { session: 's1' });
    assert.equal(
      (await post('k-s', undefined, { session: 's1' })).headers['Idempotent-Replayed'],
      'true',
    );
    const other = await post('k-s', undefined, { session: 's2' });
    assert.equal(other.headers['Idempotent-Replayed'], undefined);
    // A user comes before the session: the same user in another session keeps its keys.
    await post('k-u', undefined, { user: 'u1', session: 's1' });
    assert.equal(
      (await post('k-u', undefined, { user: 'u1', session: 's2' })).headers['Idempotent-Replayed'],
      'true',
    );
    assert.equal(handler.runs, 3);
  });

  test('[caller-t405] uploaded files are part of the request: other bytes under the same key are a 422', async () => {
    await open();
    const file = (text: string, name = 'bill.txt'): HttpFile => {
      const bytes = new TextEncoder().encode(text);
      return {
        name,
        type: 'text/plain',
        size: bytes.byteLength,
        arrayBuffer: () => Promise.resolve(bytes.buffer),
        stream: () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes);
              controller.close();
            },
          }),
      };
    };
    const upload = (bill: HttpFile): ReturnType<MemoryHttpProvider['inject']> =>
      server.inject({
        method: 'POST',
        path: '/orders/main',
        headers: { 'idempotency-key': 'k-f' },
        body: { item: 'tyre', qty: 2 },
        files: { bill: [bill] },
      });
    assert.equal((await upload(file('alpha'))).status, 201);
    assert.equal((await upload(file('alpha'))).headers['Idempotent-Replayed'], 'true');
    // The same size and name, other bytes.
    assert.equal((await upload(file('gamma'))).status, 422);
    assert.equal((await upload(file('alpha', 'other.txt'))).status, 422);
    assert.equal(handler.runs, 1);
  });
});

describe('personal data', () => {
  test('[caller-t256] @Pii fields are encrypted in the store and whole in the replay', async () => {
    await open();
    const first = await post('k-11');
    const stored = JSON.stringify(store.peek(store.keys()[0] ?? ''));
    assert.equal(stored.includes('buyer@shop.example'), false);
    assert.equal(stored.includes('tyre'), true);
    const replay = await post('k-11');
    assert.equal((replay.body as { email?: unknown }).email, 'buyer@shop.example');
    assert.deepEqual(replay.body, first.body);
  });

  test('[caller-t257] without @leyyo/protect an answer with @Pii is sent but not stored; the key is freed', async () => {
    await open({}, false);
    const first = await post('k-12');
    assert.equal(first.status, 201);
    assert.equal(store.size, 0);
    assert.equal((await post('k-12')).headers['Idempotent-Replayed'], undefined);
    assert.equal(handler.runs, 2);
  });
});

describe('settings', () => {
  test('[caller-t258] CALLER_IDEMPOTENCY=off runs every call', async () => {
    await open({ CALLER_IDEMPOTENCY: 'off' });
    await post('k-13');
    await post('k-13');
    assert.equal(handler.runs, 2);
  });

  test('[caller-t259] a header name that is not a token fails the config load', () => {
    const error = testTool.errorOf(() => {
      config.load({ sources: [testTool.source({ CALLER_IDEMPOTENCY_HEADER: 'Idem Key' })] });
    });
    assert.ok(error instanceof ConfigLoadError);
    assert.equal(config.isLoaded, false);
    assert.equal(new CallerIdempotencyConfig().ttlMs, 86_400_000);
  });

  test('[caller-t382] Set-Cookie or Authorization in the kept headers fails the config load', () => {
    for (const kept of ['Location,Set-Cookie', 'authorization']) {
      const error = testTool.errorOf(() => {
        config.load({ sources: [testTool.source({ CALLER_IDEMPOTENCY_KEPT_HEADERS: kept })] });
      });
      assert.ok(error instanceof ConfigLoadError);
      assert.ok(String(error.params['fix']).includes('CALLER_IDEMPOTENCY: refused'), kept);
      assert.equal(config.isLoaded, false);
    }
    config.load({ sources: [testTool.source({ CALLER_IDEMPOTENCY_KEPT_HEADERS: 'Location' })] });
    assert.equal(config.isLoaded, true);
  });

  test('[caller-t383] a cookie or a credential the handler set is never kept with the answer', () => {
    const stored = answerCodec.ofResult(
      { id: 1 },
      {
        status: 201,
        headers: { 'Set-Cookie': 'sid=s1', Authorization: 'Bearer t', Location: '/orders/1' },
        contentType: undefined,
      },
      ['Location', 'Set-Cookie', 'Authorization'],
    );
    testMatch.same(stored.headers, { Location: '/orders/1' });
  });

  test('[caller-t371] an idempotent call without an attached store keeps its key in a memory main made then', async () => {
    await open();
    idempotency.$testReset();
    assert.equal((await post(undefined)).status, 201);
    assert.equal(idempotency.find(), undefined);
    assert.equal((await post('k-14')).status, 201);
    assert.equal(idempotency.find()?.name, 'memory');
    assert.equal((await post('k-14')).headers['Idempotent-Replayed'], 'true');
  });
});

describe('the start', () => {
  test('[caller-t372] @Idempotent without a store makes the memory main at the start in development and test', async () => {
    config.load({ sources: [testTool.source({})] });
    const run = testTool.lifecycle([IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.equal(idempotency.find()?.name, 'memory');
    assert.equal(
      testTool.codeOf(() => idempotency.get('other')),
      'leyyo.caller.idempotency.unknown',
    );
    assert.equal(
      testTool.codeOf(() => idempotency.attachMemory()),
      'leyyo.caller.idempotency.name-taken',
    );
  });

  test('[caller-t373] a memory store outside development and test fails the start unless a reason is given', async () => {
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const error = await testTool.rejectionOf(testTool.lifecycle([IdempotencyHost]).start());
    testMatch.error({ code: 'leyyo.caller.idempotency.memory-refused' })(error);
    idempotency.$testReset();
    idempotency.attachMemory('main', { memory: { reason: 'a preview deploy' } });
    const given = testTool.lifecycle([IdempotencyHost]);
    await given.start();
    await given.stop();
    idempotency.$testReset();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    const run = testTool.lifecycle([IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.equal(idempotency.find()?.name, 'memory');
  });

  test('[caller-t428] an empty reason of the option never hides the variable: the memory store runs and is logged once with the reason of the variable', async () => {
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    const warned = vi.spyOn(developerWarnings, 'warn');
    onTestFinished(() => {
      warned.mockRestore();
    });
    idempotency.attachMemory('main', { memory: { reason: ' ' } });
    const run = testTool.lifecycle([IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.deepEqual(
      warned.mock.calls
        .filter((c) => c[0] === 'leyyo.caller.idempotency.memory.exception')
        .map((c) => c[2]?.['reason']),
      ['a preview deploy'],
    );
  });

  test('[caller-t430] in a process that never starts IdempotencyHost the first call with a key checks the memory store: refused without a reason and nothing kept, logged once with one', async () => {
    const warned = vi.spyOn(developerWarnings, 'warn');
    onTestFinished(() => {
      warned.mockRestore();
    });
    const logged = (): (Record<string, unknown> | undefined)[] =>
      warned.mock.calls
        .filter((c) => c[0] === 'leyyo.caller.idempotency.memory.exception')
        .map((c) => c[2]);
    /** One call of the keyed handler with `key`, straight through `idempotency.handle`. */
    const run = (key: string): Promise<unknown> => {
      const ctx = new HandlerContext({
        context: 'event',
        host: OrderController,
        member: 'keyed',
        raw: {},
      });
      const input = Object.assign(new KeyedOrderInput(), { shop: 's', requestId: key, item: 'i' });
      ctx.$leyyo.setInput(input);
      return idempotency.handle(ctx, {}, () => new OrderController().keyed(input));
    };
    // The lock store and the key store of data protection have reasons of their own.
    await open({
      DEPLOY_ENV: 'production',
      LOCK_MEMORY_REASON: 'one pod',
      PROTECT_MEMORY_REASON: 'one pod',
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      testMatch.error({ code: 'leyyo.caller.idempotency.memory-refused' })(
        await testTool.rejectionOf(run('k-430')),
      );
    }
    assert.equal(handler.runs, 0, 'the handler never ran');
    assert.equal(store.size, 0, 'a refused store keeps nothing');
    assert.deepEqual(logged(), []);

    idempotency.$testReset();
    const stated = idempotency.attachMemory('main', { memory: { reason: 'one pod' } });
    await run('k-430');
    await run('k-430');
    await run('k-431');
    assert.equal(handler.runs, 2, 'the repeat was replayed');
    assert.equal(stated.size, 2);
    assert.deepEqual(
      logged().map((i) => i?.['reason']),
      ['one pod'],
    );
    assert.match(String(logged()[0]?.['hint']), /taken as given and cannot be checked/);
  });

  test('[caller-t381] the lazy memory lock store is refused at the start, not at the first call with a key, together with the key store', async () => {
    onTestFinished(() => {
      locks.$testReset();
    });
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    const error = await testTool.rejectionOf(
      testTool.lifecycle([LockHost, IdempotencyHost]).start(),
    );
    testMatch.error({ code: 'leyyo.lock.memory-refused' })(error);
    locks.$testReset();
    idempotency.$testReset();
    config.$testReset();
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'a preview deploy',
          LOCK_MEMORY_REASON: 'a preview deploy',
        }),
      ],
    });
    const run = testTool.lifecycle([LockHost, IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.equal(locks.find()?.name, 'main');
    // Neither reason: one start says both refusals.
    locks.$testReset();
    idempotency.$testReset();
    config.$testReset();
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const both = JSON.stringify(
      await testTool.rejectionOf(testTool.lifecycle([LockHost, IdempotencyHost]).start()),
    );
    assert.ok(both.includes('The idempotency store main would keep its keys in memory'), both);
    assert.ok(both.includes('The locks of main would be held in memory'), both);
  });
});
