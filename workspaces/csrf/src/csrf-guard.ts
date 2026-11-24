import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { asl, type HandlerContext } from '@leyyo/core';
import { caller, CallerSettings, sessionChanges } from '@leyyo/caller';
import { cookieJar } from '@leyyo/caller-cookie';
import type { CookieOptions } from '@leyyo/server';
import { HTTP_REQUEST, HTTP_RESPONSE } from '@leyyo/server';
import { CallerCsrfConfig } from './config/csrf.config.ts';
import { csrfContext } from './csrf.ctx.ts';

/** The media types of a form a browser posts; only they carry the token in a field. */
const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data'];

/** The prefix of a cookie the browser keeps to this host only, sent only over HTTPS. */
const HOST_PREFIX = '__Host-';

/** The purpose of the session binding of a token, with the key ring of `@leyyo/protect`. */
const PURPOSE = 'caller.csrf';

/** Gives a page its CSRF token and checks the token of a call that changes something. */
export interface CsrfGuard {
  /** Settings in code, over `CALLER_CSRF_*`. */
  readonly settings: CallerSettings<CallerCsrfConfig>;
  /**
   * The token of the call: the one of its context or its cookie, or a new one set in a signed
   * cookie; kept in the context (`csrfContext.token`). The page sends it back in the `Csrf-Token`
   * header, or the `_csrf` field of a form, of every call that changes something (answer it in a
   * body or a page the browser loads). When the call has a session (`caller.sessionId`), the
   * token is bound to it: `<random>.<binding>`, the binding being the session id and the random
   * part protected by the key ring of `@leyyo/protect` for the purpose `caller.csrf` when it is set
   * up (`cookieJar.protection`), else their HMAC made with the first cookie secret; a known token
   * bound to no or another session is replaced. The cookie (protected or signed by
   * `cookieJar.setSigned`) is `__Host-csrf` when the cookie defaults are `Secure` without a
   * `Domain`, else `csrf`.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without protection and
   * `CALLER_COOKIE_SECRETS`.
   */
  token(ctx: HandlerContext): string;
  /**
   * A new token for the call, bound to its session as it is now, set in the signed cookie and
   * kept in the context (`csrfContext.token`), whatever token the call had. `regenerate()` and
   * `destroy()` of `@leyyo/caller-session` call it on their own (`sessionChanges` of
   * `@leyyo/caller`), so after them read the token from `csrfContext.token`. Call it yourself
   * after a sign-in that moves `caller.sessionId` another way (a token's session) in a call that
   * changes something (a `POST /login` by XHR): the token the call came with is bound to no or
   * the old session, so the next call that changes something would be refused (403) until a safe
   * call gave a new one. Calling it again after the session package did is harmless (the last
   * token wins). Answer the returned token in the body, as a page does.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without protection and
   * `CALLER_COOKIE_SECRETS`.
   */
  renew(ctx: HandlerContext): string;
  /**
   * Whether the call of `ctx` may pass: a safe method, or the token sent back equal to the
   * cookie's and, when the call has a session (`caller.sessionId`), bound to that session. The token comes in the `Csrf-Token` header, or in the field `_csrf` of a form
   * (url-encoded or multipart), which a plain HTML form can send; the header wins when both are
   * there. A call that passes has its token in the context (`csrfContext.token`), a safe one gets
   * one (`token`), so its page can write it into a form.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` for a safe call without protection
   * and `CALLER_COOKIE_SECRETS`.
   */
  verify(ctx: HandlerContext): boolean;
}

class CsrfGuardImpl implements CsrfGuard {
  readonly settings = new CallerSettings(CallerCsrfConfig);

  token(ctx: HandlerContext): string {
    const settings = this.settings.current ?? new CallerCsrfConfig();
    const cookie = this._cookie(settings.cookieName);
    const sessionId = this._sessionId();
    const known =
      (asl.isActive ? csrfContext.token : undefined) ?? cookieJar.read(ctx).signed[cookie.name];
    if (known !== undefined && this._isBound(known, sessionId)) {
      this._keep(known);
      return known;
    }
    return this._issue(ctx, cookie, sessionId);
  }

  renew(ctx: HandlerContext): string {
    const settings = this.settings.current ?? new CallerCsrfConfig();
    return this._issue(ctx, this._cookie(settings.cookieName), this._sessionId());
  }

