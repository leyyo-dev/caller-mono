import { ErrorDef, ForbiddenError } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * A call that changes something came from another site, as the browser's Fetch Metadata says
 * (`Sec-Fetch-Site: cross-site`), or, from a browser without it, as its `Origin` says (another
 * origin than the call's own, or `null`), from an origin not in `CALLER_CSRF_CROSS_SITE_ORIGINS`.
 * 403; params `site`, `mode` and `dest` (the `Sec-Fetch-*` values), and `origin` when the `Origin`
 * refused it.
 * @see W3C Fetch Metadata Request Headers
 */
@ErrorDef(FQN, { message: 'Cross-site request refused' })
export class CrossSiteRequestError extends ForbiddenError {}
