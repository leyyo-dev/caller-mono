import { beforeAll, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, SchemaConfig } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { recordStores } from '@leyyo/record';
import { MemoryRecordStore } from '@leyyo/record/testing';
import { idempotencyStoreSuite } from '@leyyo/caller-testing/suite';
import { idempotency } from '@leyyo/caller-idempotency';
import { IdempotencyRecords } from '@leyyo/caller-idempotency-records';
import { entityLoops } from '@leyyo/entity';
import {
  recordsIdempotencyStore,
  type RecordsIdempotencyStore,
  type RecordsIdempotencyStoreOptions,
} from '../src/records-idempotency-store.ts';

const KEY = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
let count = 0;

/** A clock that moves only when told. */
function fakeClock(): { now: () => number; advance: (ms: number) => void } {
  let now = Date.now();
  return {
    now: () => now,
    advance: (ms) => {
      now += ms;
    },
  };
}

/** A records store, opened and ensured, on a new memory record store of its own. */
async function memoryStore(
  options: RecordsIdempotencyStoreOptions = {},
  clock?: () => number,
): Promise<RecordsIdempotencyStore> {
  count++;
  const name = `idempotency-${String(count)}`;
  const setup = MemoryRecordStore.create(name);
  const entity = (clock === undefined ? setup : setup.clock(clock)).attach();
  await entity.connect();
  const store = recordsIdempotencyStore({ store: name, ...options });
  await store.open();
  await store.ensure();
  return store;
}

beforeAll(() => {
  // The table prefix is read from the config; outside a lifecycle the tests load it.
  if (!config.isLoaded) {
    config.load({ sources: [testTool.source({})] });
  }
});

describe('on the memory record store', () => {
  beforeEach(() => {
    recordStores.$testReset();
  });

  idempotencyStoreSuite('records on memory', async () => {
    const clock = fakeClock();
    return {
      store: await memoryStore({ clockRefreshMs: 0 }, clock.now),
      advance: clock.advance,
    };
  });

  idempotencyStoreSuite(
    'records on memory, real clock',
    async () => ({ store: await memoryStore() }),
    { ttlMs: 50 },
  );

  test('[caller-t475] a write of a key runs outside the transaction of the caller', async () => {
    const store = await memoryStore();
    const outside = vi.spyOn(
      recordStores.get(store.name.slice('records:'.length)),
      'outsideTransaction',
    );
    assert.ok((await store.insert(KEY, { state: 'running' }, 60_000)) !== undefined);
    assert.ok(outside.mock.calls.length > 0);
  });
});

