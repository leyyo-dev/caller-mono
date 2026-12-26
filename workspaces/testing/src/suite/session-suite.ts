import { setTimeout as sleep } from 'node:timers/promises';
import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import type { SessionRecord, SessionStore } from '@leyyo/caller-session';

/** What a test of the session suite runs on: an empty store and how its clock moves on. */
export interface SessionSuiteSubject {
  readonly store: SessionStore;
  /**
   * Moves the clock of the store `ms` milliseconds on: a fake clock's `advance`, or a real wait
   * (the default) for a store that measures with the clock of its server or the pod.
   */
  readonly advance?: (ms: number) => Promise<void> | void;
}

/** How the session suite runs. */
export interface SessionSuiteOptions {
  /** The life of the sessions of the tests that let them end, in milliseconds; 600 by default. */
  readonly ttlMs?: number;
}

/** A session id as the middleware makes them: 24 random bytes in base64url. */
const ID = 'k3Pq9xVb2LmT8sWd4YhR6nJc1FgZ0aEu';
const OTHER = 'm5Rt7yUi1OpA3sDf6GhJ9kLz2XcV4bNq';
/** Long enough never to end in a test. */
const DAY = 86_400_000;

/**
 * The shared tests of a session store (the contract of `SessionStore` of
 * `@leyyo/caller-session`): a store runs them on itself,
 * `sessionStoreSuite('memory', async () => ({ store: sessionStores.memory() }))`. Each test opens
 * a new, empty store. Times are taken from the store's clock when it has one (`now()`).
 */
