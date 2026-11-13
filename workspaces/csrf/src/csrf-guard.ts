import { randomBytes, timingSafeEqual } from 'node:crypto';
import { asl, type HandlerContext } from '@leyyo/core';
import { CallerSettings } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import { HTTP_REQUEST } from '@leyyo/server';
import { CallerCsrfConfig } from './config/csrf.config.ts';
import { csrfContext } from './csrf.ctx.ts';

/** The media types of a form a browser posts; only they carry the token in a field. */
const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data'];

/** Gives a page its CSRF token and checks the token of a call that changes something. */
export interface CsrfGuard {
  /** Settings in code, over `CALLER_CSRF_*`. */
  readonly settings: CallerSettings<CallerCsrfConfig>;
  /**
   * The token of the call: the one of its context or its cookie, or a new one set in a signed
   * cookie; kept in the context (`csrfContext.token`). The page sends it back in the `Csrf-Token`
   * header, or the `_csrf` field of a form, of every call that changes something (answer it in a
   * body or a page the browser loads).
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without `CALLER_COOKIE_SECRETS`.
   */
  token(ctx: HandlerContext): string;
  /**
   * Whether the call of `ctx` may pass: a safe method, or the token sent back equal to the
   * cookie's. The token comes in the `Csrf-Token` header, or in the field `_csrf` of a form
   * (url-encoded or multipart), which a plain HTML form can send; the header wins when both are
   * there. A call that passes has its token in the context (`csrfContext.token`), a safe one gets
   * one (`token`), so its page can write it into a form.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` for a safe call without
   * `CALLER_COOKIE_SECRETS`.
   */
  verify(ctx: HandlerContext): boolean;
}

class CsrfGuardImpl implements CsrfGuard {
  readonly settings = new CallerSettings(CallerCsrfConfig);

  token(ctx: HandlerContext): string {
    const settings = this.settings.current ?? new CallerCsrfConfig();
    const known =
      (asl.isActive ? csrfContext.token : undefined) ??
      cookieJar.read(ctx).signed[settings.cookieName];
    if (known !== undefined) {
      this._keep(known);
      return known;
    }
    const token = randomBytes(24).toString('base64url');
    cookieJar.setSigned(ctx, settings.cookieName, token);
    this._keep(token);
    return token;
  }

  verify(ctx: HandlerContext): boolean {
    const settings = this.settings.current;
    const request = ctx.find(HTTP_REQUEST);
    if (settings === undefined || request === undefined) {
      return true;
    }
    if (settings.safeMethods.some((m) => m.toUpperCase() === request.method)) {
      this._keep(this.token(ctx));
      return true;
    }
    const expected = cookieJar.read(ctx).signed[settings.cookieName];
    const given =
      request.headers[settings.headerName.toLowerCase()] ??
      this._fieldOf(request.headers['content-type'], request.body, settings.fieldName);
    if (expected === undefined || given === undefined) {
      return false;
    }
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    const isEqual = a.length === b.length && timingSafeEqual(a, b);
    if (isEqual) {
      this._keep(expected);
    }
    return isEqual;
  }

  /** The token of the form field, for a body of a form; one value only. */
  private _fieldOf(type: string | undefined, body: unknown, field: string): string | undefined {
    if (!FORM_TYPES.some((t) => type?.toLowerCase().startsWith(t) === true)) {
      return undefined;
    }
    const value =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)[field]
        : undefined;
    return typeof value === 'string' ? value : undefined;
  }

  /** Writes the token into the running call, for its page; once per call. */
  private _keep(token: string): void {
    if (asl.isActive && csrfContext.token !== token) {
      csrfContext.set('token', token);
    }
  }
}

/** CSRF protection of the caller middleware: `csrfGuard.token(ctx)`. */
export const csrfGuard: CsrfGuard = new CsrfGuardImpl();
