import { defineValidator } from '@leyyo/core';

/** The FQN of the format, as a type name: `@Field('leyyo.caller.IdempotencyKey')`. */
export const IDEMPOTENCY_KEY_TYPE = 'leyyo.caller.IdempotencyKey';

/** Printable ASCII: what a key may hold (an sf-string of RFC 8941). */
export const PRINTABLE = /^[\x20-\x7e]+$/;

/**
 * The format of an idempotency key in a payload: one or more printable ASCII characters. A field
 * of this type carries the key of a call that has no `Idempotency-Key` header, e.g. a queue job
 * or a broker message whose producer writes the key into its data:
 * `@Field('leyyo.caller.IdempotencyKey') requestId!: string`. `@Idempotent` reads it from the
 * handler's input when no header came; its longest length is `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH`,
 * checked there like the header's.
 */
export const IdempotencyKey = defineValidator({
  fqn: IDEMPOTENCY_KEY_TYPE,
  primitive: 'string',
  message: 'Must be an idempotency key: printable ASCII characters',
  check: (value) => (typeof value === 'string' && PRINTABLE.test(value) ? undefined : {}),
  properties: { 'json-schema': () => ({ pattern: '^[\\x20-\\x7e]+$' }) },
});
