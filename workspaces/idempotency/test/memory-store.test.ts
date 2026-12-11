import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { memoryIdempotencyStore } from '@leyyo/caller-idempotency';
import { idempotencyStoreSuite } from '@leyyo/caller-testing/suite';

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

idempotencyStoreSuite('memory', () => {
  const clock = fakeClock();
  return Promise.resolve({ store: memoryIdempotencyStore({ clock }), advance: clock.advance });
});

idempotencyStoreSuite(
  'memory, real clock',
  () => Promise.resolve({ store: memoryIdempotencyStore() }),
  {
    ttlMs: 50,
  },
);

describe('the memory store', () => {
  test('[caller-t244] a full store drops the record written longest ago', async () => {
    const store = memoryIdempotencyStore({ maxRecords: 2 });
    await store.insert('a', { n: 1 }, 60_000);
    await store.insert('b', { n: 2 }, 60_000);
    await store.insert('c', { n: 3 }, 60_000);
    assert.equal(store.size, 2);
    assert.equal(await store.get('a'), undefined);
    assert.deepEqual(store.peek('c'), { n: 3 });
  });
});
