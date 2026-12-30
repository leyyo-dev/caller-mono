import { createHash, randomUUID } from 'node:crypto';
import {
  CALL_REQUEST,
  config,
  deployment,
  DeveloperError,
  MultipleError,
  developerWarnings,
  errorHeaders,
  fieldsOf,
  fieldsOfNode,
  getFqn,
  Input,
  isDto,
  logger,
  registry,
  testResets,
  toNode,
  typeRecords,
  type AnyClass,
  type FieldSpec,
  type HandlerContext,
  type IoOptions,
} from '@leyyo/core';
import {
  HTTP_REQUEST,
  HTTP_RESPONSE,
  type HttpFile,
  type HttpResponseControl,
} from '@leyyo/common-http';
import {
  answerCodecs,
  answerControls,
  caller,
  CallerSettings,
  type CapturedAnswer,
  type StoredAnswer,
} from '@leyyo/caller';
import { LockLostError, locks, type Lease, type LockSpace } from '@leyyo/lock';
import { CallerIdempotencyConfig } from './config/idempotency.config.ts';
import { IDEMPOTENCY_KEY_TYPE, PRINTABLE } from './idempotency-key.ts';
import { IdempotencyKeyInvalidError } from './errors/idempotency-key-invalid.error.ts';
import { IdempotencyKeyMissingError } from './errors/idempotency-key-missing.error.ts';
import { IdempotencyKeyReusedError } from './errors/idempotency-key-reused.error.ts';
import { IdempotencyKeyRunningError } from './errors/idempotency-key-running.error.ts';
import { IdempotencyOutcomeUnknownError } from './errors/idempotency-outcome-unknown.error.ts';
import {
  memoryIdempotencyStore,
  type MemoryIdempotencyStore,
  type MemoryIdempotencyStoreOptions,
} from './memory-store.ts';
import type { IdempotencyStore } from './store.ts';
import { FQN } from './leyyo/namespace.ts';

/** The name of the store `idempotency.get()` answers without a name, the one `@Idempotent` uses. */
export const IDEMPOTENCY_DEFAULT_NAME = 'main';

/** How a store of idempotency keys is attached: the exception of a memory store. */
export interface IdempotencyAttachOptions {
  /**
   * Lets a memory store run outside `development` and `test`, with the reason; the pods each keep
   * their own keys and a restart loses them. `CALLER_IDEMPOTENCY_MEMORY_REASON` does the same for
   * every memory store. The reason of `main` covers the locks of the running calls too, when the
   * application attached no lock store.
   */
  readonly memory?: { readonly reason: string };
}

/** How a memory store is attached: its options and the exception outside `development` and `test`. */
export interface IdempotencyMemoryOptions
  extends IdempotencyAttachOptions, MemoryIdempotencyStoreOptions {}

/** Options of `@Idempotent(...)` on a route. */
export interface IdempotentOptions {
  /** How long the answer of a key is kept, in milliseconds; `CALLER_IDEMPOTENCY_TTL_MS` (24 h). */
  readonly ttlMs?: number;
  /** A call without the key is refused with 400 (`IdempotencyKeyMissingError`); off by default. */
  readonly required?: boolean;
  /**
   * Keeps a 5xx answer too, so a repeat gets it again instead of running the handler a second
   * time; off by default, when a 5xx frees the key. For a route whose side effect may be done before
   * it fails (a payment charged, then a 500 of the database), where a second run would do it again
   * and a caller should look the outcome up instead (caller-360). A stream is never kept.
   *
   * A call that ended without a kept answer (its pod died, the store was away) is not run again
   * either: a repeat gets 409 (`IdempotencyOutcomeUnknownError`) until the key expires (`ttlMs`).
   */
  readonly keepServerErrors?: boolean;
}

/** Reads the tenant of a call, for the scope of its keys; `undefined` without one. */
export type IdempotencyTenantReader = (ctx: HandlerContext) => string | undefined;

/**
 * Idempotent calls (`Idempotency-Key`, IETF draft): the first call with a key runs and its answer
 * is kept; a repeat with the same request gets that answer again, one with another request 422, one
 * while the first still runs 409. The application attaches the store `main`
 * (`IdempotencyRecords.create().configure({ store: 'main' }).attach()` of
 * `@leyyo/caller-idempotency-records`); without one a memory store is made (development and test
 * only, unless a reason is given). The running call is held with a lease of `@leyyo/lock`.
 */
