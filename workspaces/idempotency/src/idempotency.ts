import { createHash } from 'node:crypto';
import {
  CALL_REQUEST,
  DeveloperError,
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
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpResponseControl } from '@leyyo/common-http';
import { caller, CallerSettings } from '@leyyo/caller';
import { locks, type Lease } from '@leyyo/lock';
import { answerCodec, type CapturedAnswer, type StoredAnswer } from './answer-codec.ts';
import { CallerIdempotencyConfig } from './config/idempotency.config.ts';
import { IDEMPOTENCY_KEY_TYPE, PRINTABLE } from './idempotency-key.ts';
import { IdempotencyKeyInvalidError } from './errors/idempotency-key-invalid.error.ts';
import { IdempotencyKeyMissingError } from './errors/idempotency-key-missing.error.ts';
import { IdempotencyKeyReusedError } from './errors/idempotency-key-reused.error.ts';
import { IdempotencyKeyRunningError } from './errors/idempotency-key-running.error.ts';
import type { IdempotencyStore } from './store.ts';

/** Options of `@Idempotent(...)` on a route. */
export interface IdempotentOptions {
  /** How long the answer of a key is kept, in milliseconds; `CALLER_IDEMPOTENCY_TTL_MS` (24 h). */
  readonly ttlMs?: number;
  /** A call without the key is refused with 400 (`IdempotencyKeyMissingError`); off by default. */
  readonly required?: boolean;
}

/** Reads the tenant of a call, for the scope of its keys; `undefined` without one. */
export type IdempotencyTenantReader = (ctx: HandlerContext) => string | undefined;

/**
 * Idempotent calls (`Idempotency-Key`, IETF draft): the first call with a key runs and its answer
 * is kept; a repeat with the same request gets that answer again, one with another request 422, one
 * while the first still runs 409. The store comes from the application: `idempotency.use(store)`;
 * the running call is held with a lease of `@leyyo/lock` (`locks.use(...)`).
 */
export interface Idempotency {
  /** The settings: `CALLER_IDEMPOTENCY_*`, with those given in code on top. */
  readonly settings: CallerSettings<CallerIdempotencyConfig>;
  /** Whether a store is attached. */
  readonly isConfigured: boolean;
  /** The name of the attached store (`memory` for the test store); `undefined` without one. */
  readonly storeName: string | undefined;
  /**
   * Attaches the store of the keys, once, before the first call.
   * @throws {DeveloperError} `leyyo.caller.idempotency.store-set` when one is attached already.
   */
  use(store: IdempotencyStore): void;
  /**
   * Sets how the tenant of a call is read, so the keys of two tenants never meet:
   * `idempotency.useTenant(() => tenantContext.id)`. Without it the scope has no tenant.
   */
  useTenant(reader: IdempotencyTenantReader): void;
  /**
   * The work of `@Idempotent` around a handler call (`call`): runs it once per key and request,
   * answers repeats from the store.
   * @throws {IdempotencyKeyMissingError} without a key when `required`.
   * @throws {IdempotencyKeyInvalidError} with a key that is empty, too long or not ASCII.
   * @throws {IdempotencyKeyReusedError} when the key was used with another request.
   * @throws {IdempotencyKeyRunningError} while the first call with the key runs.
   * @throws {DeveloperError} `leyyo.caller.idempotency.no-store` without a store.
   */
  handle(
    ctx: HandlerContext,
    options: IdempotentOptions,
    call: () => Promise<unknown>,
  ): Promise<unknown>;
  /** Only for tests: forgets the store and the tenant reader. */
  $testReset(): void;
}

/** A key's record while its first call runs; a store takes it as a plain record. */
interface RunningEntry extends Readonly<Record<string, unknown>> {
  readonly state: 'running';
  readonly fingerprint: string;
}

/** A key's record once its first call answered (a success or a 4xx). */
interface CompletedEntry extends Readonly<Record<string, unknown>> {
  readonly state: 'completed';
  readonly fingerprint: string;
  readonly answer: StoredAnswer;
}

type Entry = RunningEntry | CompletedEntry;

