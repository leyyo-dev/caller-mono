import { createHash } from 'node:crypto';
import { developerWarnings, getFqn, logger, testResets, type HandlerContext } from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type HttpResponseControl } from '@leyyo/common-http';
import {
  answerCodecs,
  answerControls,
  caller,
  CallerSettings,
  type CapturedAnswer,
  type StoredAnswer,
} from '@leyyo/caller';
import { CallerCacheConfig } from './config/cache.config.ts';
import { memoryResponseStore, type MemoryResponseStore } from './memory-store.ts';
import type { ResponseCacheStore } from './store.ts';
import { FQN } from './leyyo/namespace.ts';

/** Options of `@CacheResponse(...)` on a route or a controller. */
export interface CacheResponseOptions {
  /** How long the answer is kept in the store, in milliseconds; `CALLER_CACHE_TTL_MS` (60 s). */
  readonly ttlMs?: number;
  /**
   * How long the client may use the answer without asking again, in seconds (`max-age`);
   * `CALLER_CACHE_MAX_AGE_SECONDS` (0: it asks every time, with the ETag).
   */
  readonly maxAgeSeconds?: number;
  /**
   * The answer is the same for every caller: one entry for all of them, `Cache-Control: public`.
   * A call of a tenant shares it within its tenant only, and its answer is `private`.
   * Off by default: each caller (its user, else its client, else its session) has entries of its
   * own and the answer is `private`; a call without any of them is not cached, since nothing says
   * that two such callers may see the same answer.
   */
  readonly isShared?: boolean;
  /**
   * Request headers the answer depends on, beside `Accept` and `Accept-Language`: each value gets
   * an entry of its own, and the answer names them in `Vary`.
   */
  readonly vary?: readonly string[];
}

/** Reads the tenant of a call, for the scope of its entries; `undefined` without one. */
export type ResponseCacheTenantReader = (ctx: HandlerContext) => string | undefined;

/**
 * The response cache of routes (`@CacheResponse`, cache-7): the answer of a GET is kept for its
 * route, its parameters, its query, the headers it varies by and the caller's isolation (the
 * tenant, and the caller unless it is shared); a later call of the same scope gets it from the
 * store without running the handler. Every answer carries an `ETag`, so a client that sends it
 * back in `If-None-Match` gets a 304 without a body, and `Cache-Control` says how long it may use
 * it. The store is a connection of `@leyyo/cache` or any `ResponseCacheStore`; without one each
 * pod keeps its answers in memory.
 */
export interface ResponseCache {
  /** The settings: `CALLER_CACHE_*`, with those given in code on top. */
  readonly settings: CallerSettings<CallerCacheConfig>;
  /**
   * Sets the store of the answers: a connection of `@leyyo/cache`
   * (`responseCache.use(cache.get('main'))`), so every pod shares them; `undefined` goes back to
   * the memory store of this process.
   */
  use(store: ResponseCacheStore | undefined): void;
  /**
   * Sets how the tenant of a call is read instead of `caller.tenantId`, the one of the verified
   * identity: `responseCache.useTenant(() => tenantContext.id)`. The answers of two tenants never meet; a
   * call without a tenant shares the scope of the other calls without one.
   */
  useTenant(reader: ResponseCacheTenantReader): void;
  /**
   * The work of `@CacheResponse` around a handler call (`call`): answers from the store, or runs
   * the call and keeps its answer. Calls other than an HTTP GET, and calls without a user, client or
   * session on a route that is not `isShared`, run as they are. A store
   * that fails is logged and the call runs; the cache never refuses a call.
   */
  handle(
    ctx: HandlerContext,
    options: CacheResponseOptions,
    call: () => Promise<unknown>,
  ): Promise<unknown>;
  /** Only for tests: forgets the store, the tenant reader and the calls in flight. */
  $testReset(): void;
}

/** A kept answer: the stored answer, its entity tag and when it was kept (epoch milliseconds). */
interface CacheEntry {
  readonly etag: string;
  readonly storedAt: number;
  readonly answer: StoredAnswer & { readonly kind: 'result' };
}

/** The headers an answer always varies by: its media type and its language. */
const ALWAYS_VARY: readonly string[] = ['accept', 'accept-language'];

/** The prefix of the keys in the store. */
const KEY_PREFIX = 'caller-cache:answer:';

const log = logger.named(FQN.of('ResponseCache'));

/** The codec of the kept answers; their personal fields are sealed for this purpose. */
const answerCodec = answerCodecs.of('leyyo.caller.cache');

/** Whether a value is a stream of the handler (an async iterable that is not a list). */
const isStream = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Symbol.asyncIterator in value;

