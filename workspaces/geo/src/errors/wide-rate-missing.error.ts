import { ErrorDef, ServiceUnavailableError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The rate source of the service gave no rate (or one that is not a positive number) for a shown
 * currency of a `money-wide` field, so the value cannot be saved now; 503. Params: `from`, `to`.
 */
@ErrorDef(FQN, {
  message: 'No exchange rate from {{from}} to {{to}}',
})
export class WideRateMissingError extends ServiceUnavailableError {}
