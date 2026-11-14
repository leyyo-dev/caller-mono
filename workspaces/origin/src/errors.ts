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

/**
 * A call that changes something (not `CALLER_ORIGIN_SAFE_METHODS`) came without `Origin` and
 * `Referer`, or with `Origin: null` and no `Referer`, while `CALLER_ORIGIN_SHOULD_REFUSE` is on;
 * 403. Params: `method`.
 */
@ErrorDef({
  fqn: 'leyyo.caller.MissingOriginError',
  message: 'A {{method}} call must say where it comes from',
})
export class MissingOriginError extends ForbiddenError {}