describe('the records idempotency store', () => {
  beforeEach(() => {
    recordStores.$testReset();
  });

  test('[caller-t296] keeps the records in caller.idempotency of the record store, named by it', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    assert.equal(store.name, `records:idempotency-${String(count)}`);
    assert.equal(store.records.table, 'leyyo_caller_idempotency');
    assert.equal(store.records.options.ttl, 'expiresAt');
    assert.equal(recordsIdempotencyStore().name, 'records:main');
    const revision = await store.insert(KEY, { state: 'running' }, 60_000);
    const raw = await store.records.collection.get(KEY);
    assert.equal(raw?.cas, revision);
    assert.deepEqual(raw?.value, { value: { state: 'running' }, expiresAt: clock.now() + 60_000 });
  });

  test("[caller-t350] a record's end comes from the store's clock, never from the pod's", async () => {
    // The database's clock is an hour ahead of the pod's.
    const clock = fakeClock();
    clock.advance(3_600_000);
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    await store.insert(KEY, { n: 1 }, 60_000);
    const raw = await store.records.collection.get(KEY);
    assert.deepEqual(raw?.value, { value: { n: 1 }, expiresAt: clock.now() + 60_000 });
    assert.deepEqual((await store.get(KEY))?.value, { n: 1 });
    // The store's clock passes the end; the pod's has not moved.
    clock.advance(61_000);
    assert.equal(await store.get(KEY), undefined);
  });

  test('[caller-t297] expire removes the ended records and leaves the live ones', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    await store.insert(KEY, { n: 1 }, 1000);
    await store.insert(OTHER, { n: 2 }, 60_000);
    clock.advance(2000);
    assert.equal(await store.expire(), 1);
    assert.equal(await store.records.collection.get(KEY), undefined);
    assert.deepEqual((await store.get(OTHER))?.value, { n: 2 });
  });

  test('[caller-t298] started, it removes the ended records itself; a tick removes them only when not started', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0, expireEveryMs: 20 }, clock.now);
    await store.insert(KEY, { n: 1 }, 1000);
    clock.advance(2000);
    assert.equal(await store.tick(new Date(Date.now() - 1)), undefined);
    assert.notEqual(await store.records.collection.get(KEY), undefined);
    assert.equal(await store.tick(undefined), 1);
    await store.insert(KEY, { n: 2 }, 1000);
    clock.advance(2000);
    await store.start();
    await store.start();
    assert.equal(await store.tick(undefined), undefined);
    await testTool.settle(80);
    assert.equal(await store.records.collection.get(KEY), undefined);
    await store.stop();
    await store.insert(KEY, { n: 3 }, 1000);
    clock.advance(2000);
    await testTool.settle(80);
    assert.notEqual(await store.records.collection.get(KEY), undefined);
  });

  test('[caller-t299] an expireEveryMs below 1 is a developer error', () => {
    for (const expireEveryMs of [0, -5, 1.5, Number.NaN]) {
      assert.equal(
        testTool.codeOf(() => recordsIdempotencyStore({ expireEveryMs })),
        'leyyo.caller.idempotency.invalid-number',
      );
    }
  });

  test('[caller-t300] opening it without the record store is a developer error', async () => {
    const store = recordsIdempotencyStore({ store: 'missing' });
    assert.equal(await testTool.rejectionCodeOf(store.open()), 'leyyo.record.store.not-found');
    assert.equal(await testTool.rejectionCodeOf(store.start()), 'leyyo.record.store.not-found');
  });

  test('[caller-t322] on a store whose tables exist only once made, the start makes the table in development and test, and stops with missing-collection where the schema is not made at start', async () => {
    const entity = MemoryRecordStore.create('idempotency-strict').strictSchema(true).attach();
    await entity.connect();
    const store = recordsIdempotencyStore({ store: 'idempotency-strict', expireEveryMs: 20 });
    try {
      // Staging and production: the table waits for leyyo run core.schema.
      config.$testSet(SchemaConfig, { onStart: false });
      const missing = 'leyyo.record.missing-collection';
      assert.equal(await testTool.rejectionCodeOf(store.open()), missing);
      assert.equal(await testTool.rejectionCodeOf(store.start()), missing);
      // Nothing was made.
      assert.equal((await store.records.collection.inspect())?.hasCollection, false);
      // Development and test (the default of a test run): the start makes it, then checks it.
      config.$testSet(SchemaConfig, {});
      await store.start();
      // The loop runs: a tick leaves the removal to it.
      assert.equal(await store.tick(undefined), undefined);
      const state = await store.records.collection.inspect();
      assert.equal(state?.hasCollection, true);
      assert.ok(state.indexes.includes('ix_leyyo_caller_idempotency_ttl'));
      assert.notEqual(await store.insert(KEY, { state: 'running' }, 60_000), undefined);
      await store.open();
    } finally {
      await store.stop();
      config.$testSet(SchemaConfig, {});
    }
  });
});

describe('IdempotencyRecords', () => {
  beforeEach(() => {
    idempotency.$testReset();
    entityLoops.$testReset();
  });

  test('[caller-t369] attaches a records store under its name and adds it to entityLoops', () => {
    const store = IdempotencyRecords.create().configure({ store: 'main' }).attach();
    assert.equal(store.name, 'records:main');
    assert.equal(idempotency.get(), store);
    assert.ok(entityLoops.loops.includes(store));
    const audit = IdempotencyRecords.create('audit').configure({ store: 'audit' }).attach();
    assert.equal(idempotency.get('audit'), audit);
    assert.deepEqual(idempotency.names, ['main', 'audit']);
  });

  test('[caller-t370] a second configure, an attach without configure and a taken name are developer errors', () => {
    const setup = IdempotencyRecords.create().configure({ store: 'main' });
    assert.equal(
      testTool.codeOf(() => setup.configure({ store: 'main' })),
      'leyyo.caller.idempotency.records.configured',
    );
    assert.equal(
      testTool.codeOf(() => IdempotencyRecords.create('none').attach()),
      'leyyo.caller.idempotency.records.not-configured',
    );
    setup.attach();
    assert.equal(
      testTool.codeOf(() => IdempotencyRecords.create().configure({ store: 'other' }).attach()),
      'leyyo.caller.idempotency.name-taken',
    );
  });
});
