import { createHash } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { backgroundWork, config, registry, SchemaConfig, type HandlerContext } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { cache } from '@leyyo/cache';
import { CacheMemory } from '@leyyo/cache/testing';
import { recordStores } from '@leyyo/record';
import { MemoryRecordStore } from '@leyyo/record/testing';
import { cookieJar } from '@leyyo/caller-cookie';
import { CallerSession, sessions } from '@leyyo/caller-session';
import { sessionStoreSuite } from '@leyyo/caller-testing/suite';
import { SessionRecords } from '@leyyo/caller-session-records';
import {
  recordsSessionStore,
  type RecordsSessionStore,
  type RecordsSessionStoreOptions,
  type SessionRecordBody,
} from '../src/records-session-store.ts';
import { inCall, type SetCookie } from '../../../test/support.ts';

const ID = 'k3Pq9xVb2LmT8sWd4YhR6nJc1FgZ0aEu';
const OTHER = 'm5Rt7yUi1OpA3sDf6GhJ9kLz2XcV4bNq';
let count = 0;

/** A clock that moves only when told, from `start`. */
function fakeClock(start = Date.now()): { now: () => number; advance: (ms: number) => void } {
  let now = start;
  return {
    now: () => now,
    advance: (ms) => {
      now += ms;
    },
  };
}

/** A records store, opened and ensured, on a new memory record store of its own. */
async function memoryStore(
  options: RecordsSessionStoreOptions = {},
  clock?: () => number,
): Promise<RecordsSessionStore> {
  count++;
  const name = `sessions-${String(count)}`;
  const setup = MemoryRecordStore.create(name);
  const entity = (clock === undefined ? setup : setup.clock(clock)).attach();
  await entity.connect();
  const store = recordsSessionStore({ store: name, ...options });
  await store.open();
  await store.ensure();
  return store;
}

/** One call through the session middleware with `cookie`; `handler` stands for the route. */
async function call(
  cookie: string | undefined,
  handler: (ctx: HandlerContext) => unknown,
): Promise<SetCookie[]> {
  const { answer } = await inCall(cookie === undefined ? {} : { headers: { cookie } }, (ctx) =>
    registry.get(CallerSession).invoke(ctx, undefined, () => Promise.resolve(handler(ctx))),
  );
  return answer.cookies;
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

  sessionStoreSuite('records on memory', async () => {
    const clock = fakeClock();
    return {
      store: await memoryStore({ clockRefreshMs: 0 }, clock.now),
      advance: clock.advance,
    };
  });

  sessionStoreSuite('records on memory, real clock', async () => ({ store: await memoryStore() }), {
    ttlMs: 50,
  });
});

/** Past the millisecond of a write: a load in it is answered but not kept (`forget` of cache-aside). */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

describe('through a cache-aside', () => {
  beforeEach(async () => {
    recordStores.$testReset();
    cache.$testReset();
    await CacheMemory.create().configure({ prefix: 'sessions' }).attach().connect();
  });

  afterEach(() => {
    cache.$testReset();
  });

  sessionStoreSuite('records on memory, cached', async () => {
    const clock = fakeClock();
    return {
      store: await memoryStore({ clockRefreshMs: 0, cache: {} }, clock.now),
      advance: clock.advance,
    };
  });

  test('[caller-t401] a read is answered by the cache, "not found" too; every write forgets the session', async () => {
    const store = await memoryStore({ cache: { clockSkewMs: 0 } });
    const record = { data: { cart: 1 }, expiresAt: Date.now() + 60_000 };
    await store.set(ID, record);
    await settle();
    testMatch.like(await store.get(ID), { data: { cart: 1 } });
    // Written past the store: the cache still answers the session it read.
    const found = await store.records.get(store.keyOf(ID));
    assert.ok(found !== undefined);
    await store.records.update(
      store.keyOf(ID),
      { ...found.value, data: { cart: 9 } },
      found.revision,
    );
    testMatch.like(await store.get(ID), { data: { cart: 1 } });
    // A write through the store forgets it: the next read takes the database's.
    assert.equal(await store.update(ID, { ...record, data: { cart: 2 } }), true);
    await settle();
    testMatch.like(await store.get(ID), { data: { cart: 2 } });
    // A missing session is kept as "not found" until a write of the store.
    assert.equal(await store.get(OTHER), undefined);
    await store.records.insertIfAbsent(store.keyOf(OTHER), {
      data: {},
      expiresAt: record.expiresAt,
    });
    assert.equal(await store.get(OTHER), undefined);
    await store.set(OTHER, record);
    await settle();
    testMatch.like(await store.get(OTHER), { data: { cart: 1 } });
    // A destroyed session is gone at once, a sign-out on every pod sharing the cache.
    await store.destroy(ID);
    assert.equal(await store.get(ID), undefined);
  });
});

