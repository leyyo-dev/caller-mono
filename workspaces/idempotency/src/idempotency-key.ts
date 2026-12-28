import { defineValidator } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';

/** The FQN of the format, as a type name: `@Field('leyyo.caller.IdempotencyKey')`. */
export const IDEMPOTENCY_KEY_TYPE = FQN.of('IdempotencyKey');

/** Printable ASCII: what a key may hold (an sf-string of RFC 8941). */
export const PRINTABLE = /^[\x20-\x7e]+$/;

/**
 * The format of an idempotency key in a payload: one or more printable ASCII characters. A field
 * of this format carries the key of a call that has no `Idempotency-Key` header, e.g. a queue job
 * or a broker message whose producer writes the key into its data; `@Idempotent` reads it from the
 * handler's input when no header came. Its longest length is `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH`,
 * checked there like the header's. Three forms mark the field, one mark read by `@Idempotent`:
 * - the format type: `@Field('leyyo.caller.IdempotencyKey') requestId!: string`;
 * - the validator on a field of another type: `@Field('string') @IdempotencyKey() requestId!: string`;
 * - in an interface, the format type `IdempotencyKey` of `@leyyo/rule-types`:
 *   `interface SendReceipt { requestId: IdempotencyKey }`, read from its record (`leyyo extract`).
 */
export const IdempotencyKey = defineValidator({
  fqn: IDEMPOTENCY_KEY_TYPE,
  primitive: 'string',
  message: 'Must be an idempotency key: printable ASCII characters',
  check: (value) => (typeof value === 'string' && PRINTABLE.test(value) ? undefined : {}),
  properties: { 'json-schema': () => ({ pattern: '^[\\x20-\\x7e]+$' }) },
});
