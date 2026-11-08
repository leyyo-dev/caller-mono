import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { HandlerContext } from '@leyyo/core';
import { CallerSettings } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { HTTP_REQUEST } from '@leyyo/server';
import { CallerCsrfConfig } from './config/csrf.config.ts';

/** Gives a page its CSRF token and checks the token of a call that changes something. */
export interface CsrfGuard {
  /** Settings in code, over `CALLER_CSRF_*`. */
  readonly settings: CallerSettings<CallerCsrfConfig>;
  /**
   * The token of the call: the one of its cookie, or a new one set in a signed cookie. The page
   * sends it back in the `Csrf-Token` header of every call that changes something (answer it in a
   * body or a page the browser loads).
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without `CALLER_COOKIE_SECRETS`.
   */
  token(ctx: HandlerContext): string;
  /** Whether the call of `ctx` may pass: a safe method, or the header's token equal to the cookie's. */
  verify(ctx: HandlerContext): boolean;
}

class CsrfGuardImpl implements CsrfGuard {
  readonly settings = new CallerSettings(CallerCsrfConfig);

  token(ctx: HandlerContext): string {
    const settings = this.settings.current ?? new CallerCsrfConfig();
    const known = cookieJar.read(ctx).signed[settings.cookieName];
    if (known !== undefined) {
      return known;
    }
    const token = randomBytes(24).toString('base64url');
    cookieJar.setSigned(ctx, settings.cookieName, token);
    return token;
  }

  verify(ctx: HandlerContext): boolean {
    const settings = this.settings.current;
    const request = ctx.find(HTTP_REQUEST);
    if (settings === undefined || request === undefined) {
      return true;
    }
    if (settings.safeMethods.some((m) => m.toUpperCase() === request.method)) {
      return true;
    }
    const expected = cookieJar.read(ctx).signed[settings.cookieName];
    const given = request.headers[settings.headerName.toLowerCase()];
    if (expected === undefined || given === undefined) {
      return false;
    }
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

/** CSRF protection of the caller middleware: `csrfGuard.token(ctx)`. */
export const csrfGuard: CsrfGuard = new CsrfGuardImpl();