export interface Idempotency {
  /** The settings: `CALLER_IDEMPOTENCY_*`, with those given in code on top. */
  readonly settings: CallerSettings<CallerIdempotencyConfig>;
  /** The names of the attached stores. */
  readonly names: readonly string[];
  /**
   * The store of a name (`main` by default, the one `@Idempotent` uses). Without an attached
   * `main`, a memory store is made for it: in `development` and `test` with a developer warning,
   * elsewhere only with a reason (`memory: { reason }`, `CALLER_IDEMPOTENCY_MEMORY_REASON`).
   * @throws {DeveloperError} `leyyo.caller.idempotency.unknown` for another name never attached;
   * `leyyo.caller.idempotency.memory-refused` when the memory `main` is made after the start
   * outside `development` and `test` without a reason.
   */
  get(name?: string): IdempotencyStore;
  /** The store of a name, or `undefined`; makes none. */
  find(name?: string): IdempotencyStore | undefined;
  /**
   * Adds a store; the setups of the store packages call it
   * (`IdempotencyRecords.create(name).configure({ store }).attach()`). Only the application
   * attaches.
   * @throws {DeveloperError} `leyyo.caller.idempotency.name-taken` for a name attached before;
   * `leyyo.caller.idempotency.invalid-name` for a name that is not kebab-case.
   */
  attach<S extends IdempotencyStore>(name: string, store: S, options?: IdempotencyAttachOptions): S;
  /**
   * Adds a memory store (`main` by default): the keys of one process, for tests and scripts.
   * `idempotency.get()` makes `main` so by itself.
   * @throws {DeveloperError} the errors of `attach`.
   */
  attachMemory(name?: string, options?: IdempotencyMemoryOptions): MemoryIdempotencyStore;
  /**
   * Checks the memory stores against the environment, and from now on every memory store when it
   * is made; `IdempotencyHost` calls it in the start when `@Idempotent` is used, making the memory
   * `main` when none is attached, and resolves the lock store the calls hold their keys with: the
   * `main` of `@leyyo/lock`, or, when none is attached and the keys are in memory with a stated
   * reason, one in memory of their own with the same reason.
   * @throws {DeveloperError} `leyyo.caller.idempotency.memory-refused` for a memory store outside
   * `development` and `test` without a reason;
   * `leyyo.lock.memory-refused` for the lazy memory lock store when the keys are in a durable one.
   */
  verify(): void;
  /**
   * Sets how the tenant of a call is read instead of `caller.tenantId`, the one of the verified
   * identity: `idempotency.useTenant(() => tenantContext.id)`. The keys of two tenants never meet; a
   * call without a tenant shares the scope of the other calls without one.
   */
  useTenant(reader: IdempotencyTenantReader): void;
  /**
   * The work of `@Idempotent` around a handler call (`call`): runs it once per key and request,
   * answers repeats from the store.
   * @throws {IdempotencyKeyMissingError} without a key when `required`.
   * @throws {IdempotencyKeyInvalidError} with a key that is empty, too long or not ASCII.
   * @throws {IdempotencyKeyReusedError} when the key was used with another request.
   * @throws {IdempotencyKeyRunningError} while the first call with the key runs.
   * @throws {DeveloperError} `leyyo.caller.idempotency.memory-refused` (see `get`).
   */
  handle(
    ctx: HandlerContext,
    options: IdempotentOptions,
    call: () => Promise<unknown>,
  ): Promise<unknown>;
  /** Only for tests: forgets every store and the tenant reader. */
  $testReset(): void;
}

/** An attached store and what idempotency knows of it. */
interface StoreEntry {
  readonly name: string;
  readonly store: IdempotencyStore;
  readonly options: IdempotencyAttachOptions;
  readonly isMemory: boolean;
  /** Whether a memory store passed the check against the environment: checked, and logged, once. */
  isChecked: boolean;
  opening: Promise<IdempotencyStore> | undefined;
}

/** A store name: lowercase kebab-case. */
const NAME = /^[a-z][a-z0-9-]{0,62}$/;

/** A key's record while its first call runs; a store takes it as a plain record. */
interface RunningEntry extends Readonly<Record<string, unknown>> {
  readonly state: 'running';
  readonly fingerprint: string;
  /** The call that wrote it; a record of an older version has none. */
  readonly token?: string;
}

/** A key's record once its first call answered (a success or a 4xx). */
interface CompletedEntry extends Readonly<Record<string, unknown>> {
  readonly state: 'completed';
  readonly fingerprint: string;
  /** Absent when the answer could not be stored: the work is done, so a repeat gets 409. */
  readonly answer?: StoredAnswer;
}

type Entry = RunningEntry | CompletedEntry;

/** The prefix of the lock keys of running calls. */
const LOCK_PREFIX = 'caller-idempotency:';
/** The memory lock store of the running calls alone, made when the reason of the keys covers it. */
const MEMORY_LOCKS_NAME = 'caller-idempotency';

/** How long the record of a finished call is tried again when the store fails, in milliseconds. */
const FINISH_WINDOW_MS = 1_000;

/** The first wait between two of these tries, in milliseconds; each next one is twice as long. */
const FINISH_WAIT_MS = 50;

/** How often a call reads the record again after its guarded write lost a race. */
const TRIES = 3;

