import { Config, Field, Secret } from '@leyyo/core';

/**
 * Cookies: the defaults of every cookie an answer sets, and the secrets of signed cookies.
 * `CALLER_COOKIE=off` turns the middleware off: cookies are neither read nor changed.
 */
@Config('leyyo.caller.CallerCookieConfig', { prefix: 'CALLER_COOKIE', switchable: true })
export class CallerCookieConfig {
  /** `Secure`: sent over HTTPS only. On by default; turn it off only on a developer machine. */
  @Field('boolean') isSecure = true;
  /** `HttpOnly`: not readable by the page's scripts. */
  @Field('boolean') isHttpOnly = true;
  /** `SameSite`: `lax` (default), `strict` or `none` (`none` needs `Secure`). */
  @Field('text') sameSite = 'lax';
  /** `Path` of a cookie that gives none. */
  @Field('text') path = '/';
  /** `Domain` of a cookie that gives none; none by default (the host of the answer). */
  @Field('text | undefined') domain: string | undefined;
  /**
   * The secrets of signed cookies, newest first: the first signs, every one verifies, so a secret
   * is rotated by putting the new one in front.
   */
  @Field('List<text>') @Secret() secrets: string[] = [];
}
