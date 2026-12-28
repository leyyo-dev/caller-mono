import { BadRequestError, ErrorDef } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** A route that requires an idempotency key (`@Idempotent({ required: true })`) got none. 400. */
@ErrorDef(FQN, { message: 'The {{header}} header is required' })
export class IdempotencyKeyMissingError extends BadRequestError {}
