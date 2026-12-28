import { ErrorDef, ForbiddenError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * A call that changes something came without the CSRF token of its cookie, or with another one.
 * 403.
 */
@ErrorDef(FQN, { message: 'CSRF token missing or wrong' })
export class CsrfTokenError extends ForbiddenError {}
