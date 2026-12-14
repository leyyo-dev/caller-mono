import { Config, Field, Secret } from '@leyyo/core';
import type { CookieSameSite } from '../cookie-same-site.ts';

/**
 * Cookies: the defaults of every cookie an answer sets, and the secrets of signed cookies.
 * `CALLER_COOKIE=off` turns the middleware off: cookies are neither read into `HTTP_COOKIES` nor
 * changed by it. Cookies set through `cookieJar` (sessions, CSRF) still get the secure defaults of
 * this section; signed cookies need the section on (its secrets).
 */
@Config('leyyo.caller.CallerCookieConfig', { prefix: 'CALLER_COOKIE', switchable: true })
export class CallerCookieConfig {
  /** `Secure`: sent over HTTPS only. On by default; turn it off only on a developer machine. */
  @Field('boolean')
  isSecure = true;
  /** `HttpOnly`: not readable by the page's scripts. */
  @Field('boolean')
  isHttpOnly = true;
  /** `SameSite`: `lax` (default), `strict` or `none` (`none` needs `Secure`). */
  @Field('leyyo.caller.CookieSameSite')
  sameSite: CookieSameSite = 'lax';
  /** `Path` of a cookie that gives none. */
  @Field('leyyo.core.PlainText')
  path = '/';
  /** `Domain` of a cookie that gives none; none by default (the host of the answer). */
  @Field('leyyo.core.PlainText | undefined')
  domain: string | undefined;
  /**
   * The secrets of signed cookies, newest first: the first signs, every one verifies, so a secret
   * is rotated by putting the new one in front.
   */
  @Field('List<leyyo.core.PlainText>')
  @Secret()
  secrets: string[] = [];
  /**
   * Whether an `s:` cookie signed before 2026-12-14 is still read: its HMAC covers the value only,
   * so it could be presented under another cookie's name. Cookies signed since cover `name=value`.
   * On by default, so the cookies already in browsers keep working; turn it off once the longest
   * signed cookie (a session's lifetime) has passed since the update.
   */
  @Field('boolean')
  shouldReadUnboundSignatures = true;
}
