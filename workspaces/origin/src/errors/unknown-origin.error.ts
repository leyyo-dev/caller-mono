import { ErrorDef, ForbiddenError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The call comes from a host that is not one of ours while only known hosts may call
 * (`CALLER_ORIGIN_SHOULD_ALLOW_ONLY_KNOWN`), or a WebSocket was opened from such a page; 403.
 * Params: `host`.
 */
@ErrorDef(FQN, {
  message: 'Calls from {{host}} are not allowed here',
})
export class UnknownOriginError extends ForbiddenError {}
