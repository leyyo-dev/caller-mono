import { ErrorDef, ForbiddenError } from '@leyyo/core';

/**
 * The calling app is older than its minimum version of `CALLER_APP_MINIMUM`, or sends no version
 * while it has one; 403, with the version it needs in `App-Expected-Version`. Params: `app`,
 * `version` (when it sent one), `minimum`.
 */
@ErrorDef({
  fqn: 'leyyo.caller.OutdatedAppError',
  message: '{{app}} is older than its minimum version {{minimum}}',
})
export class OutdatedAppError extends ForbiddenError {}