class ResponseCacheImpl implements ResponseCache {
  readonly settings = new CallerSettings(CallerCacheConfig);
  private _store: ResponseCacheStore | undefined;
  private _memory: MemoryResponseStore | undefined;
  private _tenant: ResponseCacheTenantReader = () => caller.tenantId;
  /** The calls running for a key in this process: a second call of the key waits for the first. */
  private readonly _inFlight = new Map<string, Promise<CacheEntry | undefined>>();

  constructor() {
    testResets.register('leyyo.caller.ResponseCache', () => {
      this.$testReset();
    });
  }

  use(store: ResponseCacheStore | undefined): void {
    this._store = store;
  }

  useTenant(reader: ResponseCacheTenantReader): void {
    this._tenant = reader;
  }

  async handle(
    ctx: HandlerContext,
    options: CacheResponseOptions,
    call: () => Promise<unknown>,
  ): Promise<unknown> {
    const settings = this.settings.current;
    const request = ctx.find(HTTP_REQUEST);
    const control = ctx.find(HTTP_RESPONSE);
    if (
      settings === undefined ||
      request === undefined ||
      control === undefined ||
      request.method !== 'GET'
    ) {
      return call();
    }
    const directives = this._directivesOf(request.headers['cache-control']);
    // `no-store`: the client asks that nothing of this exchange is kept.
    if (directives.has('no-store')) {
      return call();
    }
    const route = `${getFqn(ctx.host) ?? ctx.host.name}#${ctx.member}`;
    const who = options.isShared === true ? '' : this._callerOf();
    if (who === undefined) {
      developerWarnings.warn(
        'leyyo.caller.cache.anonymous',
        `An answer of ${route} was not cached: nothing says who called`,
        {
          route,
          hint: 'The route is not shared, and the call had no caller.userId, caller.clientId or caller.sessionId. One entry for all such calls would give the answer of one caller to another (an API key the handler reads itself).',
          fix: 'When the answer is the same for everybody, say so: @CacheResponse({ isShared: true }). Else run the middleware that writes the caller (a JWT check, @CallerFromSession()) before the route.',
        },
      );
      return call();
    }
    const vary = this._varyOf(options);
    const tenant = this._tenant(ctx) ?? '';
    const key = this._keyOf([tenant, who, route], vary, request);
    const ttlMs = options.ttlMs ?? settings.ttlMs;
    const marks = {
      'Cache-Control': this._cacheControlOf(
        options.isShared === true && tenant === '',
        options,
        settings,
      ),
      Vary: vary.map((n) => this._headerName(n)).join(', '),
    };
    const store = this._storeOf(settings);
    // `no-cache`: the client asks for a fresh answer; it runs and is kept again.
    const found = directives.has('no-cache') ? undefined : await this._read(store, key);
    if (found !== undefined) {
      return this._answer(
        control,
        request.headers['if-none-match'],
        found,
        marks,
        `${settings.cacheName}; hit`,
      );
    }
    const running = this._inFlight.get(key);
    if (running !== undefined) {
      const shared = await running;
      if (shared !== undefined) {
        return this._answer(
          control,
          request.headers['if-none-match'],
          shared,
          marks,
          `${settings.cacheName}; hit`,
        );
      }
      return call();
    }
    let settle: (entry: CacheEntry | undefined) => void = () => undefined;
    this._inFlight.set(
      key,
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    let entry: CacheEntry | undefined;
    try {
      const captured = this._capture(ctx, control);
      const result = await call();
      entry = this._entryOf(ctx, result, captured.answer(), settings.keptHeaders, {
        isShared: options.isShared === true,
        vary,
      });
      if (entry === undefined) {
        return result;
      }
      await this._write(store, key, entry, ttlMs);
      for (const [name, value] of Object.entries({ ...marks, ETag: entry.etag })) {
        control.setHeader(name, value);
      }
      control.setHeader('Cache-Status', `${settings.cacheName}; fwd=miss; stored`);
      if (this._isFresh(request.headers['if-none-match'], entry.etag)) {
        // The value still goes through the route's output checks; the server sends no body with
        // a 304.
        control.setStatus(304);
      }
      return result;
    } finally {
      this._inFlight.delete(key);
      settle(entry);
    }
  }

  $testReset(): void {
    this._store = undefined;
    this._memory = undefined;
    this._tenant = () => caller.tenantId;
    this._inFlight.clear();
  }

  /** The store set with `use`, else the memory store of this process (made once). */
  private _storeOf(settings: Readonly<CallerCacheConfig>): ResponseCacheStore {
    if (this._store !== undefined) {
      return this._store;
    }
    this._memory ??= memoryResponseStore({ maxEntries: settings.maxEntries });
    return this._memory;
  }

  /** The entry of a key, `undefined` when it is missing, unreadable or the store fails. */
  private async _read(store: ResponseCacheStore, key: string): Promise<CacheEntry | undefined> {
    let text: string | undefined;
    try {
      text = await store.get(key);
    } catch (e) {
      log.warn('the response cache could not be read; the call runs', { error: e });
      return undefined;
    }
    if (text === undefined) {
      return undefined;
    }
    try {
      return JSON.parse(text) as CacheEntry;
    } catch {
      log.warn('an entry of the response cache is not JSON; the call runs');
      return undefined;
    }
  }

  /** Keeps an entry; a store that fails is logged, the answer goes out as it is. */
  private async _write(
    store: ResponseCacheStore,
    key: string,
    entry: CacheEntry,
    ttlMs: number,
  ): Promise<void> {
    try {
      await store.set(key, JSON.stringify(entry), Math.max(1, Math.ceil(ttlMs / 1000)));
    } catch (e) {
      log.warn('the response cache could not be written; the answer is not kept', { error: e });
    }
  }

  /**
   * The entry of a handler's answer, or `undefined` when it is not kept: a stream, a status other
   * than 200, an answer that set a cookie, one whose own `Cache-Control` or `Vary` rules it out, or
   * one whose personal fields cannot be sealed.
   */
  private _entryOf(
    ctx: HandlerContext,
    result: unknown,
    captured: CapturedAnswer & { readonly hasCookie: boolean },
    kept: readonly string[],
    scope: { readonly isShared: boolean; readonly vary: readonly string[] },
  ): CacheEntry | undefined {
    if (
      isStream(result) ||
      captured.hasCookie ||
      (captured.status ?? 200) !== 200 ||
      !this._mayKeep(captured.headers, scope)
    ) {
      return undefined;
    }
    let answer: StoredAnswer;
    try {
      answer = answerCodec.ofResult(result, captured, kept, ctx);
    } catch (e) {
      log.error('a cached answer could not be stored; it goes out without the cache', e);
      return undefined;
    }
    if (answer.kind !== 'result') {
      return undefined;
    }
    const etag = `W/"${createHash('sha256').update(JSON.stringify(answer)).digest('base64url').slice(0, 27)}"`;
    return { etag, storedAt: Date.now(), answer };
  }

  /**
   * Whether the headers the handler set let the answer be kept: not with `no-store` or `no-cache`,
   * not `private` for a shared entry, and not with a `Vary` that names a header outside the key.
   * @see RFC 9111 3, 4.1
   */
  private _mayKeep(
    headers: Readonly<Record<string, string>>,
    scope: { readonly isShared: boolean; readonly vary: readonly string[] },
  ): boolean {
    const valueOf = (name: string): string | undefined =>
      Object.entries(headers).findLast(([n]) => n.toLowerCase() === name)?.[1];
    const directives = this._directivesOf(valueOf('cache-control'));
    if (
      directives.has('no-store') ||
      directives.has('no-cache') ||
      (scope.isShared && directives.has('private'))
    ) {
      return false;
    }
    return [...this._directivesOf(valueOf('vary'))].every((n) => scope.vary.includes(n));
  }

  /** Answers a kept entry: a 304 when the client has it, else its status, headers and body. */
  private _answer(
    control: HttpResponseControl,
    ifNoneMatch: string | undefined,
    entry: CacheEntry,
    marks: Readonly<Record<string, string>>,
    status: string,
  ): unknown {
    const age = Math.max(0, Math.floor((Date.now() - entry.storedAt) / 1000));
    const headers = { ...marks, ETag: entry.etag, Age: String(age), 'Cache-Status': status };
    const answer = entry.answer;
    // A 304 answers the value too: it still goes through the route's output checks, and the
    // server sends no body with it.
    const isFresh = this._isFresh(ifNoneMatch, entry.etag);
    if (isFresh) {
      control.setStatus(304);
    } else if (answer.status !== undefined) {
      control.setStatus(answer.status);
    }
    if (answer.contentType !== undefined) {
      control.setContentType(answer.contentType);
    }
    for (const [name, value] of Object.entries({ ...answer.headers, ...headers })) {
      control.setHeader(name, value);
    }
    return answerCodec.resultOf(answer);
  }

  /**
   * Whether `If-None-Match` names `etag` (or is `*`), by the weak comparison of RFC 9110.
   * @see RFC 9110 13.1.2
   */
  private _isFresh(ifNoneMatch: string | undefined, etag: string): boolean {
    if (ifNoneMatch === undefined) {
      return false;
    }
    const opaque = (tag: string): string => tag.trim().replace(/^W\//, '');
    return (
      ifNoneMatch.trim() === '*' || ifNoneMatch.split(',').some((m) => opaque(m) === opaque(etag))
    );
  }

  /**
   * `Cache-Control` of a kept answer: `private` unless it is shared by every caller of every tenant
   * (a proxy knows no tenant, so it never keeps an answer of one), with its `max-age`; 0 adds
   * `no-cache`, so the client asks again with the ETag every time.
   * @see RFC 9111 5.2.2
   */
  private _cacheControlOf(
    isPublic: boolean,
    options: CacheResponseOptions,
    settings: Readonly<CallerCacheConfig>,
  ): string {
    const maxAge = options.maxAgeSeconds ?? settings.maxAgeSeconds;
    const scope = isPublic ? 'public' : 'private';
    return maxAge > 0 ? `${scope}, max-age=${String(maxAge)}` : `${scope}, no-cache`;
  }

  /** The directives of a `Cache-Control` (or the names of a `Vary`), in lower case. */
  private _directivesOf(header: string | undefined): Set<string> {
    return new Set(
      (header ?? '')
        .split(',')
        .map((d) => d.trim().split('=')[0]?.toLowerCase() ?? '')
        .filter((d) => d !== ''),
    );
  }

  /** The request headers an answer varies by, in lower case, without repeats. */
  private _varyOf(options: CacheResponseOptions): readonly string[] {
    return [...new Set([...ALWAYS_VARY, ...(options.vary ?? []).map((n) => n.toLowerCase())])];
  }

  /** A header name in its usual form: `accept-language` -> `Accept-Language`. */
  private _headerName(name: string): string {
    return name.replace(
      /(^|-)([a-z])/g,
      (_all, dash: string, letter: string) => dash + letter.toUpperCase(),
    );
  }

  /** The caller of the call: its user, else its client, else its session; `undefined` for none. */
  private _callerOf(): string | undefined {
    return caller.userId !== undefined
      ? `user:${caller.userId}`
      : caller.clientId !== undefined
        ? `client:${caller.clientId}`
        : caller.sessionId !== undefined
          ? `session:${caller.sessionId}`
          : undefined;
  }

  /**
   * The key of an answer: SHA-256 of the tenant, the caller (empty when the route is shared), the
   * route, its parameters, its query (keys sorted)
   * and the values of the headers it varies by. A HEAD shares the entry of its GET.
   */
  private _keyOf(
    [tenant, who, route]: readonly [tenant: string, who: string, route: string],
    vary: readonly string[],
    request: {
      readonly params: Readonly<Record<string, string>>;
      readonly query: Readonly<Record<string, string | readonly string[]>>;
      readonly headers: Readonly<Record<string, string>>;
    },
  ): string {
    const sorted = (record: Readonly<Record<string, unknown>>): unknown[] =>
      Object.keys(record)
        .sort()
        .map((k) => [k, record[k]]);
    const headers = vary.map((n) => request.headers[n] ?? null);
    const text = JSON.stringify([
      tenant,
      who,
      route,
      sorted(request.params),
      sorted(request.query),
      headers,
    ]);
    return KEY_PREFIX + createHash('sha256').update(text).digest('hex');
  }

  /**
   * Wraps the answer of the call, so what the handler sets on it is seen: its status, headers,
   * media type, and whether it set a cookie (such an answer is never kept).
   */
  private _capture(
    ctx: HandlerContext,
    control: HttpResponseControl,
  ): { answer(): CapturedAnswer & { readonly hasCookie: boolean } } {
    let status: number | undefined;
    let contentType: string | undefined;
    let hasCookie = false;
    const headers: Record<string, string> = {};
    const wrapped = answerControls.wrap<HttpResponseControl>(control, {
      setStatus: (value) => {
        status = value;
        control.setStatus(value);
      },
      setHeader: (name, value) => {
        headers[name] = value;
        if (name.toLowerCase() === 'set-cookie') {
          hasCookie = true;
        }
        control.setHeader(name, value);
      },
      setContentType: (type) => {
        contentType = type;
        control.setContentType(type);
      },
      setCookie: (name, value, cookieOptions) => {
        hasCookie = true;
        control.setCookie(name, value, cookieOptions);
      },
    });
    ctx.setLocal(HTTP_RESPONSE, wrapped);
    return { answer: () => ({ status, headers: { ...headers }, contentType, hasCookie }) };
  }
}

/** The response cache of routes: `responseCache.use(cache.get('main'))`. */
export const responseCache: ResponseCache = new ResponseCacheImpl();
