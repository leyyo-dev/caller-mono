import { beforeAll, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { entityStores } from '@leyyo/entity';
import { MemoryEntityStore } from '@leyyo/entity/testing';
import { idempotencyStoreSuite } from '@leyyo/caller-testing/suite';
import {
  recordsIdempotencyStore,
  type RecordsIdempotencyStore,
  type RecordsIdempotencyStoreOptions,
} from '@leyyo/caller-idempotency-records';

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

/** A records store, opened and ensured, on a new memory entity store of its own. */
async function memoryStore(
  options: RecordsIdempotencyStoreOptions = {},
  clock?: () => number,
): Promise<RecordsIdempotencyStore> {
  count++;
  const name = `idempotency-${String(count)}`;
  const setup = MemoryEntityStore.create(name);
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

describe('on the memory entity store', () => {
  beforeEach(() => {
    entityStores.$testReset();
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
});

describe('the records idempotency store', () => {
  beforeEach(() => {
    entityStores.$testReset();
  });

  test('[caller-t296] keeps the records in caller.idempotency of the entity store, named by it', async () => {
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

  test('[caller-t300] opening it without the entity store is a developer error', async () => {
    const store = recordsIdempotencyStore({ store: 'missing' });
    assert.equal(await testTool.rejectionCodeOf(store.open()), 'leyyo.entity.store.not-found');
    assert.equal(await testTool.rejectionCodeOf(store.start()), 'leyyo.entity.store.not-found');
  });
});
