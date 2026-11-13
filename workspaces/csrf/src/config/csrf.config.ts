import { Config, Field } from '@leyyo/core';

/**
 * CSRF protection by a double-submit token: `CALLER_CSRF=off` lets every call pass. The token is
 * signed in a cookie with the secrets of `@leyyo/caller-cookie` (`CALLER_COOKIE_SECRETS`).
 */
@Config('leyyo.caller.CallerCsrfConfig', { prefix: 'CALLER_CSRF', switchable: true })
export class CallerCsrfConfig {
  /** The cookie that holds the signed token. */
  @Field('text') cookieName = 'csrf';
  /** The header the page sends the token back in; it wins over the form field. */
  @Field('text') headerName = 'Csrf-Token';
  /** The field of a form (url-encoded or multipart) a plain HTML form sends the token back in. */
  @Field('text') fieldName = '_csrf';
  /** Methods that change nothing and are never checked. */
  @Field('List<text>') safeMethods: string[] = ['GET', 'HEAD', 'OPTIONS'];
}
