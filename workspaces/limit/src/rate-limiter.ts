import {
  CALL_REQUEST,
  DeveloperError,
  errorHeaders,
  logger,
  testResets,
  TooManyRequestsError,
  type HandlerContext,
} from '@leyyo/core';
import { caller, CallerSettings, ipAddress } from '@leyyo/caller';
import { httpAnswerHeaders } from '@leyyo/common-http';
import { HTTP_RESPONSE } from '@leyyo/server';
import {
  RateLimiterMemory,
  RateLimiterRedis,
  RateLimiterRes,
  type RateLimiterAbstract,
} from 'rate-limiter-flexible';
import { CallerLimitConfig } from './config/limit.config.ts';
import type { RateLimitAnonymous } from './rate-limit-anonymous.ts';
import type { RateLimitField } from './rate-limit-field.ts';
import type { RateLimitRedisLibrary } from './rate-limit-redis-library.ts';
import { FQN } from './leyyo/namespace.ts';

const log = logger.named(FQN.of('RateLimiter'));

/** The caller of the calls that cannot be told apart, with `anonymous: 'shared'`. */
const ANONYMOUS = 'anonymous';

/** The name of a route's own bucket in the headers: its class and method stay inside the service. */
const ROUTE_POLICY = 'route';

/** What one limiter of a call said, by policy name: `RateLimit-Policy` and `RateLimit` items. */
interface PolicyState {
  readonly policy: string;
  readonly limit: string;
}

/** The calls let through uncounted are warned about at most this often. */
const SKIP_WARN_INTERVAL_MS = 60_000;

/** The counter of a bucket, and with Redis the counter of the instance it falls back to. */
interface CallLimiter {
  readonly main: RateLimiterAbstract;
  readonly fallback?: RateLimiterAbstract;
}

/** Who counts as one caller: a field of `caller`, or a function of the call. */
export type RateLimitBy = RateLimitField | ((ctx: HandlerContext) => string | undefined);

/** The limits of a route (`@RateLimit({ ... })`); what it leaves out comes from the settings. */
export interface RateLimitOptions {
  /** Calls a caller may make in a window. */
  readonly points?: number;
  /** The window in milliseconds. */
  readonly windowMs?: number;
  /**
   * Who counts as one caller; the settings' `by` when missing. A call whose caller is not known
   * (`undefined`) follows `anonymous`. `ip` counts an IPv6 address by its prefix
   * (`CALLER_LIMIT_IPV6_PREFIX`); `session` only a stored session (`@CallerSessionId()`).
   */
  readonly by?: RateLimitBy;
  /** A call whose caller is not known; the settings' `anonymous` (`by-ip`) when missing. */
  readonly anonymous?: RateLimitAnonymous;
  /**
   * The counter the route counts in: routes with the same bucket share their calls. The route's
   * own (its class and method) for `@RateLimit(...)`, with or without options; the limiter of
   * every call (`pipeline.use(registry.get(RateLimit))`) counts in `app`. A bucket keeps one
   * counter per window (`windowMs`).
   */
  readonly bucket?: string;
  /** Slowing down: calls after this many in a window wait `delayMs` more each. */
  readonly delayAfter?: number;
  readonly delayMs?: number;
}

/** A Redis client the counters are kept in, and the library it is of. */
export interface RateLimitRedis {
  readonly client: unknown;
  /**
   * The library of the client; `ioredis` when missing. `upstash` takes a `Redis` of
   * `@upstash/redis` (the `native` of a `CacheUpstash` of `@leyyo/cache-upstash`), for runtimes
   * without a socket (edge, serverless).
   */
  readonly library?: RateLimitRedisLibrary;
}

/** The client as rate-limiter-flexible takes it. */
interface StoreClient {
  readonly client: unknown;
  /** The client has the API of node-redis (`useRedisPackage` of rate-limiter-flexible). */
  readonly useRedisPackage: boolean;
}