describe('the records session store', () => {
  beforeEach(() => {
    recordStores.$testReset();
  });

  afterEach(() => {
    sessions.$testReset();
    sessions.settings.$testReset();
    cookieJar.settings.$testReset();
    backgroundWork.$testReset();
  });

  test('[caller-t311] keeps the sessions in caller.sessions of the record store; its sweep is expire', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    assert.equal(store.name, `records:sessions-${String(count)}`);
    assert.equal(store.records.table, 'leyyo_caller_sessions');
    assert.equal(store.records.options.ttl, 'expiresAt');
    assert.equal(store.isProcessLocal, false);
    assert.equal(recordsSessionStore().name, 'records:main');
    const at = clock.now();
    await store.set(ID, { data: { user: 'u1' }, expiresAt: at + 1000, createdAt: at });
    await store.set(OTHER, { data: { user: 'u2' }, expiresAt: at + 60_000 });
    const raw = await store.records.collection.get(store.keyOf(ID));
    assert.deepEqual(raw?.value, { data: { user: 'u1' }, expiresAt: at + 1000, createdAt: at });
    clock.advance(2000);
    assert.equal(await store.sweep(clock.now(), 1), 1);
    assert.equal(await store.records.collection.get(store.keyOf(ID)), undefined);
    assert.deepEqual((await store.get(OTHER))?.data, { user: 'u2' });
  });

  test('[caller-t388] keys a record by the SHA-256 of the session id; the id is nowhere in the table', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    const key = store.keyOf(ID);
    assert.equal(key, `sha256:${createHash('sha256').update(ID).digest('base64url')}`);
    assert.equal(key.length, 50);
    await store.set(ID, { data: { user: 'u1' }, expiresAt: clock.now() + 60_000 });
    assert.equal(await store.records.collection.get(ID), undefined);
    const keys = (
      await store.records.find({ where: [{ path: 'expiresAt', op: 'gt', values: [0] }], limit: 10 })
    ).map((r) => r.key);
    assert.deepEqual(keys, [key]);
    assert.equal(JSON.stringify(await store.records.collection.get(key)).includes(ID), false);
    assert.deepEqual((await store.get(ID))?.data, { user: 'u1' });
    assert.equal(
      await store.update(ID, { data: { user: 'u2' }, expiresAt: clock.now() + 1 }),
      true,
    );
    assert.deepEqual((await store.get(ID))?.data, { user: 'u2' });
    // The leaked key is no session id: neither hashed again nor read raw.
    assert.equal(await store.get(key), undefined);
    assert.equal(await store.update(key, { data: {}, expiresAt: clock.now() + 1 }), false);
    await store.destroy(ID);
    assert.equal(await store.get(ID), undefined);
  });

  test('[caller-t389] a record of a raw id from before is read, moved to its hashed key at its next write and removed with the session', async () => {
    const clock = fakeClock();
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    const old = (user: string): SessionRecordBody => ({
      data: { user },
      expiresAt: clock.now() + 60_000,
    });
    await store.records.insertIfAbsent(ID, old('u1'));
    await store.records.insertIfAbsent(OTHER, old('u2'));
    assert.deepEqual((await store.get(ID))?.data, { user: 'u1' });
    // update moves it.
    assert.equal(
      await store.update(ID, { data: { user: 'u1b' }, expiresAt: clock.now() + 1000 }),
      true,
    );
    assert.equal(await store.records.get(ID), undefined);
    assert.deepEqual((await store.records.get(store.keyOf(ID)))?.value.data, { user: 'u1b' });
    // set writes the hashed key and drops the raw one; destroy removes both.
    await store.set(OTHER, { data: { user: 'u2b' }, expiresAt: clock.now() + 1000 });
    assert.equal(await store.records.get(OTHER), undefined);
    await store.records.insertIfAbsent(OTHER, old('u2'));
    await store.destroy(OTHER);
    assert.equal(await store.get(OTHER), undefined);
    assert.equal(await store.records.get(OTHER), undefined);
    // Turned off once a TTL passed: a raw record is no longer a session.
    const strict = await memoryStore({ clockRefreshMs: 0, shouldReadRawIds: false }, clock.now);
    await strict.records.insertIfAbsent(ID, old('u3'));
    assert.equal(await strict.get(ID), undefined);
    assert.equal(await strict.update(ID, { data: {}, expiresAt: clock.now() + 1 }), false);
    await strict.destroy(ID);
    assert.notEqual(await strict.records.get(ID), undefined);
  });

  test('[caller-t355] never reads, moves or drops the collection of the old document store', async () => {
    const clock = fakeClock();
    const entity = MemoryRecordStore.create('sessions-old').clock(clock.now).attach();
    await entity.connect();
    // What sessionStores.document('sessions') of @leyyo/caller-session up to 2.0.17 left behind.
    const old = entity.docs('sessions');
    old.set(ID, { value: { data: { user: 'old' }, expiresAt: clock.now() + 60_000 }, cas: '1' });
    old.set(OTHER, { value: { data: { user: 'ended' }, expiresAt: clock.now() - 1 }, cas: '2' });
    const before = structuredClone([...old.entries()]);
    const store = recordsSessionStore({ store: 'sessions-old' });
    await store.open();
    await store.ensure();
    // The ids of the old sessions are not found, and nothing written to them reaches the old table.
    assert.equal(await store.get(ID), undefined);
    assert.equal(
      await store.update(ID, { data: { user: 'new' }, expiresAt: clock.now() + 1000 }),
      false,
    );
    await store.set(ID, { data: { user: 'new' }, expiresAt: clock.now() + 1000 });
    await store.destroy(OTHER);
    clock.advance(2000);
    await store.sweep(clock.now(), 10);
    assert.deepEqual([...entity.docs('sessions').entries()], before);
  });

  test("[caller-t312] the middleware takes the session's times from the store's clock, not the pod's", async () => {
    // The database's clock is an hour ahead of the pod's.
    const clock = fakeClock(Date.now() + 3_600_000);
    const store = await memoryStore({ clockRefreshMs: 0 }, clock.now);
    sessions.attach('main', store);
    sessions.settings.configure({ ttlMs: 60_000, sweepIntervalMs: 0 });
    const first = await call(undefined, (ctx) => {
      sessions.of(ctx).set('user', 'u1');
    });
    const id = first[0]?.value ?? '';
    const raw = await store.records.collection.get(store.keyOf(id));
    assert.deepEqual(raw?.value, {
      data: { user: 'u1' },
      expiresAt: clock.now() + 60_000,
      createdAt: clock.now(),
    });
    assert.equal(first[0]?.options?.maxAge, 60);
    await call(`__Host-sid=${id}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, false);
      assert.equal(sessions.of(ctx).createdAt, clock.now());
    });
    // The store's clock passes the end; the pod's has not moved.
    clock.advance(61_000);
    await call(`__Host-sid=${id}`, (ctx) => {
      assert.equal(sessions.of(ctx).isNew, true);
    });
  });

  test('[caller-t323] on a store whose tables exist only once made, open makes the table in development and test, and stops with missing-collection where the schema is not made at start', async () => {
    const entity = MemoryRecordStore.create('sessions-strict').strictSchema(true).attach();
    await entity.connect();
    const store = recordsSessionStore({ store: 'sessions-strict' });
    try {
      // Staging and production: the table waits for leyyo run core.schema.
      config.$testSet(SchemaConfig, { onStart: false });
      assert.equal(await testTool.rejectionCodeOf(store.open()), 'leyyo.record.missing-collection');
      assert.equal((await store.records.collection.inspect())?.hasCollection, false);
      // Development and test (the default of a test run): open makes it, then checks it.
      config.$testSet(SchemaConfig, {});
      await store.open();
      const state = await store.records.collection.inspect();
      assert.equal(state?.hasCollection, true);
      assert.ok(state.indexes.includes('ix_leyyo_caller_sessions_ttl'));
      // The middleware writes into it.
      sessions.attach('main', store);
      sessions.settings.configure({ sweepIntervalMs: 0 });
      const cookies = await call(undefined, (ctx) => {
        sessions.of(ctx).set('user', 'u1');
      });
      const raw = await store.records.collection.get(store.keyOf(cookies[0]?.value ?? ''));
      assert.deepEqual(raw?.value['data'], { user: 'u1' });
    } finally {
      config.$testSet(SchemaConfig, {});
    }
  });
});

describe('SessionRecords', () => {
  afterEach(() => {
    sessions.$testReset();
  });

  test('[caller-t376] attaches a records store under its name; a second configure, an attach without it and a taken name are developer errors', () => {
    const setup = SessionRecords.create().configure({ store: 'main' });
    assert.equal(
      testTool.codeOf(() => setup.configure({ store: 'main' })),
      'leyyo.caller.session.records.configured',
    );
    assert.equal(
      testTool.codeOf(() => SessionRecords.create('none').attach()),
      'leyyo.caller.session.records.not-configured',
    );
    const store = setup.attach();
    assert.equal(store.name, 'records:main');
    assert.equal(sessions.get(), store);
    assert.equal(
      testTool.codeOf(() => SessionRecords.create().configure({ store: 'other' }).attach()),
      'leyyo.caller.session.name-taken',
    );
  });
});
