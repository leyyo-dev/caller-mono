import { defineCheck } from '@leyyo/core';
import { csrfGuard } from './csrf-guard.ts';
import { CsrfTokenError } from './errors/csrf-token.error.ts';
import { FQN } from './leyyo/namespace.ts';

const def = defineCheck({
  fqn: FQN.of('CallerCsrf'),
  contexts: ['http'],
  failure: CsrfTokenError,
});

def.setCallback((ctx) => csrfGuard.verify(ctx));

/**
 * Middleware that refuses a call that changes something (not GET, HEAD, OPTIONS) from another
 * site, as the browser's Fetch Metadata says (`Sec-Fetch-Site: cross-site`, 403
 * `CrossSiteRequestError`), lets one of the page's own origin pass (`same-origin`), and refuses
 * the others (a sibling subdomain, a browser without the header, another client) unless its
 * `Csrf-Token` header, or the `_csrf` field of its form, carries the token of its signed
 * `__Host-csrf` cookie (`csrf` without `Secure` or with a `Domain`), bound to the call's session
 * (`caller.sessionId`) when it has one; a call that passes has the token in `csrfContext.token` for its page: `@CallerCsrf()` on a route or a
 * controller, or `pipeline.use(registry.get(CallerCsrf))` for every call. Calls of other services
 * (no browser, no cookie) need no CSRF protection: keep it on the routes browsers call.
 */
export const CallerCsrf = def.factory(() => def.decorate());
