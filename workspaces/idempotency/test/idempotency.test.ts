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
  registry,
  testResets,
  HandlerContext,
  developerWarnings,
  Logger,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { Post, type HttpFile } from '@leyyo/common-http';
import { Controller, HTTP_RESPONSE, httpServer, MemoryHttpProvider } from '@leyyo/server';
import { inCall, ServerControl } from '../../../test/support.ts';
import { caller, callerWriter, defineCallerEnricher } from '@leyyo/caller';
import { LockHost, LockLostError, locks } from '@leyyo/lock';
import { answerCodecs } from '@leyyo/caller';

const answerCodec = answerCodecs.of('leyyo.caller.idempotency');
import { fakeLockClock, type FakeLockClock } from '@leyyo/lock-testing';
import { dataProtection, keyRing } from '@leyyo/protect';
import {
  CallerIdempotencyConfig,
  idempotency,
  memoryIdempotencyStore,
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
  callerWriter.identify({ tenantId: ctx.find(CALL_REQUEST)?.headers['verified-tenant'] });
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
  signal: undefined as AbortSignal | undefined,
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
    handler.signal = ctx.signal;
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

  @Post('/:shop/plain')
  @Idempotent()
  @Input(OrderInput)
  @Output(OrderDto)
  plain(input: OrderInput): OrderDto {
    handler.runs++;
    return { id: 'o-p', item: input.item, qty: input.qty, email: 'buyer@shop.example' };
  }

  @Post('/:shop/charge')
  @Idempotent({ keepServerErrors: true })
  @Input(OrderInput)
  @Output(OrderDto)
  async charge(input: OrderInput, ctx: HandlerContext): Promise<OrderDto> {
    handler.runs++;
    handler.signal = ctx.signal;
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

  test('[caller-t465] a handler that stops with the abort reason of its lost lease keeps no answer: the key is freed, or its outcome is unknown with keepServerErrors', async () => {
    await open({ CALLER_IDEMPOTENCY_LEASE_MS: '90' });
    for (const [path, status, name] of [
      ['/orders/main', 201, undefined],
      ['/orders/main/charge', 409, 'leyyo.caller.IdempotencyOutcomeUnknownError'],
    ] as const) {
      const runs = handler.runs;
      let stop: (e: unknown) => void = () => undefined;
      handler.signal = undefined;
      handler.gate = new Promise((_resolve, reject) => {
        stop = reject;
      });
      const first = post(`k-lost${path}`, undefined, {}, path);
      await vi.waitFor(() => {
        assert.equal(handler.runs, runs + 1);
      });
      const signal = handler.signal as AbortSignal | undefined;
      assert.ok(signal !== undefined);
      signal.addEventListener('abort', () => {
        stop(signal.reason);
      });
      lockClock.advance(30_001);
      assert.equal((await first).status, 409);
      handler.gate = undefined;
      const again = await post(`k-lost${path}`, undefined, {}, path);
      assert.equal(again.status, status);
      assert.equal(again.headers['Idempotent-Replayed'], undefined);
      assert.equal(status === 409 ? nameOf(again.body) : undefined, name);
    }
  });

  test('[caller-t466] with keepServerErrors a record whose write landed without an answer is taken back, since the handler never ran', async () => {
    await open();
    const insert = store.insert.bind(store);
    const write = vi.spyOn(store, 'insert').mockImplementationOnce(async (...args) => {
      await insert(...args);
      throw new InternalServerError();
    });
    const runs = handler.runs;
    const first = await post('k-landed', undefined, {}, '/orders/main/charge');
    write.mockRestore();
    assert.equal(first.status, 500);
    assert.equal(handler.runs, runs);
    assert.equal((await post('k-landed', undefined, {}, '/orders/main/charge')).status, 201);
    assert.equal(handler.runs, runs + 1);
  });

  test('[caller-t464] a call whose write fails after its lease ended leaves the record of the call that took the key', async () => {
    await open({ CALLER_IDEMPOTENCY_LEASE_MS: '90' });
    let fail = (): void => undefined;
    const write = vi.spyOn(store, 'insert').mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => {
            reject(new InternalServerError());
          };
        }),
    );
    const path = '/orders/main/charge';
    const first = post('k-taken', undefined, {}, path);
    await vi.waitFor(() => {
      assert.equal(write.mock.calls.length, 1);
    });
    lockClock.advance(30_001);
    let release = (): void => undefined;
    handler.gate = new Promise((resolve) => {
      release = resolve;
    });
    const runs = handler.runs;
    const second = post('k-taken', undefined, {}, path);
    await vi.waitFor(() => {
      assert.equal(handler.runs, runs + 1);
    });
    const remove = vi.spyOn(store, 'remove');
    fail();
    assert.equal((await first).status, 500);
    assert.equal(remove.mock.calls.length, 0);
    release();
    assert.equal((await second).status, 201);
    handler.gate = undefined;
    const third = await post('k-taken', undefined, {}, path);
    assert.equal(third.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, runs + 1);
  });

  test('[caller-t471] the lease is renewed from the moment the key is taken, so a slow store does not lose it', async () => {
    await open();
    const keepAlive = vi.spyOn(locks, 'keepAlive');
    const release = vi.spyOn(locks, 'release');
    let kept = 0;
    vi.spyOn(store, 'insert').mockImplementationOnce(() => {
      kept = keepAlive.mock.calls.length;
      return Promise.reject(new InternalServerError());
    });
    assert.equal((await post('k-slow')).status, 500);
    assert.equal(kept, 1);
    assert.equal(release.mock.calls.length, 1);
    keepAlive.mockRestore();
    release.mockRestore();
  });

  test('[caller-t472] a call that lost its lease while the store took the key does not run, and leaves no record', async () => {
    await open({ CALLER_IDEMPOTENCY_LEASE_MS: '90' });
    const insert = store.insert.bind(store);
    vi.spyOn(store, 'insert').mockImplementationOnce(async (...args) => {
      lockClock.advance(30_001);
      await testTool.settle(150);
      return insert(...args);
    });
    const path = '/orders/main/charge';
    assert.equal((await post('k-late', undefined, {}, path)).status, 409);
    assert.equal(handler.runs, 0);
    assert.equal((await post('k-late', undefined, {}, path)).status, 201);
    assert.equal(handler.runs, 1);
  });

  test('[caller-t461] a call whose lease is lost is told by ctx.signal; one that keeps it is not, also after its end', async () => {
    await open({ CALLER_IDEMPOTENCY_LEASE_MS: '90' });
    let release = (): void => undefined;
    handler.gate = new Promise((resolve) => {
      release = resolve;
    });
    const first = post('k-15');
    await vi.waitFor(() => {
      assert.equal(handler.runs, 1);
    });
    const signal = handler.signal;
    assert.equal(signal?.aborted, false);
    // The renewals go on, but the lease ended by the clock of the lock store.
    lockClock.advance(30_001);
    await vi.waitFor(() => {
      assert.equal(signal.aborted, true);
    });
    assert.ok(signal.reason instanceof LockLostError);
    release();
    // The answer of the handler still goes out: it did its work.
    assert.equal((await first).status, 201);
    handler.gate = undefined;
    await post('k-16');
    assert.equal(handler.signal?.aborted, false);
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

  test('[caller-t442] a record that could not be written once is written again; the repeat gets the first answer', async () => {
    await open();
    const update = vi.spyOn(store, 'update').mockRejectedValueOnce(new Error('store is away'));
    const first = await post('k-11', undefined, {}, '/orders/main/charge');
    assert.equal(first.status, 201);
    const again = await post('k-11', undefined, {}, '/orders/main/charge');
    assert.equal(again.headers['Idempotent-Replayed'], 'true');
    assert.deepEqual(again.body, first.body);
    assert.equal(handler.runs, 1);
    assert.equal(update.mock.calls.length, 2);
  });

  test('[caller-t443] a write that landed although it failed counts as written, without a warning', async () => {
    await open();
    const write = store.update.bind(store);
    vi.spyOn(store, 'update').mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error('the answer of the store was lost');
    });
    const warned: unknown[] = [];
    const loggers = Logger.prototype as unknown as Record<'warn', unknown>;
    const spy = vi.spyOn(loggers, 'warn', 'get').mockReturnValue((message: unknown) => {
      warned.push(message);
    });
    try {
      await post('k-12');
    } finally {
      spy.mockRestore();
    }
    assert.ok(!warned.some((m) => String(m).includes('changed while its call ran')));
    assert.equal((await post('k-12')).headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 1);
  });

  test('[caller-t444] with keepServerErrors a call that ended without an answer is not run again: 409, its outcome is unknown', async () => {
    await open();
    // The store stays away until the call is over: nothing says how it ended.
    const update = vi.spyOn(store, 'update').mockRejectedValue(new Error('store is away'));
    assert.equal((await post('k-13', undefined, {}, '/orders/main/charge')).status, 201);
    assert.ok(update.mock.calls.length > 1);
    update.mockRestore();
    const again = await post('k-13', undefined, {}, '/orders/main/charge');
    assert.equal(again.status, 409);
    assert.equal(nameOf(again.body), 'leyyo.caller.IdempotencyOutcomeUnknownError');
    assert.equal(handler.runs, 1);
    // The lease is given back, and another body is still another request.
    assert.equal((await post('k-13', undefined, {}, '/orders/main/charge')).status, 409);
    const other = await post('k-13', { item: 'rim', qty: 1 }, {}, '/orders/main/charge');
    assert.equal(other.status, 422);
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

  test('[caller-t512] without any wiring the tenant is caller.tenantId', async () => {
    await open();
    await post('k-11', undefined, { user: 'u1', 'verified-tenant': 't1' });
    await post('k-11', undefined, { user: 'u1', 'verified-tenant': 't2' });
    await post('k-11', undefined, { user: 'u1' });
    assert.equal(handler.runs, 3);
    const again = await post('k-11', undefined, { user: 'u1', 'verified-tenant': 't2' });
    assert.equal(again.headers['Idempotent-Replayed'], 'true');
    assert.equal(handler.runs, 3);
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

  test('[caller-t438] a plain object of the declared type is encrypted too, and never stored in clear without @leyyo/protect', async () => {
    await open();
    const first = await post('k-20', undefined, {}, '/orders/main/plain');
    const stored = JSON.stringify(store.peek(store.keys()[0] ?? ''));
    assert.equal(stored.includes('buyer@shop.example'), false);
    const replay = await post('k-20', undefined, {}, '/orders/main/plain');
    assert.equal(handler.runs, 1);
    assert.equal((replay.body as { email?: unknown }).email, 'buyer@shop.example');
    assert.deepEqual(replay.body, first.body);
    dataProtection.$testReset();
    assert.equal((await post('k-21', undefined, {}, '/orders/main/plain')).status, 201);
    // Its key is kept without the answer (caller-t257).
    assert.equal(store.size, 2);
    const records = JSON.stringify(store.keys().map((k) => store.peek(k)));
    assert.equal(records.includes('buyer@shop.example'), false);
  });

  test('[caller-t460] with keepServerErrors an answer that cannot be stored keeps the key: the repeat is refused, not run', async () => {
    await open({}, false);
    assert.equal((await post('k-14', undefined, {}, '/orders/main/charge')).status, 201);
    const again = await post('k-14', undefined, {}, '/orders/main/charge');
    assert.equal(again.status, 409);
    assert.equal(handler.runs, 1);
  });

  test('[caller-t257] without @leyyo/protect an answer with @Pii is sent but not stored; the repeat is refused, not run', async () => {
    await open({}, false);
    const first = await post('k-12');
    assert.equal(first.status, 201);
    // Only that the work is done: nothing personal reached the store.
    assert.equal(JSON.stringify(store.peek(store.keys()[0] ?? '')).includes('buyer@shop'), false);
    const again = await post('k-12');
    assert.equal(again.status, 409);
    assert.equal(handler.runs, 1);
  });

  test('[caller-t480] a repeat with another request of a key whose answer was not kept is a 422, as for a kept one', async () => {
    await open({}, false);
    assert.equal((await post('k-22')).status, 201);
    assert.equal((await post('k-22', { item: 'rim', quantity: 9 })).status, 422);
    assert.equal(handler.runs, 1);
  });
});

describe('the answer control of the server', () => {
  test('[caller-t451] the first call and the repeat write on it, and what the server writes on the wrapped one reaches it', async () => {
    await open();
    const answered = async (): Promise<ServerControl> => {
      const control = new ServerControl();
      await inCall(
        { method: 'POST', path: '/control', headers: { 'idempotency-key': 'k-17' } },
        async (ctx) => {
          ctx.setLocal(HTTP_RESPONSE, control);
          await registry.get(Idempotent).invoke(ctx, {}, () => {
            ctx.find(HTTP_RESPONSE)?.setStatus(202);
            return Promise.resolve('done');
          });
          const wrapped = ctx.find(HTTP_RESPONSE);
          assert.ok(wrapped instanceof ServerControl);
          wrapped.after = 'tr';
        },
      );
      return control;
    };
    const first = await answered();
    const repeat = await answered();
    testMatch.like(first, { status: 202, after: 'tr' });
    testMatch.like(repeat, { status: 202, headers: { 'Idempotent-Replayed': 'true' } });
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
    // The attached memory lock store and the key store of data protection have reasons of their own.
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

  test('[caller-t381] with the keys in a durable store the lazy memory lock store is refused at the start, not at the first call with a key', async () => {
    onTestFinished(() => {
      locks.$testReset();
    });
    const durable = memoryIdempotencyStore();
    // The reason of the keys does not cover the locks here: the keys are shared by the pods.
    const load = (values: Record<string, string>): void => {
      config.load({
        sources: [
          testTool.source({
            DEPLOY_ENV: 'production',
            CALLER_IDEMPOTENCY_MEMORY_REASON: 'a preview deploy',
            ...values,
          }),
        ],
      });
      idempotency.attach('main', durable);
    };
    load({});
    const error = await testTool.rejectionOf(
      testTool.lifecycle([LockHost, IdempotencyHost]).start(),
    );
    testMatch.error({ code: 'leyyo.lock.memory-refused' })(error);
    locks.$testReset();
    idempotency.$testReset();
    config.$testReset();
    load({ LOCK_MEMORY_REASON: 'a preview deploy' });
    const run = testTool.lifecycle([LockHost, IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.deepEqual(locks.names, ['main']);
  });

  test('[caller-t502] one reason covers the keys and the locks of the running calls, not the other locks of the application', async () => {
    onTestFinished(() => {
      locks.$testReset();
    });
    const warned = vi.spyOn(developerWarnings, 'warn');
    onTestFinished(() => {
      warned.mockRestore();
    });
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'one pod',
        }),
      ],
    });
    const run = testTool.lifecycle([LockHost, IdempotencyHost]);
    await run.start();
    assert.deepEqual(locks.names, ['caller-idempotency']);
    assert.deepEqual(
      warned.mock.calls.map((c) => [c[0], c[2]?.['reason']]),
      [
        ['leyyo.caller.idempotency.memory.exception', 'one pod'],
        ['leyyo.lock.memory.exception', 'one pod'],
      ],
    );
    // A lock of the application itself still needs a store or a reason of its own.
    testMatch.error({ code: 'leyyo.lock.memory-refused' })(
      await testTool.rejectionOf(locks.tryAcquire('invoice:42')),
    );
    await run.stop();
  });

  test('[caller-t503] without a reason one refusal is enough: it names the reason that covers both and the two shared stores', async () => {
    onTestFinished(() => {
      locks.$testReset();
    });
    config.load({ sources: [testTool.source({ DEPLOY_ENV: 'production' })] });
    const error = await testTool.rejectionOf(
      testTool.lifecycle([LockHost, IdempotencyHost]).start(),
    );
    testMatch.error({ code: 'leyyo.caller.idempotency.memory-refused' })(error);
    const text = JSON.stringify(error);
    assert.ok(!text.includes('would be held in memory'), text);
    for (const part of ['CALLER_IDEMPOTENCY_MEMORY_REASON=', 'IdempotencyRecords', 'LockRecords']) {
      assert.ok(text.includes(part), part);
    }
  });

  test('[caller-t504] an attached lock store is used also when the keys are in memory with a reason', async () => {
    onTestFinished(() => {
      locks.$testReset();
    });
    config.load({
      sources: [
        testTool.source({
          DEPLOY_ENV: 'production',
          CALLER_IDEMPOTENCY_MEMORY_REASON: 'one pod',
        }),
      ],
    });
    locks.attachMemory('main', { memory: { reason: 'one pod' } });
    const run = testTool.lifecycle([LockHost, IdempotencyHost]);
    await run.start();
    await run.stop();
    assert.deepEqual(locks.names, ['main']);
  });
});
