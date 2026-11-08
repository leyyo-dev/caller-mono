import { ErrorDef, ForbiddenError } from '@leyyo/core';

/**
 * A call that changes something came without the CSRF token of its cookie, or with another one.
 * 403.
 */
@ErrorDef({ fqn: 'leyyo.caller.CsrfTokenError', message: 'CSRF token missing or wrong' })
export class CsrfTokenError extends ForbiddenError {}
