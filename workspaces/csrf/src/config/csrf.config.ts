import { Config, Field } from '@leyyo/core';

/**
 * CSRF protection by a double-submit token: `CALLER_CSRF=off` lets every call pass. The token is
 * kept in a cookie of `cookieJar.setSigned` and, when the call has a session (`caller.sessionId`),
 * bound to it: with the key ring of `@leyyo/protect` when it is set up (the cookie encrypted, the
 * binding protected for the purpose `caller.csrf`), else with the secrets of
 * `@leyyo/caller-cookie` (`CALLER_COOKIE_SECRETS`: the cookie signed, the binding an HMAC).
 */
@Config('leyyo.caller.CallerCsrfConfig', { prefix: 'CALLER_CSRF', switchable: true })
export class CallerCsrfConfig {
  /**
   * The cookie that holds the signed token; written as `__Host-<name>` when the cookie defaults
   * are `Secure` without a `Domain` (`CALLER_COOKIE_IS_SECURE`, `CALLER_COOKIE_DOMAIN`).
   */
  @Field('leyyo.core.PlainText') cookieName = 'csrf';
  /** The header the page sends the token back in; it wins over the form field. */
  @Field('leyyo.core.PlainText') headerName = 'Csrf-Token';
  /** The field of a form (url-encoded or multipart) a plain HTML form sends the token back in. */
  @Field('leyyo.core.PlainText') fieldName = '_csrf';
  /** Methods that change nothing and are never checked. */
  @Field('List<leyyo.core.PlainText>') safeMethods: string[] = ['GET', 'HEAD', 'OPTIONS'];
}
