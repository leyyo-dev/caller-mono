import { ErrorDef, UnprocessableContentError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The idempotency key was used before with another body or other route parameters: a key stands
 * for one request. 422.
 */
@ErrorDef(FQN, { message: 'The idempotency key was used with another request' })
export class IdempotencyKeyReusedError extends UnprocessableContentError {}
