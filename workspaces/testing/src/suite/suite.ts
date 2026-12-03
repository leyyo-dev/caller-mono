import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { IdempotencyStore } from '@leyyo/caller-idempotency';

/** What a test of the suite runs on: an empty, opened store and how its clock moves on. */
export interface IdempotencySuiteSubject {
  readonly store: IdempotencyStore;
  /**
   * Moves the clock of the store `ms` milliseconds on: a fake clock's `advance`, or a real wait
   * (the default) for a store that measures with the clock of its server.
   */
  readonly advance?: (ms: number) => Promise<void> | void;
}

/** How the suite runs. */
export interface IdempotencySuiteOptions {
  /** The life of the records of the expiry test, in milliseconds; 600 by default. */
  readonly ttlMs?: number;
}

/** A key as idempotency writes them: a SHA-256 in hex. */
const KEY = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
/** Long enough never to end in a test. */
const DAY = 86_400_000;

/**
 * The shared tests of an idempotency store (the contract of `IdempotencyStore`): a driver runs
 * them on its own store, `idempotencyStoreSuite('memory', async () => ({ store }))`. Each test
 * opens a new, empty store.
 */
export function idempotencyStoreSuite(
  name: string,
  open: () => Promise<IdempotencySuiteSubject>,
  options: IdempotencySuiteOptions = {},
): void {
  const ttlMs = options.ttlMs ?? 600;
  const subject = async (): Promise<{
    store: IdempotencyStore;
    advance: (ms: number) => Promise<void>;
  }> => {
    const given = await open();
    const advance = given.advance;
    return {
      store: given.store,
      advance: async (ms) => {
        if (advance !== undefined) {
          await advance(ms);
          return;
        }
        // A timer may wake a millisecond before Date.now() has moved on by `ms`: wait until it has.
        const end = Date.now() + ms;
        while (Date.now() < end) {
          await sleep(end - Date.now());
        }
      },
    };
  };

  describe(`idempotency store: ${name}`, () => {
    test('[caller-t235] an inserted record is read back with its value and revision', async () => {
      const { store } = await subject();
      const revision = await store.insert(KEY, { state: 'running', n: 1 }, DAY);
      assert.equal(typeof revision, 'string');
      const found = await store.get(KEY);
      assert.deepEqual(found, { value: { state: 'running', n: 1 }, revision });
      assert.equal(await store.get(OTHER), undefined);
    });

    test('[caller-t236] an insert over a live record writes nothing', async () => {
      const { store } = await subject();
      const revision = await store.insert(KEY, { n: 1 }, DAY);
      assert.equal(await store.insert(KEY, { n: 2 }, DAY), undefined);
      assert.deepEqual(await store.get(KEY), { value: { n: 1 }, revision });
    });

    test('[caller-t237] an update takes only the current revision and gives a new one', async () => {
      const { store } = await subject();
      const first = await store.insert(KEY, { n: 1 }, DAY);
      assert.ok(first !== undefined);
      const second = await store.update(KEY, first, { n: 2 }, DAY);
      assert.ok(second !== undefined && second !== first);
      assert.equal(await store.update(KEY, first, { n: 3 }, DAY), undefined);
      assert.deepEqual(await store.get(KEY), { value: { n: 2 }, revision: second });
      assert.equal(await store.update(OTHER, first, { n: 1 }, DAY), undefined);
    });

    test('[caller-t238] a remove takes only the current revision', async () => {
      const { store } = await subject();
      const first = await store.insert(KEY, { n: 1 }, DAY);
      assert.ok(first !== undefined);
      const second = await store.update(KEY, first, { n: 2 }, DAY);
      assert.ok(second !== undefined);
      assert.equal(await store.remove(KEY, first), false);
      assert.notEqual(await store.get(KEY), undefined);
      assert.equal(await store.remove(KEY, second), true);
      assert.equal(await store.get(KEY), undefined);
      assert.equal(await store.remove(KEY, second), false);
    });

    test('[caller-t239] a record ends after its time to live and is then absent', async () => {
      const { store, advance } = await subject();
      const revision = await store.insert(KEY, { n: 1 }, ttlMs);
      assert.ok(revision !== undefined);
      await advance(ttlMs + 50);
      assert.equal(await store.get(KEY), undefined);
      assert.equal(await store.update(KEY, revision, { n: 2 }, DAY), undefined);
      assert.equal(await store.remove(KEY, revision), false);
      assert.notEqual(await store.insert(KEY, { n: 3 }, DAY), undefined);
      assert.deepEqual((await store.get(KEY))?.value, { n: 3 });
    });

    test('[caller-t240] an update moves the end of the record on', async () => {
      const { store, advance } = await subject();
      const revision = await store.insert(KEY, { n: 1 }, ttlMs);
      assert.ok(revision !== undefined);
      assert.notEqual(await store.update(KEY, revision, { n: 2 }, DAY), undefined);
      await advance(ttlMs + 50);
      assert.deepEqual((await store.get(KEY))?.value, { n: 2 });
    });

    test('[caller-t241] of many inserts of one key at the same moment, exactly one writes', async () => {
      const { store } = await subject();
      const revisions = await Promise.all(
        Array.from({ length: 12 }, (_, i) => store.insert(KEY, { n: i }, DAY)),
      );
      const written = revisions.filter((r) => r !== undefined);
      assert.equal(written.length, 1, `one write, not ${String(written.length)}`);
      assert.equal((await store.get(KEY))?.revision, written[0]);
    });

    test('[caller-t242] the clock of the store answers milliseconds since the epoch', async () => {
      const { store, advance } = await subject();
      const before = await store.now();
      assert.ok(Number.isFinite(before) && before > 0);
      await advance(20);
      assert.ok((await store.now()) >= before + 20);
    });

    test('[caller-t243] nested JSON values come back as they were written', async () => {
      const { store } = await subject();
      const value = {
        state: 'completed',
        answer: {
          kind: 'result',
          headers: { Location: '/o/1' },
          body: { a: [1, 'x', null, { b: true }] },
        },
      };
      await store.insert(KEY, value, DAY);
      assert.deepEqual((await store.get(KEY))?.value, value);
    });
  });
}
