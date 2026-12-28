import { ConflictError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The first call with the idempotency key is still running; the answer carries `Retry-After`
 * (`retryAfterSeconds` in the params). 409.
 */
@ErrorDef(FQN, { message: 'A request with this idempotency key is still running' })
export class IdempotencyKeyRunningError extends ConflictError {}