/** What the counters need of an `@upstash/redis` client. */
interface UpstashEval {
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

/** Counts the calls of each caller and refuses or slows the ones over the limit. */
export interface RateLimiter {
  /** Settings in code, over `CALLER_LIMIT_*`. */
  readonly settings: CallerSettings<CallerLimitConfig>;
  /**
   * Keeps the counters in Redis, so every instance of the service counts together; in memory
   * (one instance) until it is called. When Redis fails, or does not answer in `redisTimeoutMs`,
   * the counters of the instance take over for that call.
   */
  useRedis(redis: RateLimitRedis): void;
  /**
   * Counts a call of `ctx` against `options` (and the settings): writes `RateLimit-Policy` and
   * `RateLimit` (`hasHeaders`), waits when the call is over `delayAfter`. Without `options` it counts in the bucket `app`,
   * with them in the route's own unless `bucket` names one.
   * @throws {TooManyRequestsError} over the limit, with `Retry-After`; `{ retryAfterSeconds }`.
   */
  consume(ctx: HandlerContext, options?: RateLimitOptions): Promise<void>;
  /** The calls let through uncounted because their caller could not be told apart. */
  readonly skipped: number;
  /** Forgets the counters and the Redis client. Only for tests. */
  $testReset(): void;
}

/** What happens to a call whose caller is not known. */
interface AnonymousRule {
  readonly anonymous: RateLimitAnonymous;
  readonly bucket: string;
  readonly ipv6Prefix: number;
}

class RateLimiterImpl implements RateLimiter {
  readonly settings = new CallerSettings(CallerLimitConfig);
  private readonly _limiters = new Map<string, CallLimiter>();
  /** The policies counted in each call so far, so two limiters of one call answer both. */
  private readonly _policies = new WeakMap<HandlerContext, Map<string, PolicyState>>();
  private _redis: StoreClient | undefined;
  private _skipped = 0;
  private _skippedSinceWarn = 0;
  private _warnedAt: number | undefined;

  get skipped(): number {
    return this._skipped;
  }

  useRedis(redis: RateLimitRedis): void {
    const library = redis.library ?? 'ioredis';
    this._redis =
      library === 'upstash'
        ? this._upstashOf(redis.client)
        : { client: redis.client, useRedisPackage: library === 'node-redis' };
    this._limiters.clear();
  }

  /**
   * An `@upstash/redis` client as the node-redis client the counters take: the counter of a call
   * is one `EVAL` (its windows are a second or longer), which node-redis sends as
   * `eval(script, { keys, arguments })`.
   * @throws {DeveloperError} `leyyo.caller.limit.not-upstash` for a client without `eval`.
   */
  private _upstashOf(client: unknown): StoreClient {
    if (
      typeof client !== 'object' ||
      client === null ||
      typeof (client as Partial<UpstashEval>).eval !== 'function'
    ) {
      throw new DeveloperError(
        'leyyo.caller.limit.not-upstash',
        'The client is no Upstash client',
        {
          hint: "useRedis({ client, library: 'upstash' }) takes a Redis of @upstash/redis, which runs a script as eval(script, keys, args).",
          fix: "Give new Redis({ url, token }) of @upstash/redis, or cache.get('<name>').native of a CacheUpstash; for ioredis or node-redis give library: 'ioredis' or 'node-redis'.",
        },
      );
    }
    const upstash = client as UpstashEval;
    return {
      useRedisPackage: true,
      client: {
        eval: (script: string, options: { keys: string[]; arguments: string[] }) =>
          upstash.eval(script, options.keys, options.arguments),
      },
    };
  }

