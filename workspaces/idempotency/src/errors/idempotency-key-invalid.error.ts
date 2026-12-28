import { BadRequestError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The idempotency key is empty, longer than `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH`, or holds
 * characters other than printable ASCII. 400.
 */
@ErrorDef(FQN, { message: 'The {{header}} header is not a valid idempotency key' })
export class IdempotencyKeyInvalidError extends BadRequestError {}