  /** A new token, bound to the session when there is one, set in the cookie and the context. */
  private _issue(
    ctx: HandlerContext,
    cookie: { name: string; options: CookieOptions | undefined },
    sessionId: string | undefined,
  ): string {
    const random = randomBytes(24).toString('base64url');
    const binding = sessionId === undefined ? undefined : this._bind(sessionId, random);
    const token = binding === undefined ? random : `${random}.${binding}`;
    cookieJar.setSigned(ctx, cookie.name, token, cookie.options);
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
    const expected = cookieJar.read(ctx).signed[this._cookie(settings.cookieName).name];
    const given =
      request.headers[settings.headerName.toLowerCase()] ??
      this._fieldOf(request.headers['content-type'], request.body, settings.fieldName);
    if (expected === undefined || given === undefined) {
      return false;
    }
    const isValid = this._isEqual(expected, given) && this._isBound(expected, this._sessionId());
    if (isValid) {
      this._keep(expected);
    }
    return isValid;
  }

  /**
   * The cookie of the token: `__Host-<name>` (`Path=/`, no `Domain`) when the cookie defaults
   * are `Secure` without a `Domain`, so a sibling subdomain cannot plant one; else `<name>`.
   */
  private _cookie(name: string): { name: string; options: CookieOptions | undefined } {
    const defaults = cookieJar.defaults;
    return defaults.secure === true && defaults.domain === undefined
      ? { name: HOST_PREFIX + name, options: { path: '/' } }
      : { name, options: undefined };
  }

  /** The session of the running call, `caller.sessionId`; `undefined` without one. */
  private _sessionId(): string | undefined {
    return asl.isActive ? caller.sessionId : undefined;
  }

  /**
   * The binding of a token's random part to a session: the session id and the random part
   * protected by the key ring (purpose `caller.csrf`) when `@leyyo/protect` is set up, else their
   * HMAC with the first cookie secret; `undefined` without either (the token stays unbound).
   */
  private _bind(sessionId: string, random: string): string | undefined {
    const protection = cookieJar.protection;
    if (protection !== undefined) {
      return protection.forPurpose(PURPOSE).protect(`${sessionId}.${random}`);
    }
    const secret = cookieJar.settings.current?.secrets[0];
    return secret === undefined ? undefined : this._mac(secret, sessionId, random);
  }

  /**
   * Whether `token` belongs to the session: always without one; with one, its binding part is
   * the session id and its random part protected by the key ring, or their HMAC by one of the
   * cookie secrets (a token made before the key ring was set up keeps working).
   */
  private _isBound(token: string, sessionId: string | undefined): boolean {
    if (sessionId === undefined) {
      return true;
    }
    const dot = token.lastIndexOf('.');
    if (dot <= 0) {
      return false;
    }
    const random = token.slice(0, dot);
    const mac = token.slice(dot + 1);
    const protection = cookieJar.protection;
    if (protection !== undefined) {
      try {
        const bound = protection.forPurpose(PURPOSE).unprotect(mac);
        if (this._isEqual(bound, `${sessionId}.${random}`)) {
          return true;
        }
      } catch {
        // Not a binding of the key ring (changed, or an HMAC of the secrets): check the secrets.
      }
    }
    const secrets = cookieJar.settings.current?.secrets ?? [];
    return secrets.some((secret) => this._isEqual(this._mac(secret, sessionId, random), mac));
  }

  /** The HMAC (SHA-256) that binds the random part of a token to a session. */
  private _mac(secret: string, sessionId: string, random: string): string {
    return createHmac('sha256', secret).update(`${sessionId}.${random}`).digest('base64url');
  }

  /** Compares two texts in constant time. */
  private _isEqual(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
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

// A session of @leyyo/caller-session that moves (`regenerate()`) or ends (`destroy()`) renews the
// token for it, so a sign-in needs no `csrfGuard.renew(ctx)`. Only in an HTTP call with the
// middleware on: the token lives in a cookie of the answer.
sessionChanges.onChange((ctx) => {
  if (
    csrfGuard.settings.current !== undefined &&
    ctx.find(HTTP_REQUEST) !== undefined &&
    ctx.find(HTTP_RESPONSE) !== undefined
  ) {
    csrfGuard.renew(ctx);
  }
});
