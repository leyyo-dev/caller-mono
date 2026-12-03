import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, onTestFinished, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  config,
  Field,
  Fqn,
  Input,
  InternalServerError,
  Output,
  HandlerContext,
  packageAssets,
  testResets,
  typeRecords,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { brokers, Listener, listeners, OnEvent } from '@leyyo/broker';
import { BrokerMemory } from '@leyyo/broker/testing';
import { OnJob, queues, Worker, workers } from '@leyyo/queue';
import { QueueMemory } from '@leyyo/queue/testing';
import { locks } from '@leyyo/lock';
import { memoryLockStore } from '@leyyo/lock-testing';
import { memoryIdempotencyStore, type MemoryIdempotencyStore } from '@leyyo/caller-testing';
import {
  idempotency,
  Idempotent,
  IdempotencyKey,
  IdempotencyKeyInvalidError,
} from '@leyyo/caller-idempotency';

class ChargeCard {
  @Field('leyyo.core.PlainText')
  orderId!: string;
  @Field('leyyo.core.Integer')
  amount!: number;
}

/** A job whose producer writes the key into its data. */
class SendReceipt {
  @Field('leyyo.caller.IdempotencyKey')
  requestId!: string;
  @Field('leyyo.core.PlainText')
  orderId!: string;
}

/** A job whose key field is a plain string with the validator of the key format on it. */
class SendInvoice {
  @Field('string')
  @IdempotencyKey()
  requestId!: string;
  @Field('leyyo.core.PlainText')
  orderId!: string;
}

/**
 * A job typed by an interface, as a `-types` package declares it; its record below is what
 * `leyyo gen` writes for `requestId: IdempotencyKey` (`@leyyo/rule-types`).
 */
interface SendNotice {
  readonly requestId: string;
  readonly orderId: string;
}

/** What the handlers did, and what they do on their next run. */
const handler = {
  runs: 0,
  fail: undefined as (() => Error) | undefined,
};

@Listener({ purpose: 'billing', retries: 0 })
class PaymentListener {
  @OnEvent('orders.order-placed')
  @Idempotent()
  @Input(ChargeCard)
  @Output('undefined')
  charge(): Promise<void> {
    handler.runs++;
    const fail = handler.fail;
    handler.fail = undefined;
    return fail === undefined ? Promise.resolve() : Promise.reject(fail());
  }

  @OnEvent('orders.receipt-due')
  @Idempotent()
  @Input(SendReceipt)
  @Output('undefined')
  receipt(): Promise<void> {
    handler.runs++;
    return Promise.resolve();
  }
}

@Worker()
class ReceiptWorker {
  @OnJob('orders.send-receipt')
  @Idempotent()
  @Input(SendReceipt)
  @Output('undefined')
  send(): Promise<void> {
    handler.runs++;
    return Promise.resolve();
  }
}

@Worker()
class InvoiceWorker {
  @OnJob('orders.send-invoice')
  @Idempotent()
  @Input(SendInvoice)
  @Output('undefined')
  send(): Promise<void> {
    handler.runs++;
    return Promise.resolve();
  }
}

@Worker()
@Fqn('callertest.NoticeWorker')
class NoticeWorker {
  @OnJob('orders.send-notice')
  @Idempotent()
  send(data: SendNotice): Promise<void> {
    assert.equal(typeof data.requestId, 'string');
    handler.runs++;
    return Promise.resolve();
  }
}

let store: MemoryIdempotencyStore;

/** Loads the config and attaches the stores; `values` are config values. */
function setUp(values: Record<string, string> = {}): void {
  config.load({ sources: [testTool.source(values)] });
  store = memoryIdempotencyStore();
  idempotency.use(store);
  locks.use(memoryLockStore());
}

/** A connected memory broker with the payment listener mounted. */
async function openBroker(): Promise<BrokerMemory> {
  const broker = BrokerMemory.create().configure({}).attach();
  await broker.connect();
  await listeners.mount({ listeners: [PaymentListener] });
  return broker;
}

/** A connected memory queue with the workers mounted (the receipt worker by default). */
async function openQueue(
  mounted: readonly (new () => object)[] = [ReceiptWorker],
): Promise<QueueMemory> {
  const queue = QueueMemory.create().configure({}).attach();
  await queue.connect();
  await workers.mount({ workers: [...mounted] });
  return queue;
}

/** Adds two jobs with one key and one with another; the handler runs twice, two keys are kept. */
async function addKeyed(queue: QueueMemory, name: string): Promise<void> {
  await queue.add(name, { data: { requestId: 'r-1', orderId: 'o-1' } });
  await queue.add(name, { data: { requestId: 'r-1', orderId: 'o-1' } });
  await queue.add(name, { data: { requestId: 'r-2', orderId: 'o-1' } });
  await testTool.settle(30);
}

/**
 * Writes the application's `types.json` with the records `leyyo gen` writes for `NoticeWorker`
 * and its interface input, for the test.
 */
function recordNotice(): void {
  const dir = mkdtempSync(join(tmpdir(), 'leyyo-idempotency-'));
  onTestFinished(() => {
    packageAssets.$testReset();
    typeRecords.$testReset();
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, 'leyyo'));
  writeFileSync(
    join(dir, 'leyyo', 'types.json'),
    JSON.stringify({
      version: 1,
      package: { name: 'app' },
      types: {
        'callertest.SendNotice': {
          fields: {
            requestId: { type: 'leyyo.caller.IdempotencyKey' },
            orderId: { type: 'leyyo.core.PlainText' },
          },
        },
      },
      handlers: {
        'callertest.NoticeWorker.send': { input: 'callertest.SendNotice', output: 'void' },
      },
    }),
  );
  packageAssets.useAppDir(dir);
  typeRecords.$testReset();
}

