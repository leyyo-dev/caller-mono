import { ConflictError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The first call with the idempotency key ended without a kept answer: its answer could not be
 * stored, or, on a route with `keepServerErrors`, its pod died or the store was away when it
 * finished. Its work is or may be done, so it is not run again. The caller looks the outcome up; waiting does not help. 409.
 */
@ErrorDef(FQN, { message: 'How the first request with this idempotency key ended is not known' })
export class IdempotencyOutcomeUnknownError extends ConflictError {}
