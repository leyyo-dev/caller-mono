import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * CSRF protection by the browser's Fetch Metadata (`Sec-Fetch-Site`) and a double-submit token:
 * `CALLER_CSRF=off` lets every call pass. The token is
 * kept in a cookie of `cookieJar.setSigned` and, when the call has a session (`caller.sessionId`),
 * bound to it: with the key ring of `@leyyo/protect` when it is set up (the cookie encrypted, the
 * binding protected for the purpose `caller.csrf`), else with the secrets of
 * `@leyyo/caller-cookie` (`CALLER_COOKIE_SECRETS`: the cookie signed, the binding an HMAC).
 */
@Config(FQN, { prefix: 'CALLER_CSRF', switchable: true })
export class CallerCsrfConfig {
  /**
   * The cookie that holds the signed token; written as `__Host-<name>` when the cookie defaults
   * are `Secure` without a `Domain` (`CALLER_COOKIE_IS_SECURE`, `CALLER_COOKIE_DOMAIN`).
   */
  @Field('leyyo.core.PlainText')
  cookieName = 'csrf';
  /** The header the page sends the token back in; it wins over the form field. */
  @Field('leyyo.core.PlainText')
  headerName = 'Csrf-Token';
  /** The field of a form (url-encoded or multipart) a plain HTML form sends the token back in. */
  @Field('leyyo.core.PlainText')
  fieldName = '_csrf';
  /** Methods that change nothing and are never checked. */
  @Field('List<leyyo.core.PlainText>')
  safeMethods: string[] = ['GET', 'HEAD', 'OPTIONS'];
  /**
   * Fetch Metadata first (a resource isolation policy): a call that changes something and whose
   * browser says `Sec-Fetch-Site: same-origin` (or `none`, typed by the user) passes without a
   * token; `cross-site` is refused (`CrossSiteRequestError`) unless its `Origin` is in
   * `crossSiteOrigins`; `same-site` (a sibling subdomain), an allowed origin and a browser without
   * the header fall back to the token. `false` checks the token only, as before.
   * @see W3C Fetch Metadata Request Headers
   */
  @Field('boolean')
  shouldUseFetchMetadata = true;
  /**
   * Origins (`https://partner.example`) whose cross-site calls are not refused by Fetch Metadata
   * but checked by the token, as any other; none by default.
   * @see RFC 6454
   */
  @Field('List<leyyo.core.PlainText>')
  crossSiteOrigins: string[] = [];
  /**
   * The `Origin` as a second line of defence, for a browser that sends no `Sec-Fetch-Site` (one
   * from before 2023): a call that changes something and whose `Origin` is another origin than the
   * call's own (its `Host` or `X-Forwarded-Host`), or `null`, is refused
   * (`CrossSiteRequestError`) before the token is looked at, unless it is in `crossSiteOrigins`.
   * The token stays required for the others; a call without `Origin` (a client that is no browser)
   * is decided by the token alone. `false` leaves the `Origin` to the token.
   * @see RFC 6454
   * @see Fetch Standard 3.2.5
   */
  @Field('boolean')
  shouldCheckOrigin = true;
}
