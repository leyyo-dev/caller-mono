import { ErrorDef, ForbiddenError } from '@leyyo/core';

/**
 * The call comes from a host of `CALLER_ORIGIN_FORBIDDEN` (by `Origin`, else `Referer`); 403.
 * Params: `host`.
 */
@ErrorDef({
  fqn: 'leyyo.caller.ForbiddenOriginError',
  message: 'Calls from {{host}} are not allowed',
})
export class ForbiddenOriginError extends ForbiddenError {}