/** The answer headers of a replay, besides the echoed key. */
const REPLAYED = 'Idempotent-Replayed';
const CACHE_STATUS = 'Cache-Status';

const log = logger.named(FQN.of('Idempotency'));

/** The codec of the stored answers; their personal fields are sealed for this purpose. */
const answerCodec = answerCodecs.of('leyyo.caller.idempotency');

/** Whether a handler's result is a stream (an async iterable). */
function isStream(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === 'function'
  );
}

/**
 * Whether a field carries the key: its own value is checked by the validator of the key format.
 * One mark for every form: the format type (`@Field('leyyo.caller.IdempotencyKey')`, also
 * optional), the validator on a field of another type (`@Field('string') @IdempotencyKey()`) and a
 * field of an interface typed `IdempotencyKey` of `@leyyo/rule-types`, whose record names the
 * format; the core implies the validator of a format type.
 */
function isKeyField(field: FieldSpec): boolean {
  return field.validators.some((v) => v.scope === 'self' && v.spec.fqn === IDEMPOTENCY_KEY_TYPE);
}

/** Whether a record value is an entry this package wrote. */
function isEntry(value: Readonly<Record<string, unknown>>): value is Entry {
  return (
    (value['state'] === 'running' || value['state'] === 'completed') &&
    typeof value['fingerprint'] === 'string'
  );
}

class IdempotencyImpl implements Idempotency {
  readonly settings = new CallerSettings(CallerIdempotencyConfig);
  private readonly _stores = new Map<string, StoreEntry>();
  /** Set by `verify`: a memory store made since is checked when it is made. */
  private _isVerified = false;
  private _tenant: IdempotencyTenantReader = () => caller.tenantId;
  /** The fields of the input type of each handler whose input is a plain object, by method. */
  private readonly _inputFields = new WeakMap<AnyClass, Map<string, readonly FieldSpec[]>>();

  constructor() {
    testResets.register('leyyo.caller.Idempotency', () => {
      this.$testReset();
    });
  }

  get names(): readonly string[] {
    return [...this._stores.keys()];
  }

  get(name = IDEMPOTENCY_DEFAULT_NAME): IdempotencyStore {
    return this._entryOf(name).store;
  }

  find(name = IDEMPOTENCY_DEFAULT_NAME): IdempotencyStore | undefined {
    return this._stores.get(name)?.store;
  }

  attach<S extends IdempotencyStore>(
    name: string,
    store: S,
    options: IdempotencyAttachOptions = {},
  ): S {
    this._add(name, store, options, false);
    return store;
  }

  attachMemory(
    name = IDEMPOTENCY_DEFAULT_NAME,
    options: IdempotencyMemoryOptions = {},
  ): MemoryIdempotencyStore {
    const { memory, ...storeOptions } = options;
    const store = memoryIdempotencyStore(storeOptions);
    this._add(name, store, memory === undefined ? {} : { memory }, true);
    return store;
  }

  verify(): void {
    // The keys and the locks are checked before either refusal stops the start, so one start says
    // all there is to say (vs-nestjs, 2026-12-11: two failed starts, one reason each).
    const refusals: unknown[] = [];
    const check = (run: () => void): void => {
      try {
        run();
      } catch (e) {
        refusals.push(e);
      }
    };
    check(() => {
      this._entryOf(IDEMPOTENCY_DEFAULT_NAME);
      for (const entry of this._stores.values()) {
        if (entry.isMemory) {
          this._checkMemory(entry);
        }
      }
    });
    // The lock store the calls hold their keys with: made now when it is one in memory, so a
    // refused one stops the start, not the first call with a key. When the keys were refused for
    // the lack of a reason, that reason covers the locks too: one refusal is enough.
    const main = this._entryOf(IDEMPOTENCY_DEFAULT_NAME);
    const isReasonMissing =
      main.isMemory && !this._isLenient && this._memoryReason(main) === undefined;
    if (!isReasonMissing || locks.isConfigured) {
      check(() => {
        this._lockSpace();
      });
    }
    if (refusals.length === 1) {
      throw refusals[0];
    }
    if (refusals.length > 1) {
      throw MultipleError.of(refusals, 'The stores of idempotency cannot start');
    }
    this._isVerified = true;
  }

  useTenant(reader: IdempotencyTenantReader): void {
    this._tenant = reader;
  }