  async consume(ctx: HandlerContext, given?: RateLimitOptions): Promise<void> {
    const options = given ?? {};
    const settings = this.settings.current;
    if (settings === undefined) {
      return;
    }
    const points = options.points ?? settings.points;
    const windowMs = options.windowMs ?? settings.windowMs;
    const bucket =
      options.bucket ?? (given === undefined ? 'app' : `${ctx.host.name}.${ctx.member}`);
    const by = options.by ?? settings.by;
    const who =
      this._callerOf(ctx, by, settings.ipv6Prefix) ??
      this._anonymousOf(ctx, by, {
        anonymous: options.anonymous ?? settings.anonymous,
        bucket,
        ipv6Prefix: settings.ipv6Prefix,
      });
    if (who === undefined) {
      return;
    }
    const limiter = this._limiterOf(bucket, points, windowMs);
    const control = ctx.find(HTTP_RESPONSE);
    let state: RateLimiterRes;
    try {
      state = await this._consume(limiter, who, bucket, settings.redisTimeoutMs);
    } catch (e) {
      if (!(e instanceof RateLimiterRes)) {
        throw e;
      }
      const retryAfterSeconds = Math.max(1, Math.ceil(e.msBeforeNext / 1000));
      control?.setHeader('Retry-After', String(retryAfterSeconds));
      const limits = settings.hasHeaders
        ? this._headers(ctx, this._policyOf(bucket, given), points, windowMs, e, true)
        : undefined;
      // On the error too: a transport without the answer's headers in its context (GraphQL over
      // HTTP) sends them from there.
      throw errorHeaders.set(new TooManyRequestsError({ retryAfterSeconds }), {
        'Retry-After': String(retryAfterSeconds),
        ...limits,
      });
    }
    if (settings.hasHeaders) {
      this._headers(ctx, this._policyOf(bucket, given), points, windowMs, state);
    }
    const delayAfter = options.delayAfter ?? settings.delayAfter;
    if (delayAfter !== undefined && state.consumedPoints > delayAfter) {
      const delayMs = options.delayMs ?? settings.delayMs;
      const wait = Math.min((state.consumedPoints - delayAfter) * delayMs, settings.maxDelayMs);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  $testReset(): void {
    this._limiters.clear();
    this._redis = undefined;
    this._skipped = 0;
    this._skippedSinceWarn = 0;
    this._warnedAt = undefined;
  }

  /**
   * The key of a call whose caller is not known, or `undefined` to let it through uncounted. One
   * counter for all of them would let one client use up the limit of every unknown caller (on a
   * platform without an IP, of everyone), so it is shared only when the settings ask for it.
   */
  private _anonymousOf(
    ctx: HandlerContext,
    by: RateLimitBy,
    { anonymous, bucket, ipv6Prefix }: AnonymousRule,
  ): string | undefined {
    if (anonymous === 'shared') {
      return ANONYMOUS;
    }
    if (anonymous === 'by-ip') {
      const ip = caller.ip;
      if (ip === undefined) {
        this._checkIpSource(ctx, by, bucket);
      } else if (by !== 'ip') {
        // Prefixed, so an IP never meets a user, client or session id of the same text.
        return `ip:${this._ipKey(ip, ipv6Prefix)}`;
      }
    }
    this._skip(bucket, by);
    return undefined;
  }

  /**
   * Refuses a call whose address the transport knows and nothing read: `@CallerIp` is missing, and
   * the limit would count nobody. The socket's address is not counted in its place: behind a proxy
   * it is the proxy's, so one client would use up the limit of everyone.
   * @throws {DeveloperError} `leyyo.caller.limit.no-ip-source`.
   */
  private _checkIpSource(ctx: HandlerContext, by: RateLimitBy, bucket: string): void {
    const peer = ctx.find(CALL_REQUEST)?.peer;
    if (peer === undefined || ipAddress.normalize(peer) === undefined) {
      return;
    }
    throw new DeveloperError(
      'leyyo.caller.limit.no-ip-source',
      `The rate limit ${bucket} counts by IP address and nothing reads the address of the caller`,
      {
        bucket,
        by: typeof by === 'function' ? 'function' : by,
        hint: 'caller.ip is written by @CallerIp of @leyyo/caller-ip, which runs before @RateLimit; without it every call would pass uncounted, also on a login route.',
        fix: "Add pipeline.use(registry.get(CallerIp)) before the limit, or @CallerIp() on the route; to let callers without an address pass uncounted on purpose, give anonymous: 'skip'.",
      },
    );
  }

  /** Counts a call let through uncounted; warns at most once a minute, with the count since. */
  private _skip(bucket: string, by: RateLimitBy): void {
    this._skipped++;
    this._skippedSinceWarn++;
    const now = Date.now();
    if (this._warnedAt !== undefined && now - this._warnedAt < SKIP_WARN_INTERVAL_MS) {
      return;
    }
    log.warn('rate limit skipped for callers that cannot be told apart', {
      bucket,
      by: typeof by === 'function' ? 'function' : by,
      skipped: this._skippedSinceWarn,
      hint: 'Put @CallerIp() before @RateLimit, count by another field, or set CALLER_LIMIT_ANONYMOUS=shared.',
    });
    this._warnedAt = now;
    this._skippedSinceWarn = 0;
  }

  private _callerOf(ctx: HandlerContext, by: RateLimitBy, ipv6Prefix: number): string | undefined {
    if (typeof by === 'function') {
      return by(ctx);
    }
    switch (by) {
      case 'user':
        return caller.userId;
      case 'client':
        return caller.clientId;
      case 'session':
        return caller.sessionId;
      case 'ip': {
        const ip = caller.ip;
        return ip === undefined ? undefined : this._ipKey(ip, ipv6Prefix);
      }
    }
  }

  /**
   * The key of an IP address: an IPv4 address as it is, an IPv6 address cut to its first
   * `prefix` bits (`2001:db8:0:7:0:0:0:0/64`), so a host that takes a new address of its subnet
   * per call stays one caller. The address is taken in the form of `ipAddress.normalize` of
   * `@leyyo/caller`, the one `caller.ip` has: an IPv6 address that carries an IPv4 address
   * (mapped `::ffff:192.0.2.1`, translated `::ffff:0:192.0.2.1`, compatible `::192.0.2.1`) is that
   * IPv4 address, so such callers never share the counter of their common prefix, also when
   * `caller.ip` was set by other code than `@CallerIp`.
   * @see RFC 4291 section 2.5.1
   */
  private _ipKey(ip: string, prefix: number): string {
    const plain = ipAddress.normalize(ip) ?? ip;
    const groups = ipAddress.toGroups(plain);
    if (groups === undefined) {
      return plain;
    }
    const masked = groups.map((g, index) => {
      const bits = Math.min(16, Math.max(0, prefix - index * 16));
      return bits === 0 ? 0 : g & ((0xffff << (16 - bits)) & 0xffff);
    });
    return `${masked.map((g) => g.toString(16)).join(':')}/${String(prefix)}`;
  }

  /**
   * Counts a call of `who`. A Redis counter that does not answer in `timeoutMs` is given up for
   * this call: the counter of the instance (the insurance limiter) counts it instead, so a Redis
   * that hangs never holds the calls. Rejects with a `RateLimiterRes` over the limit.
   */
  private async _consume(
    limiter: CallLimiter,
    who: string,
    bucket: string,
    timeoutMs: number,
  ): Promise<RateLimiterRes> {
    if (limiter.fallback === undefined || timeoutMs <= 0) {
      return limiter.main.consume(who);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timed-out'>((resolve) => {
      timer = setTimeout(() => {
        resolve('timed-out');
      }, timeoutMs);
    });
    try {
      const state = await Promise.race([limiter.main.consume(who), timedOut]);
      if (state !== 'timed-out') {
        return state;
      }
    } finally {
      clearTimeout(timer);
    }
    log.warn('rate limit counter in Redis timed out; the instance counts the call', {
      bucket,
      timeoutMs,
      hint: 'Redis did not answer in CALLER_LIMIT_REDIS_TIMEOUT_MS; check the Redis client and the server.',
    });
    return limiter.fallback.consume(who);
  }

  private _limiterOf(bucket: string, points: number, windowMs: number): CallLimiter {
    const key = `${bucket}|${String(points)}|${String(windowMs)}`;
    let limiter = this._limiters.get(key);
    if (limiter === undefined) {
      const options = {
        // The window is part of the key: counters of different windows never mix.
        keyPrefix: `caller-limit:${bucket}:${String(windowMs)}`,
        points,
        duration: Math.max(1, Math.ceil(windowMs / 1000)),
      };
      const redis = this._redis;
      if (redis === undefined) {
        limiter = { main: new RateLimiterMemory(options) };
      } else {
        const fallback = new RateLimiterMemory(options);
        limiter = {
          main: new RateLimiterRedis({
            ...options,
            storeClient: redis.client,
            useRedisPackage: redis.useRedisPackage,
            insuranceLimiter: fallback,
          }),
          fallback,
        };
      }
      this._limiters.set(key, limiter);
    }
    return limiter;
  }

  /**
   * The name of a bucket in the headers: `app` for the limiter of every call, the name a route
   * gave (`bucket`), else `route`, so the class and method of a route never leave the service.
   */
  private _policyOf(bucket: string, given: RateLimitOptions | undefined): string {
    return given === undefined || given.bucket !== undefined ? bucket : ROUTE_POLICY;
  }

  /**
   * Writes the standard headers of the call's limits, on every answer that was counted (the draft
   * leaves it to the server, 5.1; on every one, so a client sees the quota before it runs out and
   * tells "far from the limit" from "no limit"): `RateLimit-Policy: "app";q=100;w=60` (the quota
   * and the window in seconds) and `RateLimit: "app";a=99;w=42` (what is left and the seconds until
   * the window ends). Both are Structured Field lists; a call counted by two limiters (the app's
   * and its route's) lists both. No partition key (`pk`): it would be the caller's IP or user id.
   * A transport without `HTTP_RESPONSE` gets them through `httpAnswerHeaders` of
   * `@leyyo/common-http` when it opened them (GraphQL over HTTP, on every answer it counted).
   * A refused call has `a=0` and `Retry-After` no earlier than the end of the window (draft 5);
   * its headers are made also without the answer in the context (`isRefused`), for its error.
   * @see draft-ietf-httpapi-ratelimit-headers-12 2
   * @see draft-ietf-httpapi-ratelimit-headers-12 3
   * @see draft-ietf-httpapi-ratelimit-headers-12 5
   * @see RFC 9651 3.1
   */
  private _headers(
    ctx: HandlerContext,
    name: string,
    points: number,
    windowMs: number,
    state: RateLimiterRes,
    isRefused = false,
  ): Readonly<Record<string, string>> | undefined {
    const control = ctx.find(HTTP_RESPONSE);
    // A transport without `HTTP_RESPONSE` (GraphQL over HTTP) that opened the call's answer
    // headers sends them on an allowed answer too.
    const isBagged = control === undefined && httpAnswerHeaders.isOpen;
    if (control === undefined && !isRefused && !isBagged) {
      return undefined;
    }
    let policies = this._policies.get(ctx);
    if (policies === undefined) {
      policies = new Map();
      this._policies.set(ctx, policies);
    }
    const item = this._item(name);
    const window = Math.max(1, Math.ceil(windowMs / 1000));
    const available = Math.max(0, state.remainingPoints);
    const left = Math.max(0, Math.ceil(state.msBeforeNext / 1000));
    policies.set(name, {
      policy: `${item};q=${String(points)};w=${String(window)}`,
      limit: `${item};a=${String(available)};w=${String(left)}`,
    });
    const states = [...policies.values()];
    const headers = {
      'RateLimit-Policy': states.map((p) => p.policy).join(', '),
      RateLimit: states.map((p) => p.limit).join(', '),
    };
    control?.setHeader('RateLimit-Policy', headers['RateLimit-Policy']);
    control?.setHeader('RateLimit', headers.RateLimit);
    if (isBagged) {
      httpAnswerHeaders.set('RateLimit-Policy', headers['RateLimit-Policy']);
      httpAnswerHeaders.set('RateLimit', headers.RateLimit);
    }
    return headers;
  }

  /**
   * A policy name as a Structured Field String (`"app"`): printable ASCII, `\` and `"` escaped,
   * anything else dropped.
   * @see RFC 9651 3.3.3
   */
  private _item(name: string): string {
    const printable = name.replace(/[^\x20-\x7e]/g, '');
    return `"${printable.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
  }
}

/** The rate limiter of the caller middleware: `rateLimiter.useRedis({ client })`. */
export const rateLimiter: RateLimiter = new RateLimiterImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.caller.rate-limiter', () => {
  rateLimiter.$testReset();
});