/** The prefix of the lock keys of running calls. */
const LOCK_PREFIX = 'caller-idempotency:';

/** How often a call reads the record again after its guarded write lost a race. */
const TRIES = 3;

/** The answer headers of a replay, besides the echoed key. */
const REPLAYED = 'Idempotent-Replayed';
const CACHE_STATUS = 'Cache-Status';

const log = logger.named('leyyo.caller.Idempotency');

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
  private _store: IdempotencyStore | undefined;
  private _opening: Promise<IdempotencyStore> | undefined;
  private _tenant: IdempotencyTenantReader | undefined;
  /** The fields of the input type of each handler whose input is a plain object, by method. */
  private readonly _inputFields = new WeakMap<AnyClass, Map<string, readonly FieldSpec[]>>();

  constructor() {
    testResets.register('leyyo.caller.Idempotency', () => {
      this.$testReset();
    });
  }

  get isConfigured(): boolean {
    return this._store !== undefined;
  }

  get storeName(): string | undefined {
    return this._store?.name;
  }

  use(store: IdempotencyStore): void {
    if (this._store !== undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.store-set',
        'Idempotency has a store already',
        {
          current: this._store.name,
          given: store.name,
          hint: 'One store keeps the keys of the process, so every pod asks the same one.',
          fix: 'Call idempotency.use(store) once, in the setup of the application.',
        },
      );
    }
    this._store = store;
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
    const fingerprint = this._fingerprintOf(ctx);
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
      const lease = await locks.tryAcquire(LOCK_PREFIX + id, { leaseMs: settings.leaseMs });
      if (lease === undefined) {
        throw this._running(settings.retryAfterSeconds);
      }
      let revision: string | undefined;
      try {
        // Read again under the lock: the call before may have finished, or died running.
        const again = await store.get(id);
        const current = again !== undefined && isEntry(again.value) ? again.value : undefined;
        if (current?.state === 'completed') {
          await this._release(lease);
          return this._replay(ctx, current, fingerprint, header, settings);
        }
        if (current !== undefined && current.fingerprint !== fingerprint) {
          throw new IdempotencyKeyReusedError();
        }
        const running: RunningEntry = { state: 'running', fingerprint };
        // A running record here is one whose holder died: its lease ended, so the lock was free.
        revision =
          again === undefined
            ? await store.insert(id, running, ttlMs)
            : await store.update(id, again.revision, running, ttlMs);
      } catch (e) {
        await this._release(lease);
        throw e;
      }
      if (revision === undefined) {
        await this._release(lease);
        continue;
      }
      return this._run(ctx, { id, revision, fingerprint, ttlMs, lease }, call, settings);
    }
    throw this._running(settings.retryAfterSeconds);
  }

  $testReset(): void {
    this._store = undefined;
    this._opening = undefined;
    this._tenant = undefined;
  }

  /**
   * Runs the handler under the lease and keeps its answer: a success or a 4xx is stored, a 5xx
   * (and an answer that cannot be stored) frees the key.
   */
  private async _run(
    ctx: HandlerContext,
    held: {
      readonly id: string;
      readonly revision: string;
      readonly fingerprint: string;
      readonly ttlMs: number;
      readonly lease: Lease;
    },
    call: () => Promise<unknown>,
    settings: Readonly<CallerIdempotencyConfig>,
  ): Promise<unknown> {
    const stop = locks.keepAlive(held.lease);
    const captured = this._capture(ctx);
    try {
      let result: unknown;
      try {
        result = await call();
      } catch (e) {
        const status = answerCodec.statusOf(e);
        await this._finish(held, status >= 500 ? undefined : answerCodec.ofError(e, status));
        throw e;
      }
      const answered = captured?.answer();
      if (isStream(result) || (answered?.status ?? 0) >= 500) {
        // A stream has no answer to keep, and a 5xx the handler set itself frees the key.
        await this._finish(held, undefined);
        return result;
      }
      let answer: StoredAnswer | undefined;
      try {
        answer = answerCodec.ofResult(
          result,
          answered ?? { status: undefined, headers: {}, contentType: undefined },
          settings.keptHeaders,
        );
      } catch (e) {
        // The handler's work is done; the key is freed so a repeat is not refused for good.
        log.error('an idempotent answer could not be stored; the key is freed', e);
      }
      await this._finish(held, answer);
      return result;
    } finally {
      stop();
      await this._release(held.lease);
    }
  }

  /**
   * Writes the answer of the key, or removes the key without one. A store that fails now is
   * logged, never turned into another answer: the handler's work is done.
   */
  private async _finish(
    held: {
      readonly id: string;
      readonly revision: string;
      readonly fingerprint: string;
      readonly ttlMs: number;
    },
    answer: StoredAnswer | undefined,
  ): Promise<void> {
    const store = await this._open();
    try {
      const isWritten =
        answer === undefined
          ? await store.remove(held.id, held.revision)
          : (await store.update(
              held.id,
              held.revision,
              { state: 'completed', fingerprint: held.fingerprint, answer },
              held.ttlMs,
            )) !== undefined;
      if (!isWritten) {
        log.warn('the record of an idempotency key changed while its call ran', {
          hint: 'The lease ended before the call did, and another call took the key over; raise CALLER_IDEMPOTENCY_LEASE_MS when calls run that long.',
        });
      }
    } catch (e) {
      log.error('the record of an idempotency key could not be written after its call', e);
    }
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
    // The key header is echoed as it came; a key from the input has none to echo.
    const marks = {
      [REPLAYED]: 'true',
      ...(header === undefined ? {} : { [settings.header]: header }),
      [CACHE_STATUS]: `${settings.cacheName}; hit`,
    };
    const answer = entry.answer;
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
    const wrapped: HttpResponseControl = {
      ...control,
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
      setCookie: (name, value, options) => {
        control.setCookie(name, value, options);
      },
    };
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
   * The id of a key in the store: SHA-256 of the tenant, the caller (its user, else its client;
   * never its address), the route and the key. A caller without an identity shares the scope of
   * the route with every other one.
   */
  private _scopeOf(ctx: HandlerContext, key: string): string {
    const tenant = this._tenant?.(ctx);
    const who =
      caller.userId !== undefined
        ? `user:${caller.userId}`
        : caller.clientId !== undefined
          ? `client:${caller.clientId}`
          : '';
    const route = `${getFqn(ctx.host) ?? ctx.host.name}#${ctx.member}`;
    return this._sha256(JSON.stringify([tenant ?? '', who, route, key]));
  }

  /**
   * SHA-256 of the request in a normal form: the body and the route parameters of an HTTP call
   * (object keys sorted, so their order never counts), the raw input of the handler in other calls.
   */
  private _fingerprintOf(ctx: HandlerContext): string {
    const http = ctx.find(HTTP_REQUEST);
    const request =
      http === undefined ? { raw: ctx.raw } : { body: http.body, params: http.params };
    return this._sha256(JSON.stringify(this._normal(request)));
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
   * The store, opened once; concurrent first uses share one open.
   * @throws {DeveloperError} `leyyo.caller.idempotency.no-store` without a store.
   */
  private _open(): Promise<IdempotencyStore> {
    const store = this._store;
    if (store === undefined) {
      return Promise.reject(
        new DeveloperError(
          'leyyo.caller.idempotency.no-store',
          'An idempotent route was called, but idempotency has no store',
          {
            hint: 'The answers of idempotent routes are kept in a store the application attaches; there is no default, since a store in memory is lost on a restart and not shared by the pods.',
            fix: 'Attach a store at startup: idempotency.use(store); in tests memoryIdempotencyStore() of @leyyo/caller-testing.',
          },
        ),
      );
    }
    this._opening ??= store.open().then(
      () => store,
      (e: unknown) => {
        this._opening = undefined;
        throw e;
      },
    );
    return this._opening;
  }
}

/** Idempotent calls of the process: `idempotency.use(store)`, `@Idempotent()` on a route. */
export const idempotency: Idempotency = new IdempotencyImpl();