  async handle(
    ctx: HandlerContext,
    options: IdempotentOptions,
    call: () => Promise<unknown>,
  ): Promise<unknown> {
    const settings = this.settings.current;
    if (settings === undefined) {
      return call();
    }
    // The header of the call (an HTTP request, a broker message, a queue job), else a field of
    // the input of the key format (`leyyo.caller.IdempotencyKey`).
    const header = this._headerOf(ctx.find(CALL_REQUEST)?.headers, settings.header);
    const field = header === undefined ? this._fieldOf(ctx) : undefined;
    const given = header ?? field;
    if (given === undefined) {
      if (options.required === true) {
        throw new IdempotencyKeyMissingError({ header: settings.header });
      }
      return call();
    }
    const key =
      header === undefined ? this._checked(given, settings) : this._keyOf(given, settings);
    const store = await this._open();
    const id = this._scopeOf(ctx, key);
    const fingerprint = await this._fingerprintOf(ctx);
    const ttlMs = options.ttlMs ?? settings.ttlMs;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const found = await store.get(id);
      const entry = found !== undefined && isEntry(found.value) ? found.value : undefined;
      if (entry?.state === 'completed') {
        return this._replay(ctx, entry, fingerprint, header, settings);
      }
      if (entry !== undefined && entry.fingerprint !== fingerprint) {
        throw new IdempotencyKeyReusedError();
      }
      const lease = await this._lockSpace().tryAcquire(LOCK_PREFIX + id, {
        leaseMs: settings.leaseMs,
      });
      if (lease === undefined) {
        throw this._running(settings.retryAfterSeconds);
      }
      // From now on: a slow store must not cost the call its key.
      const stop = locks.keepAlive(lease);
      const free = async (): Promise<void> => {
        stop();
        await this._release(lease);
      };
      const token = randomUUID();
      let revision: string | undefined;
      let isClaiming = false;
      try {
        // Read again under the lock: the call before may have finished, or died running.
        const again = await store.get(id);
        const current = again !== undefined && isEntry(again.value) ? again.value : undefined;
        if (current?.state === 'completed') {
          await free();
          return this._replay(ctx, current, fingerprint, header, settings);
        }
        if (current !== undefined && current.fingerprint !== fingerprint) {
          throw new IdempotencyKeyReusedError();
        }
        // A running record here is one whose holder died or could not write its answer: its lease
        // ended, so the lock was free. Its work may be done.
        if (current !== undefined && options.keepServerErrors === true) {
          throw new IdempotencyOutcomeUnknownError();
        }
        const running: RunningEntry = { state: 'running', fingerprint, token };
        isClaiming = true;
        revision =
          again === undefined
            ? await store.insert(id, running, ttlMs)
            : await store.update(id, again.revision, running, ttlMs);
      } catch (e) {
        if (isClaiming && options.keepServerErrors === true) {
          await this._unclaim(store, id, token);
        }
        await free();
        throw e;
      }
      if (revision === undefined) {
        await free();
        continue;
      }
      if (lease.signal.aborted) {
        // The lease ended while the store wrote: another call may take the key, so this one does
        // not run.
        await this._unclaim(store, id, token);
        await free();
        throw this._running(settings.retryAfterSeconds);
      }
      const keepsServerErrors = options.keepServerErrors === true;
      return this._run(
        ctx,
        { id, revision, fingerprint, ttlMs, lease, free, keepsServerErrors },
        call,
        settings,
      );
    }
    throw this._running(settings.retryAfterSeconds);
  }

  $testReset(): void {
    this._stores.clear();
    this._isVerified = false;
    this._tenant = () => caller.tenantId;
  }

  /**
   * Runs the handler under the lease and keeps its answer: a success or a 4xx is stored, a 5xx
   * too with `keepServerErrors`, else it frees the key. An answer that cannot be stored keeps the key
   * without one: the work is done and must not run again (caller-t257). A lease
   * lost while the handler runs aborts `ctx.signal`, since another call may take the key now.
   */
  private async _run(
    ctx: HandlerContext,
    held: {
      readonly id: string;
      readonly revision: string;
      readonly fingerprint: string;
      readonly ttlMs: number;
      readonly lease: Lease;
      /** Ends the renewals and gives the lease back. */
      readonly free: () => Promise<void>;
      readonly keepsServerErrors: boolean;
    },
    call: () => Promise<unknown>,
    settings: Readonly<CallerIdempotencyConfig>,
  ): Promise<unknown> {
    const onLost = (): void => {
      const reason: unknown = held.lease.signal.reason;
      if (reason instanceof LockLostError) {
        ctx.$leyyo.abort(reason);
      }
    };
    held.lease.signal.addEventListener('abort', onLost, { once: true });
    const captured = this._capture(ctx);
    try {
      let result: unknown;
      try {
        result = await call();
      } catch (e) {
        if (this._isLeaseLost(held.lease, e)) {
          // The handler stopped because another call may take the key: that is no answer of the
          // work. The key is freed, or its record stays without an answer where finished work must
          // not run again.
          if (!held.keepsServerErrors) {
            await this._finish(held, 'free');
          }
          throw e;
        }
        const status = answerCodec.statusOf(e);
        const isKept = status < 500 || held.keepsServerErrors;
        await this._finish(held, isKept ? answerCodec.ofError(e, status) : 'free');
        throw e;
      }
      const answered = captured?.answer();
      if (isStream(result) || ((answered?.status ?? 0) >= 500 && !held.keepsServerErrors)) {
        // A stream has no answer to keep, and a 5xx the handler set itself frees the key.
        await this._finish(held, 'free');
        return result;
      }
      let answer: StoredAnswer | 'unkept';
      try {
        answer = answerCodec.ofResult(
          result,
          answered ?? { status: undefined, headers: {}, contentType: undefined },
          settings.keptHeaders,
          ctx,
        );
      } catch (e) {
        // The handler's work is done, so a repeat must not do it again.
        log.error('an idempotent answer could not be stored; a repeat of its key is refused', e);
        answer = 'unkept';
      }
      await this._finish(held, answer);
      return result;
    } finally {
      // Before the release, which aborts the signal of the lease too.
      held.lease.signal.removeEventListener('abort', onLost);
      await held.free();
    }
  }

  /** Whether an error is the abort reason of the lost lease, or was caused by it. */
  private _isLeaseLost(lease: Lease, e: unknown): boolean {
    const reason: unknown = lease.signal.reason;
    return (
      reason instanceof LockLostError &&
      (e === reason || (e instanceof Error && e.cause === reason))
    );
  }

  /**
   * Takes back the `running` record of a call whose write failed: it may have landed, and the
   * handler never ran, so with `keepServerErrors` it would refuse the key for good. Only the record
   * with the token of this call: its lease may have ended, and the key is another call's then.
   * Tried for a moment like `_finish`.
   */
  private async _unclaim(store: IdempotencyStore, id: string, token: string): Promise<void> {
    const startedAt = performance.now();
    for (let waitMs = FINISH_WAIT_MS; ; waitMs *= 2) {
      try {
        const found = await store.get(id);
        if (
          found !== undefined &&
          isEntry(found.value) &&
          found.value.state === 'running' &&
          found.value.token === token
        ) {
          await store.remove(id, found.revision);
        }
        return;
      } catch (e) {
        if (performance.now() - startedAt + waitMs > FINISH_WINDOW_MS) {
          log.error('the record of an idempotency key whose call did not run may be left', e);
          return;
        }
      }
      const pauseMs = waitMs;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }

  /**
   * Writes the answer of the key, that it finished without one (`unkept`), or removes the key
   * (`free`). A store that fails now is
   * asked again for a moment (`FINISH_WINDOW_MS`, the lease is still held): a record left running
   * would run the finished work again. Then it is logged, never turned into another answer: the
   * handler's work is done.
   */
  private async _finish(
    held: {
      readonly id: string;
      readonly revision: string;
      readonly fingerprint: string;
      readonly ttlMs: number;
    },
    answer: StoredAnswer | 'unkept' | 'free',
  ): Promise<void> {
    const store = await this._open();
    const write = async (): Promise<boolean> =>
      answer === 'free'
        ? store.remove(held.id, held.revision)
        : (await store.update(
            held.id,
            held.revision,
            {
              state: 'completed',
              fingerprint: held.fingerprint,
              ...(answer === 'unkept' ? {} : { answer }),
            },
            held.ttlMs,
          )) !== undefined;
    const startedAt = performance.now();
    let isRepeat = false;
    let waitMs = FINISH_WAIT_MS;
    for (;;) {
      try {
        if ((await write()) || (isRepeat && (await this._isFinished(store, held, answer)))) {
          return;
        }
        log.warn('the record of an idempotency key changed while its call ran', {
          hint: 'The lease ended before the call did, and another call took the key over; raise CALLER_IDEMPOTENCY_LEASE_MS when calls run that long.',
        });
        return;
      } catch (e) {
        if (performance.now() - startedAt + waitMs > FINISH_WINDOW_MS) {
          log.error('the record of an idempotency key could not be written after its call', e);
          return;
        }
      }
      const pauseMs = waitMs;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      waitMs *= 2;
      isRepeat = true;
    }
  }

  /** Whether an earlier write landed although the store failed to say so. */
  private async _isFinished(
    store: IdempotencyStore,
    held: { readonly id: string; readonly fingerprint: string },
    answer: StoredAnswer | 'unkept' | 'free',
  ): Promise<boolean> {
    const found = await store.get(held.id);
    if (answer === 'free') {
      return found === undefined;
    }
    return (
      found !== undefined &&
      isEntry(found.value) &&
      found.value.state === 'completed' &&
      found.value.fingerprint === held.fingerprint
    );
  }

  /** Answers a finished key again: its status, kept headers and body, or its error. */
  private _replay(
    ctx: HandlerContext,
    entry: CompletedEntry,
    fingerprint: string,
    header: string | undefined,
    settings: Readonly<CallerIdempotencyConfig>,
  ): unknown {
    if (entry.fingerprint !== fingerprint) {
      throw new IdempotencyKeyReusedError();
    }
    const answer = entry.answer;
    if (answer === undefined) {
      throw new IdempotencyOutcomeUnknownError();
    }
    // The key header is echoed as it came; a key from the input has none to echo.
    const marks = {
      [REPLAYED]: 'true',
      ...(header === undefined ? {} : { [settings.header]: header }),
      [CACHE_STATUS]: `${settings.cacheName}; hit`,
    };
    if (answer.kind === 'error') {
      throw errorHeaders.set(answerCodec.errorOf(answer), marks);
    }
    const result = answerCodec.resultOf(answer);
    const control = ctx.find(HTTP_RESPONSE);
    if (control !== undefined) {
      if (answer.status !== undefined) {
        control.setStatus(answer.status);
      }
      if (answer.contentType !== undefined) {
        control.setContentType(answer.contentType);
      }
      for (const [name, value] of Object.entries({ ...answer.headers, ...marks })) {
        control.setHeader(name, value);
      }
    }
    return result;
  }

  /**
   * Wraps the answer of an HTTP call, so what the handler sets on it is seen; `undefined` in
   * other calls.
   */
  private _capture(ctx: HandlerContext): { answer(): CapturedAnswer } | undefined {
    const control = ctx.find(HTTP_RESPONSE);
    if (control === undefined) {
      return undefined;
    }
    let status: number | undefined;
    let contentType: string | undefined;
    const headers: Record<string, string> = {};
    const wrapped = answerControls.wrap<HttpResponseControl>(control, {
      setStatus: (value) => {
        status = value;
        control.setStatus(value);
      },
      setHeader: (name, value) => {
        headers[name] = value;
        control.setHeader(name, value);
      },
      setContentType: (type) => {
        contentType = type;
        control.setContentType(type);
      },
    });
    ctx.setLocal(HTTP_RESPONSE, wrapped);
    return { answer: () => ({ status, headers: { ...headers }, contentType }) };
  }

  /** The value of the key header, as sent; `undefined` without one. */
  private _headerOf(
    headers: Readonly<Record<string, string>> | undefined,
    name: string,
  ): string | undefined {
    return headers?.[name.toLowerCase()];
  }

  /**
   * The key in the input of the handler: the value of its first field that carries the key
   * (`isKeyField`); `undefined` when it has none, or it is empty. The fields are those of the
   * input's DTO class, else, for a plain object, of the handler's input type: its `@Input`, or its
   * recorded signature (`types.json`), so an interface input is read too.
   */
  private _fieldOf(ctx: HandlerContext): string | undefined {
    const input = ctx.input;
    if (typeof input !== 'object' || input === null) {
      return undefined;
    }
    const field = this._fieldsOf(ctx, input).find((f) => isKeyField(f));
    const value = field === undefined ? undefined : (input as Record<string, unknown>)[field.name];
    return typeof value === 'string' && value !== '' ? value : undefined;
  }

  /** The fields of the input: of its DTO class, else of the handler's input type. */
  private _fieldsOf(ctx: HandlerContext, input: object): readonly FieldSpec[] {
    const cls = input.constructor as AnyClass | undefined;
    if (cls !== undefined && cls !== Object && isDto(cls)) {
      return fieldsOf(cls);
    }
    let byMember = this._inputFields.get(ctx.host);
    if (byMember === undefined) {
      byMember = new Map();
      this._inputFields.set(ctx.host, byMember);
    }
    let fields = byMember.get(ctx.member);
    if (fields === undefined) {
      fields = this._inputFieldsOf(ctx.host, ctx.member);
      byMember.set(ctx.member, fields);
    }
    return fields;
  }

  /** The fields of the input type of a handler: its `@Input`, else its recorded signature. */
  private _inputFieldsOf(host: AnyClass, member: string): readonly FieldSpec[] {
    const [written] = registry.decoratorsOf(host, { def: Input, member });
    const type = (written?.options as IoOptions | undefined)?.type;
    const expression = type ?? typeRecords.signatureOf(host, member)?.input;
    return expression === undefined ? [] : (fieldsOfNode(toNode(expression)) ?? []);
  }

  /**
   * The key of a header value: a quoted sf-string (RFC 8941, as the draft writes it) unquoted, a
   * bare value as it is.
   * @throws {IdempotencyKeyInvalidError} when it is empty, too long or not printable ASCII.
   */
  private _keyOf(given: string, settings: Readonly<CallerIdempotencyConfig>): string {
    const trimmed = given.trim();
    const key =
      trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
        ? trimmed.slice(1, -1).replaceAll(/\\(["\\])/g, '$1')
        : trimmed;
    return this._checked(key, settings);
  }

  /**
   * The key, when it is 1 to `maxKeyLength` printable ASCII characters.
   * @throws {IdempotencyKeyInvalidError} otherwise.
   */
  private _checked(key: string, settings: Readonly<CallerIdempotencyConfig>): string {
    if (key === '' || key.length > settings.maxKeyLength || !PRINTABLE.test(key)) {
      throw new IdempotencyKeyInvalidError({
        header: settings.header,
        maxKeyLength: settings.maxKeyLength,
      });
    }
    return key;
  }

  /**
   * The id of a key in the store: SHA-256 of the tenant, the caller (its user, else its client,
   * else its session; never its address), the route and the key. A caller with none of them
   * shares the scope of the route with every other such caller.
   */
  private _scopeOf(ctx: HandlerContext, key: string): string {
    const tenant = this._tenant(ctx);
    const who =
      caller.userId !== undefined
        ? `user:${caller.userId}`
        : caller.clientId !== undefined
          ? `client:${caller.clientId}`
          : caller.sessionId !== undefined
            ? `session:${caller.sessionId}`
            : '';
    const route = `${getFqn(ctx.host) ?? ctx.host.name}#${ctx.member}`;
    return this._sha256(JSON.stringify([tenant ?? '', who, route, key]));
  }

  /**
   * SHA-256 of the request in a normal form: the body, the route parameters and the uploaded files
   * of an HTTP call (object keys sorted, so their order never counts), the raw input of the
   * handler in other calls. A file counts with its name, type, size and a SHA-256 of its bytes,
   * read as a stream; a request without files has the fingerprint it had before files counted.
   */
  private async _fingerprintOf(ctx: HandlerContext): Promise<string> {
    const http = ctx.find(HTTP_REQUEST);
    if (http === undefined) {
      return this._sha256(JSON.stringify(this._normal({ raw: ctx.raw })));
    }
    const files: Record<string, unknown[]> = {};
    for (const [field, list] of Object.entries(http.files)) {
      if (list.length > 0) {
        files[field] = await Promise.all(
          list.map(async (f) => [f.name, f.type, f.size, await this._digestOf(f)]),
        );
      }
    }
    const request = {
      body: http.body,
      params: http.params,
      ...(Object.keys(files).length === 0 ? {} : { files }),
    };
    return this._sha256(JSON.stringify(this._normal(request)));
  }

  /** SHA-256 of the bytes of an uploaded file, read chunk by chunk. */
  private async _digestOf(file: HttpFile): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of file.stream()) {
      hash.update(chunk);
    }
    return hash.digest('hex');
  }

  /** A value with its object keys sorted, bytes as base64 and dates as ISO text. */
  private _normal(value: unknown): unknown {
    if (value instanceof Uint8Array) {
      return { $bytes: Buffer.from(value).toString('base64') };
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value.map((i) => this._normal(i) ?? null);
    }
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, this._normal((value as Record<string, unknown>)[k])]),
      );
    }
    return value;
  }

  private _sha256(text: string): string {
    return createHash('sha256').update(text).digest('hex');
  }

  private _running(retryAfterSeconds: number): IdempotencyKeyRunningError {
    return errorHeaders.set(new IdempotencyKeyRunningError({ retryAfterSeconds }), {
      'Retry-After': String(retryAfterSeconds),
    });
  }

  /** Frees the lock of a key; a lease lost meanwhile is only logged. */
  private async _release(lease: Lease): Promise<void> {
    try {
      await locks.release(lease);
    } catch (e) {
      log.warn('the lock of an idempotency key was lost before its release', e);
    }
  }

  /**
   * The store `main`, opened once; concurrent first uses share one open. A memory store not
   * checked yet (no `verify` ran) is checked against the environment first.
   * @throws {DeveloperError} the errors of `get`; `leyyo.caller.idempotency.memory-refused`.
   */
  private _open(): Promise<IdempotencyStore> {
    const entry = this._entryOf(IDEMPOTENCY_DEFAULT_NAME);
    if (entry.isMemory && !entry.isChecked) {
      // A process that never starts `IdempotencyHost` has no start to fail at: the first call with
      // a key checks, before the store keeps it.
      this._checkMemory(entry);
    }
    const store = entry.store;
    entry.opening ??= store.open().then(
      () => store,
      (e: unknown) => {
        entry.opening = undefined;
        throw e;
      },
    );
    return entry.opening;
  }

  /**
   * The locks of the running calls: the store `main` of `@leyyo/lock`. When the application
   * attached none and keeps the keys in memory with a stated reason, a memory store of their own
   * with the same reason: with the keys in one process, shared locks would protect nothing more.
   * It is not `main`, so the reason never covers the other locks of the application.
   */
  private _lockSpace(): LockSpace {
    const entry = this._entryOf(IDEMPOTENCY_DEFAULT_NAME);
    if (!entry.isMemory) {
      return locks.get();
    }
    const own = locks.find(MEMORY_LOCKS_NAME);
    if (own !== undefined) {
      return own;
    }
    const reason = this._isLenient || locks.isConfigured ? undefined : this._memoryReason(entry);
    return reason === undefined
      ? locks.get()
      : locks.attachMemory(MEMORY_LOCKS_NAME, { memory: { reason } });
  }

  /** Whether a memory store runs without a reason: in `development` and `test`. */
  private get _isLenient(): boolean {
    const environment = deployment.environment;
    return environment === 'development' || environment === 'test';
  }

  /** The stated reason of a memory store: the option first, the variable second. */
  private _memoryReason(entry: StoreEntry): string | undefined {
    // An empty text of one never hides the other.
    return [entry.options.memory?.reason, this.settings.current?.memoryReason].find(
      (i) => typeof i === 'string' && i.trim() !== '',
    );
  }

  /** The entry of a name; the memory `main` is made when none is attached. */
  private _entryOf(name: string): StoreEntry {
    const found = this._stores.get(name);
    if (found !== undefined) {
      return found;
    }
    if (name !== IDEMPOTENCY_DEFAULT_NAME) {
      throw new DeveloperError('leyyo.caller.idempotency.unknown', `No idempotency store ${name}`, {
        name,
        known: this.names,
        fix: `Attach it at start, e.g. IdempotencyRecords.create('${name}').configure({ store: 'main' }).attach() of @leyyo/caller-idempotency-records.`,
      });
    }
    return this._add(name, memoryIdempotencyStore(), {}, true);
  }

  private _add(
    name: string,
    store: IdempotencyStore,
    options: IdempotencyAttachOptions,
    isMemory: boolean,
  ): StoreEntry {
    if (!NAME.test(name)) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.invalid-name',
        `The idempotency store name ${name} is not kebab-case`,
        { name, fix: "Name it in lowercase kebab-case, e.g. 'main'." },
      );
    }
    const taken = this._stores.get(name);
    if (taken !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.name-taken',
        `The idempotency store ${name} is attached already`,
        {
          name,
          current: taken.store.name,
          given: store.name,
          hint: 'One store keeps the keys of a name, so every pod asks the same one.',
          fix: 'Attach each store once, with a name of its own, in the setup of the application.',
        },
      );
    }
    const entry: StoreEntry = {
      name,
      store,
      options,
      isMemory,
      isChecked: false,
      opening: undefined,
    };
    if (isMemory && this._isVerified) {
      // Made after the start's check (a memory `main` made by its first call): checked here, so a
      // refused one fails the call that made it.
      this._checkMemory(entry);
    }
    this._stores.set(name, entry);
    return entry;
  }

  /**
   * A warning in `development` and `test`, a reason everywhere else (`docs/stores.md`). Each store
   * is checked, and logged, once, whichever comes first: `verify` (the start) or its first call
   * with a key.
   */
  private _checkMemory(entry: StoreEntry): void {
    if (entry.isChecked) {
      return;
    }
    const environment = deployment.environment;
    if (this._isLenient) {
      developerWarnings.warn(
        'leyyo.caller.idempotency.memory',
        `The idempotency store ${entry.name} keeps its keys in memory`,
        {
          name: entry.name,
          hint: 'A memory store is lost on a restart and not shared by the pods, so a retry that reaches another pod runs again; outside development and test it needs a reason.',
          fix: `Attach a store: IdempotencyRecords.create('${entry.name}').configure({ store: 'main' }).attach() of @leyyo/caller-idempotency-records.`,
        },
      );
      entry.isChecked = true;
      return;
    }
    if (!config.isLoaded) {
      // Before the config stage the variable cannot be read (the settings are the defaults then):
      // the check waits for the start or for the next call with a key.
      return;
    }
    const reason = this._memoryReason(entry);
    if (reason === undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.memory-refused',
        `The idempotency store ${entry.name} would keep its keys in memory in ${environment}`,
        {
          name: entry.name,
          environment,
          hint: 'A memory store is lost on a restart and not shared by the pods, so it runs outside development and test only with a stated reason. The reason of main covers the locks of the running calls too, when no lock store is attached.',
          fix: `For an application that runs one pod, state why memory is fine; one line is enough:\nCALLER_IDEMPOTENCY_MEMORY_REASON='one pod'\n(or idempotency.attachMemory('${entry.name}', { memory: { reason: 'one pod' } })). With several pods, attach shared stores: IdempotencyRecords.create('${entry.name}').configure({ store: 'main' }).attach() for the keys and LockRecords.create().configure({ store: 'main' }).attach() of @leyyo/lock-records for the running calls.`,
        },
      );
    }
    developerWarnings.warn(
      'leyyo.caller.idempotency.memory.exception',
      `The idempotency store ${entry.name} keeps its keys in memory in ${environment}`,
      {
        name: entry.name,
        environment,
        reason,
        hint: 'The reason is taken as given and cannot be checked. A memory store is lost on a restart and not shared by the pods, so a retry that reaches another pod runs again.',
      },
    );
    entry.isChecked = true;
  }
}

/** Idempotent calls of the process: `@Idempotent()` on a route, `idempotency.attach(name, store)`. */
export const idempotency: Idempotency = new IdempotencyImpl();