export function sessionStoreSuite(
  name: string,
  open: () => Promise<SessionSuiteSubject>,
  options: SessionSuiteOptions = {},
): void {
  const ttlMs = options.ttlMs ?? 600;
  const subject = async (): Promise<{
    store: SessionStore;
    now: () => Promise<number>;
    advance: (ms: number) => Promise<void>;
  }> => {
    const given = await open();
    const store = given.store;
    const advance = given.advance;
    return {
      store,
      now: () => (store.now === undefined ? Promise.resolve(Date.now()) : store.now()),
      advance: async (ms) => {
        await (advance === undefined ? sleep(ms) : advance(ms));
      },
    };
  };
  const recordOf = (
    data: Record<string, unknown>,
    expiresAt: number,
    createdAt?: number,
  ): SessionRecord => ({ data, expiresAt, ...(createdAt === undefined ? {} : { createdAt }) });

  describe(`session store: ${name}`, () => {
    test('[caller-t302] a session is read back as it was written; one without createdAt stays without', async () => {
      const { store, now } = await subject();
      const at = await now();
      await store.set(ID, recordOf({ user: 'u1', n: 1 }, at + DAY, at));
      await store.set(OTHER, recordOf({ user: 'u2' }, at + DAY));
      assert.deepEqual(await store.get(ID), recordOf({ user: 'u1', n: 1 }, at + DAY, at));
      assert.deepEqual(await store.get(OTHER), recordOf({ user: 'u2' }, at + DAY));
      assert.equal(await store.get('never-written'), undefined);
    });

    test('[caller-t303] set replaces what was there', async () => {
      const { store, now } = await subject();
      const at = await now();
      await store.set(ID, recordOf({ user: 'u1', cart: ['bike'] }, at + DAY, at));
      await store.set(ID, recordOf({ user: 'u1' }, at + 2 * DAY, at));
      assert.deepEqual(await store.get(ID), recordOf({ user: 'u1' }, at + 2 * DAY, at));
    });

    test('[caller-t304] update writes only while the store has the session, and never makes one', async () => {
      const { store, now } = await subject();
      const at = await now();
      assert.equal(await store.update(ID, recordOf({ n: 1 }, at + DAY, at)), false);
      assert.equal(await store.get(ID), undefined);
      await store.set(ID, recordOf({ n: 1 }, at + DAY, at));
      assert.equal(await store.update(ID, recordOf({ n: 2 }, at + 2 * DAY, at)), true);
      assert.deepEqual(await store.get(ID), recordOf({ n: 2 }, at + 2 * DAY, at));
    });

    test('[caller-t459] touch moves the end of a session the store has, leaves its values and never makes one', async () => {
      const { store, now } = await subject();
      const touch = store.touch?.bind(store);
      if (touch === undefined) {
        // The middleware reads and writes the session again for a store without it.
        assert.equal(typeof store.touch, 'undefined');
        return;
      }
      const at = await now();
      assert.equal(await touch(ID, { expiresAt: at + DAY, createdAt: at }), false);
      assert.equal(await store.get(ID), undefined);
      await store.set(ID, recordOf({ n: 1 }, at + DAY, at));
      assert.equal(await touch(ID, { expiresAt: at + 2 * DAY, createdAt: at + 5 }), true);
      // The creation stays the one of the record; a record without one gets it.
      assert.deepEqual(await store.get(ID), recordOf({ n: 1 }, at + 2 * DAY, at));
      await store.set(OTHER, recordOf({ n: 2 }, at + DAY));
      assert.equal(await touch(OTHER, { expiresAt: at + DAY, createdAt: at }), true);
      assert.deepEqual(await store.get(OTHER), recordOf({ n: 2 }, at + DAY, at));
    });

    test('[caller-t484] destroyOf ends every session of a user and no other; none of them comes back', async () => {
      const { store, now } = await subject();
      const at = await now();
      const mine = Array.from({ length: 105 }, (_, i) => `${ID}-${String(i)}`);
      for (const id of mine) {
        await store.set(id, { ...recordOf({ n: 1 }, at + DAY, at), userId: 'u1' });
      }
      await store.set(OTHER, { ...recordOf({ n: 2 }, at + DAY, at), userId: 'u2' });
      await store.set('anonymous', recordOf({ n: 3 }, at + DAY, at));
      assert.equal((await store.get(OTHER))?.userId, 'u2');
      assert.equal(await store.destroyOf('u1'), mine.length);
      for (const id of mine) {
        assert.equal(await store.get(id), undefined);
      }
      assert.equal(await store.update(mine[0] ?? ID, recordOf({ n: 1 }, at + DAY, at)), false);
      assert.equal(await store.destroyOf('u1'), 0);
      assert.deepEqual((await store.get(OTHER))?.data, { n: 2 });
      assert.deepEqual((await store.get('anonymous'))?.data, { n: 3 });
    });

    test('[caller-t305] a destroyed session is never made again by update; destroying none is fine', async () => {
      const { store, now } = await subject();
      const at = await now();
      await store.set(ID, recordOf({ user: 'u1' }, at + DAY, at));
      await store.destroy(ID);
      assert.equal(await store.get(ID), undefined);
      assert.equal(await store.update(ID, recordOf({ user: 'u1' }, at + DAY, at)), false);
      assert.equal(await store.get(ID), undefined);
      await store.destroy(ID);
      await store.destroy(OTHER);
    });

    test('[caller-t306] a session that ended reads as absent or as ended', async () => {
      const { store, now, advance } = await subject();
      const at = await now();
      await store.set(ID, recordOf({ n: 1 }, at + ttlMs, at));
      await advance(ttlMs * 2);
      const found = await store.get(ID);
      assert.ok(found === undefined || found.expiresAt <= (await now()));
    });

    test('[caller-t307] sweep deletes the ended sessions and leaves the live ones', async () => {
      const { store, now, advance } = await subject();
      const sweep = store.sweep?.bind(store);
      if (sweep === undefined) {
        // A store without a sweep expires its records itself (a TTL of the database).
        assert.equal(typeof store.sweep, 'undefined');
        return;
      }
      const at = await now();
      await store.set(ID, recordOf({ n: 1 }, at + ttlMs, at));
      await store.set(OTHER, recordOf({ n: 2 }, at + DAY, at));
      await advance(ttlMs * 2);
      const deleted = await sweep(await now(), 1000);
      // `-1` when the store does not say how many went.
      assert.ok(deleted === 1 || deleted === -1, `deleted ${String(deleted)}`);
      assert.equal(await store.get(ID), undefined);
      assert.deepEqual((await store.get(OTHER))?.data, { n: 2 });
    });

    test('[caller-t308] nested JSON values come back as they were written', async () => {
      const { store, now } = await subject();
      const at = await now();
      const data = {
        user: { id: 'u1', roles: ['admin', 'rider'], profile: { locale: 'tr-TR', score: 4.5 } },
        cart: [{ sku: 'bike-7', count: 2, gift: null }],
        isVerified: true,
        text: 'çğıöşü — 日本',
      };
      await store.set(ID, recordOf(data, at + DAY, at));
      assert.deepEqual((await store.get(ID))?.data, data);
    });

    test('[caller-t309] of many writes of one session at the same moment, one wins and none fails', async () => {
      const { store, now } = await subject();
      const at = await now();
      await Promise.all(
        Array.from({ length: 6 }, (_, i) => store.set(ID, recordOf({ n: i }, at + DAY, at))),
      );
      const written = (await store.get(ID))?.data['n'];
      assert.ok(typeof written === 'number' && written >= 0 && written < 6);
      const updated = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          store.update(ID, recordOf({ n: 10 + i }, at + DAY, at)),
        ),
      );
      assert.ok(updated.every((u) => u));
      const last = (await store.get(ID))?.data['n'];
      assert.ok(typeof last === 'number' && last >= 10 && last < 16);
    });

    test('[caller-t310] the clock of the store answers milliseconds since the epoch', async () => {
      const { store } = await subject();
      if (store.now === undefined) {
        // The middleware takes the pod's clock for a store without one.
        assert.equal(typeof store.now, 'undefined');
        return;
      }
      const at = await store.now();
      assert.ok(Number.isSafeInteger(at));
      assert.ok(Math.abs(at - Date.now()) < DAY, `the store's clock is ${String(at)}`);
    });
  });
}
