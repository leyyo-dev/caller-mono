import { ErrorDef, ForbiddenError } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * A call that changes something (not `CALLER_ORIGIN_SAFE_METHODS`) came without `Origin` and
 * `Referer`, or with `Origin: null` and no `Referer`, while `CALLER_ORIGIN_SHOULD_REFUSE` is on;
 * 403. Params: `method`.
 */
@ErrorDef(FQN, {
  message: 'A {{method}} call must say where it comes from',
})
export class MissingOriginError extends ForbiddenError {}