/** Publishes an order with the key header (none when `undefined`) and waits for its handling. */
async function place(
  broker: BrokerMemory,
  key: string | undefined,
  data: unknown = { orderId: 'o-1', amount: 5 },
): Promise<void> {
  await broker.publish('orders.order-placed', {
    data,
    headers: key === undefined ? {} : { 'Idempotency-Key': key },
  });
  await broker.drain();
}

beforeEach(() => {
  handler.runs = 0;
  handler.fail = undefined;
});

afterEach(async () => {
  await listeners.stop();
  listeners.$testReset();
  brokers.$testReset();
  await workers.stop();
  workers.$testReset();
  queues.$testReset();
  locks.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

describe('broker messages', () => {
  test('[caller-t324] a redelivered message with the key header runs its listener once and keeps its first result', async () => {
    setUp();
    const broker = await openBroker();
    await place(broker, 'k-1');
    await place(broker, 'k-1');
    assert.equal(handler.runs, 1);
    const kept = store.keys().map((k) => store.peek(k)?.['state']);
    testMatch.same(kept, ['completed']);
    // Without a key every message runs.
    await place(broker, undefined);
    await place(broker, undefined);
    assert.equal(handler.runs, 3);
  });

  test('[caller-t325] the key with other data is refused, unrun; a 5xx frees the key for the next delivery', async () => {
    setUp();
    const broker = await openBroker();
    await place(broker, 'k-2');
    await place(broker, 'k-2', { orderId: 'o-2', amount: 9 });
    assert.equal(handler.runs, 1);
    handler.fail = () => new InternalServerError();
    await place(broker, 'k-3');
    assert.equal(store.size, 1);
    await place(broker, 'k-3');
    assert.equal(handler.runs, 3);
    await place(broker, 'k-3');
    assert.equal(handler.runs, 3);
  });
});

describe('keys in the input', () => {
  test('[caller-t327] a message without the key header takes the key from a field of the key format; the header wins over it', async () => {
    setUp();
    const broker = await openBroker();
    const due = async (key: string | undefined): Promise<void> => {
      await broker.publish('orders.receipt-due', {
        data: { requestId: 'r-3', orderId: 'o-1' },
        headers: key === undefined ? {} : { 'Idempotency-Key': key },
      });
      await broker.drain();
    };
    await due('h-1');
    await due('h-2');
    assert.equal(handler.runs, 2);
    await due(undefined);
    await due(undefined);
    assert.equal(handler.runs, 3);
    assert.equal(store.size, 3);
  });
});

describe('queue jobs', () => {
  test('[caller-t326] a job with its key in a field of the key format runs once', async () => {
    setUp();
    const queue = await openQueue();
    await queue.add('orders.send-receipt', { data: { requestId: 'r-1', orderId: 'o-1' } });
    await queue.add('orders.send-receipt', { data: { requestId: 'r-1', orderId: 'o-1' } });
    await queue.add('orders.send-receipt', { data: { requestId: 'r-2', orderId: 'o-1' } });
    await testTool.settle(30);
    assert.equal(handler.runs, 2);
    assert.equal(store.size, 2);
  });

  test('[caller-t332] a key field of type string with the validator of the key format is read as the key', async () => {
    setUp();
    const queue = await openQueue([InvoiceWorker]);
    await addKeyed(queue, 'orders.send-invoice');
    assert.equal(handler.runs, 2);
    assert.equal(store.size, 2);
    // The validator still checks the characters.
    const bad = await queue.add('orders.send-invoice', {
      data: { requestId: 'r-ç', orderId: 'o-1' },
      retries: 0,
    });
    await testTool.settle(30);
    assert.equal(handler.runs, 2);
    testMatch.like(await queue.findJob('orders.send-invoice', bad), { state: 'failed' });
  });

  test('[caller-t333] a worker typed by an interface reads the key from its field of the format IdempotencyKey', async () => {
    setUp();
    recordNotice();
    const queue = await openQueue([NoticeWorker]);
    await addKeyed(queue, 'orders.send-notice');
    assert.equal(handler.runs, 2);
    assert.equal(store.size, 2);
  });

  test('[caller-t328] a key field that is not printable ASCII fails the input; one too long fails the call', async () => {
    setUp({ CALLER_IDEMPOTENCY_MAX_KEY_LENGTH: '8' });
    const queue = await openQueue();
    const bad = await queue.add('orders.send-receipt', {
      data: { requestId: 'r-ç', orderId: 'o-1' },
    });
    const long = await queue.add('orders.send-receipt', {
      data: { requestId: 'r-123456789', orderId: 'o-1' },
      retries: 0,
    });
    await testTool.settle(30);
    assert.equal(handler.runs, 0);
    testMatch.like(await queue.findJob('orders.send-receipt', bad), { state: 'failed' });
    testMatch.like(await queue.findJob('orders.send-receipt', long), { state: 'failed' });
    // The too long key is the key's own refusal, as for the header.
    const ctx = new HandlerContext({
      context: 'event',
      host: ReceiptWorker,
      member: 'send',
      raw: {},
    });
    ctx.$leyyo.setInput(Object.assign(new SendReceipt(), { requestId: 'r-123456789' }));
    await assert.rejects(
      idempotency.handle(ctx, {}, () => Promise.resolve()),
      IdempotencyKeyInvalidError,
    );
    assert.equal(store.size, 0);
  });
});
