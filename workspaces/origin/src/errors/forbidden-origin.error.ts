import { ErrorDef, ForbiddenError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The call comes from a host of `CALLER_ORIGIN_FORBIDDEN` (by `Origin`, else `Referer`); 403.
 * Params: `host`.
 */
@ErrorDef(FQN, {
  message: 'Calls from {{host}} are not allowed',
})
export class ForbiddenOriginError extends ForbiddenError {}
