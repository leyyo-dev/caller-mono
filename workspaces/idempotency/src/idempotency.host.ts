import { Injectable, OnVerify, registry } from '@leyyo/core';
import { idempotency } from './idempotency.ts';
import { Idempotent } from './interceptor.ts';

/**
 * Checks the setup of `@Idempotent` at the start, so a mistake fails the start instead of the
 * first call with a key: when a route or controller uses `@Idempotent`, the store `main` is made
 * in memory where none is attached, and every memory store is checked against the environment (a
 * developer warning in `development` and `test`, refused elsewhere without a reason). Runs as a
 * verify hook (`@OnVerify` of `@leyyo/core`), after every ready hook, so a store attached in an
 * `@OnReady` hook counts. Joins the application when the package is imported; never call it
 * yourself.
 */
@Injectable()
export class IdempotencyHost {
  /**
   * Checks the stores when the idempotent routes and handlers exist (`idempotency.verify()`).
   * @throws {DeveloperError} `leyyo.caller.idempotency.memory-refused`.
   */
  @OnVerify()
  check(): void {
    if (registry.classesBy(Idempotent).length === 0) {
      return;
    }
    idempotency.verify();
  }
}
