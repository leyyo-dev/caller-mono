// What the tests of every caller package share: a config source, a call through a middleware
// in the context a transport gives it, and the guard tests. Only test files import this file.
import { describe, expect, it, vi } from 'vitest';
import {
  asl,
  CALL_REQUEST,
  DeveloperError,
  HandlerContext,
  packageGuard,
  registry,
  type ConfigSource,
  type DecoratorFactory,
  type MiddlewareDef,
} from '@leyyo/core';
import { HTTP_REQUEST, HTTP_RESPONSE, type CookieOptions, type HttpRequest } from '@leyyo/server';
import { caller } from '@leyyo/caller';

/** A config source of `values`. */
export function source(values: Record<string, string>): ConfigSource {
  return { name: 'test', keys: () => Object.keys(values), get: (key) => values[key] };
}

/** A `GET /` request without anything, with `given` over it. */
function httpRequest(given: Partial<HttpRequest> = {}): HttpRequest {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: {},
    body: undefined,
    files: {},
    ...given,
  };
}

/** A cookie the middleware set on the answer. */
export interface SetCookie {
  readonly name: string;
  readonly value: string;
  readonly options: CookieOptions | undefined;
}

/** What the middleware wrote on the answer of the call. */
export interface CallAnswer {
  readonly headers: Record<string, string>;
  readonly cookies: SetCookie[];
}

/** The handler a test call stands for. */
class Probe {
  probe(): void {
    // Nothing: the tests call the middleware, not the handler.
  }
}

/** A handler context of a call of `kind` with nothing set: no request, no answer. */
export function handlerContext(kind = 'http'): HandlerContext {
  return new HandlerContext({ context: kind, host: Probe, member: 'probe', raw: undefined });
}

/**
 * Runs `work` in a call of `kind` (`http` by default) with the handler context a transport gives:
 * the caller's request (`CALL_REQUEST`) and, for `http`, the HTTP request and an answer that keeps
 * the headers and cookies set. `request` is `undefined` for a call without a caller's request.
 * Like a transport, it keeps them in the handler context only (`setLocal`).
 */
export async function inCall<T>(
  request: Partial<HttpRequest> | undefined,
  work: (ctx: HandlerContext, answer: CallAnswer) => Promise<T> | T,
  kind = 'http',
): Promise<{ result: T; answer: CallAnswer }> {
  const answer: CallAnswer = { headers: {}, cookies: [] };
  const result = await asl.run(kind, async () => {
    const ctx = handlerContext(kind);
    if (request !== undefined) {
      const full = httpRequest(request);
      ctx.setLocal(CALL_REQUEST, full);
      if (kind === 'http') {
        ctx.setLocal(HTTP_REQUEST, full);
      }
    }
    if (kind === 'http') {
      ctx.setLocal(HTTP_RESPONSE, {
        setStatus: () => undefined,
        setHeader: (name, value) => {
          answer.headers[name] = value;
        },
        setContentType: () => undefined,
        setCookie: (name, value, options) => {
          answer.cookies.push({ name, value, options });
        },
      });
    }
    return work(ctx, answer);
  });
  return { result, answer };
}

/** The caller fields set in the current call, by name. */
function callerFields(): Record<string, unknown> {
  const values = caller as unknown as Record<string, unknown>;
  return Object.fromEntries(
    caller.fields
      .map((f): [string, unknown] => [f.name, values[f.name]])
      .filter(([, value]) => value !== undefined),
  );
}

/** Runs a caller enricher in an HTTP call; gives the caller fields it set and the answer headers. */
export async function enrich(
  middleware: DecoratorFactory<MiddlewareDef<undefined, 'enricher'>>,
  given: Partial<HttpRequest>,
): Promise<{ fields: Record<string, unknown>; answer: Record<string, string> }> {
  const { result, answer } = await inCall(given, async (ctx) => {
    await registry.get(middleware).invoke(ctx, undefined);
    return callerFields();
  });
  return { fields: result, answer: answer.headers };
}

/** Runs a caller check in an HTTP call; gives its answer or the error it threw, and the answer headers. */
export async function runCheck(
  middleware: DecoratorFactory<MiddlewareDef<undefined, 'check'>>,
  given: Partial<HttpRequest> | undefined,
): Promise<{ result: unknown; answer: Record<string, string> }> {
  const { result, answer } = await inCall(given, (ctx) =>
    registry
      .get(middleware)
      .invoke(ctx, undefined)
      .catch((e: unknown) => e),
  );
  return { result, answer: answer.headers };
}

/**
 * The guard tests of a package (`src/guard.ts`, the first import of its entry point), as the
 * suite `[file.1]`: it is registered under its shared symbol, and loading a second copy fails
 * with `leyyo.core.package.duplicate`. `resets` are the packages forgotten before loading again.
 */
export function guardSuite(
  file: number,
  packageName: string,
  load: () => Promise<unknown>,
  resets: readonly string[],
): void {
  const id = String(file);
  describe(`[${id}.1] one copy per process`, () => {
    it(`[${id}.1.1] the key is set on globalThis under the shared symbol`, async () => {
      await load();
      expect((globalThis as Record<symbol, unknown>)[Symbol.for(`${packageName}/registry`)]).toBe(
        true,
      );
      expect(packageGuard.has(packageName)).toBe(true);
    });

    it(`[${id}.1.2] importing the package again throws a duplicate-package error with its name`, async () => {
      await load();
      vi.resetModules();
      for (const name of resets) {
        packageGuard.$testReset(name);
      }
      const error = await load().then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(DeveloperError);
      expect((error as DeveloperError).code).toBe('leyyo.core.package.duplicate');
      expect((error as DeveloperError).params['packageName']).toBe(packageName);
    });
  });
}
