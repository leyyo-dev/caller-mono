import { deployment, DeveloperError, Injectable, logger, OnVerify, registry } from '@leyyo/core';
import { idempotency } from './idempotency.ts';
import { Idempotent } from './interceptor.ts';

const log = logger.named('leyyo.caller.IdempotencyHost');

/**
 * Checks the setup of `@Idempotent` at the start, so a mistake fails the start instead of the
 * first call with a key: a route or controller with `@Idempotent` and no store
 * (`idempotency.use(store)`) stops it; the memory store of the tests in production is warned about,
 * since it is lost on a restart and not shared by the pods. Runs as a verify hook (`@OnVerify` of
 * `@leyyo/core`), after every ready hook, so a store attached in an `@OnReady` hook counts. Joins
 * the application when the package is imported; never call it yourself.
 */
@Injectable()
export class IdempotencyHost {
  /**
   * Checks the store against the idempotent routes and handlers.
   * @throws {DeveloperError} `leyyo.caller.idempotency.no-store`.
   */
  @OnVerify()
  check(): void {
    const users = registry.classesBy(Idempotent);
    if (users.length === 0) {
      return;
    }
    const classes = users.map((c) => c.name);
    const store = idempotency.storeName;
    if (store === undefined) {
      throw new DeveloperError(
        'leyyo.caller.idempotency.no-store',
        `@Idempotent is used (${classes.join(', ')}), but idempotency has no store`,
        {
          classes,
          hint: 'The answers of idempotent routes are kept in a store the application attaches; without one every call with an Idempotency-Key would fail with 500.',
          fix: 'Attach a store at startup, before the start ends: idempotency.use(store).',
        },
      );
    }
    if (store === 'memory' && deployment.environment === 'production') {
      log.warn('the memory store of the tests keeps the idempotency keys in production', {
        classes,
        hint: 'A memory store is lost on a restart and not shared by the pods, so a retry that reaches another pod runs again.',
        fix: 'Attach a durable store: idempotency.use(store), e.g. recordsIdempotencyStore() of @leyyo/caller-idempotency-records.',
      });
    }
  }
}
