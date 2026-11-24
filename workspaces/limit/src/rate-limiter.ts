import { logger, testResets, TooManyRequestsError, type HandlerContext } from '@leyyo/core';
import { caller, CallerSettings } from '@leyyo/caller';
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

const log = logger.named('leyyo.caller.RateLimiter');

/** The caller of the calls that cannot be told apart, with `anonymous: 'shared'`. */
const ANONYMOUS = 'anonymous';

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
   * (`undefined`) follows `anonymous`.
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

/** A Redis client the counters are kept in: ioredis, or node-redis with `isNodeRedis`. */
export interface RateLimitRedis {
  readonly client: unknown;
  /** The client is of the `redis` package (node-redis), not ioredis. */
  readonly isNodeRedis?: boolean;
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
   * Counts a call of `ctx` against `options` (and the settings): writes the `RateLimit-*` headers,
   * waits when the call is over `delayAfter`. Without `options` it counts in the bucket `app`,
   * with them in the route's own unless `bucket` names one.
   * @throws {TooManyRequestsError} over the limit, with `Retry-After`; `{ retryAfterSeconds }`.
   */
  consume(ctx: HandlerContext, options?: RateLimitOptions): Promise<void>;
  /** The calls let through uncounted because their caller could not be told apart. */
  readonly skipped: number;
  /** Forgets the counters and the Redis client. Only for tests. */
  $testReset(): void;
}

class RateLimiterImpl implements RateLimiter {
  readonly settings = new CallerSettings(CallerLimitConfig);
  private readonly _limiters = new Map<string, CallLimiter>();
  private _redis: RateLimitRedis | undefined;
  private _skipped = 0;
  private _skippedSinceWarn = 0;
  private _warnedAt: number | undefined;

  get skipped(): number {
    return this._skipped;
  }

  useRedis(redis: RateLimitRedis): void {
    this._redis = redis;
    this._limiters.clear();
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
      this._callerOf(ctx, by) ??
      this._anonymousOf(by, options.anonymous ?? settings.anonymous, bucket);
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
      if (settings.hasHeaders) {
        this._headers(ctx, points, e);
      }
      throw new TooManyRequestsError({ retryAfterSeconds });
    }
    if (settings.hasHeaders) {
      this._headers(ctx, points, state);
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
    by: RateLimitBy,
    anonymous: RateLimitAnonymous,
    bucket: string,
  ): string | undefined {
    if (anonymous === 'shared') {
      return ANONYMOUS;
    }
    if (anonymous === 'by-ip' && by !== 'ip') {
      const ip = caller.ip;
      if (ip !== undefined) {
        // Prefixed, so an IP never meets a user, client or session id of the same text.
        return `ip:${ip}`;
      }
    }
    this._skip(bucket, by);
    return undefined;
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

  private _callerOf(ctx: HandlerContext, by: RateLimitBy): string | undefined {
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
      case 'ip':
        return caller.ip;
    }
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
            useRedisPackage: redis.isNodeRedis === true,
            insuranceLimiter: fallback,
          }),
          fallback,
        };
      }
      this._limiters.set(key, limiter);
    }
    return limiter;
  }

  private _headers(ctx: HandlerContext, points: number, state: RateLimiterRes): void {
    const control = ctx.find(HTTP_RESPONSE);
    control?.setHeader('RateLimit-Limit', String(points));
    control?.setHeader('RateLimit-Remaining', String(Math.max(0, state.remainingPoints)));
    control?.setHeader('RateLimit-Reset', String(Math.ceil(state.msBeforeNext / 1000)));
  }
}

/** The rate limiter of the caller middleware: `rateLimiter.useRedis({ client })`. */
export const rateLimiter: RateLimiter = new RateLimiterImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.caller.rate-limiter', () => {
  rateLimiter.$testReset();
});
