import { CALL_REQUEST, DeveloperError, token, type HandlerContext } from '@leyyo/core';
import { CallerSettings } from '@leyyo/caller';
import { HTTP_RESPONSE, type CookieOptions, type HttpResponseControl } from '@leyyo/server';
import { parseCookie } from 'cookie';
import { sign, unsign } from 'cookie-signature';
import { CallerCookieConfig } from './config/cookie.config.ts';

/** The cookies of a request: plain ones by name, and the signed ones whose signature holds. */
export interface RequestCookies {
  /** Every cookie of the `Cookie` header, as sent (a signed one with its signature). */
  readonly plain: Readonly<Record<string, string>>;
  /** The signed cookies whose signature one of the secrets verifies, without the signature. */
  readonly signed: Readonly<Record<string, string>>;
}

/** The cookies of the running call, kept in its handler context by the middleware. */
export const HTTP_COOKIES = token<RequestCookies>('leyyo.caller.HttpCookies');

/** What a signed cookie starts with, as `cookie-parser` writes it. */
const SIGNED = 's:';

/** Reads the cookies of a call and sets the cookies of its answer with the defaults. */
export interface CookieJar {
  /** Settings in code, over `CALLER_COOKIE_*`. */
  readonly settings: CallerSettings<CallerCookieConfig>;
  /**
   * The cookies of the request of `ctx` (`CALL_REQUEST`; of the upgrade request for a WebSocket
   * message): plain and verified signed ones; empty without a request.
   */
  read(ctx: HandlerContext): RequestCookies;
  /**
   * The answer's cookie setter with the defaults: `Secure`, `HttpOnly`, `SameSite`, `Path` and
   * `Domain` of the settings fill what a cookie does not give itself; with `CALLER_COOKIE=off` the
   * section's defaults do.
   */
  wrap(control: HttpResponseControl): HttpResponseControl;
  /**
   * The attributes a cookie gets when it gives none itself (`Secure`, `HttpOnly`, `SameSite`,
   * `Path`, `Domain`); the section's defaults with `CALLER_COOKIE=off`.
   */
  readonly defaults: CookieOptions;
  /**
   * Sets a cookie in the answer of `ctx` with the secure defaults of the settings filling what
   * `options` does not give, also where the middleware is not on the route or is switched off
   * (then the section's defaults: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`).
   * @throws {DeveloperError} `leyyo.caller.cookie.no-answer` outside an HTTP call.
   */
  set(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void;
  /**
   * Deletes a cookie in the browser: the same name, path and domain with `maxAge: 0`.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-answer` outside an HTTP call.
   */
  clear(ctx: HandlerContext, name: string, options?: Pick<CookieOptions, 'path' | 'domain'>): void;
  /**
   * Sets a signed cookie in the answer of `ctx`, signed with the first secret.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without secrets,
   * `leyyo.caller.cookie.no-answer` outside an HTTP call.
   */
  setSigned(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void;
}

class CookieJarImpl implements CookieJar {
  readonly settings = new CallerSettings(CallerCookieConfig);

  read(ctx: HandlerContext): RequestCookies {
    const text = ctx.find(CALL_REQUEST)?.headers['cookie'];
    if (text === undefined || text === '') {
      return { plain: {}, signed: {} };
    }
    const plain: Record<string, string> = {};
    for (const [name, value] of Object.entries(parseCookie(text))) {
      if (value !== undefined) {
        plain[name] = value;
      }
    }
    const secrets = this.settings.current?.secrets ?? [];
    const signed: Record<string, string> = {};
    for (const [name, value] of Object.entries(plain)) {
      if (value.startsWith(SIGNED)) {
        const verified = this._unsign(value.slice(SIGNED.length), secrets);
        if (verified !== undefined) {
          signed[name] = verified;
        }
      }
    }
    return { plain, signed };
  }

  get defaults(): CookieOptions {
    return this._defaults();
  }

  wrap(control: HttpResponseControl): HttpResponseControl {
    return {
      ...control,
      setCookie: (name, value, options) => {
        control.setCookie(name, value, { ...this._defaults(), ...options });
      },
    };
  }

  set(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void {
    this._controlOf(ctx, name).setCookie(name, value, { ...this._defaults(), ...options });
  }

  clear(ctx: HandlerContext, name: string, options?: Pick<CookieOptions, 'path' | 'domain'>): void {
    this.set(ctx, name, '', { ...options, maxAge: 0 });
  }

  setSigned(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void {
    const secret = this.settings.current?.secrets[0];
    if (secret === undefined) {
      throw new DeveloperError(
        'leyyo.caller.cookie.no-secret',
        'A signed cookie needs a secret: CALLER_COOKIE_SECRETS',
        {
          name,
          hint: 'A signed cookie carries an HMAC of its value made with the newest secret; without one it cannot be signed or checked later.',
          fix: `Set CALLER_COOKIE_SECRETS (newest first, separated by ;), or set the cookie unsigned: cookieJar.set(ctx, '${name}', value).`,
        },
      );
    }
    this.set(ctx, name, SIGNED + sign(value, secret), options);
  }

  /**
   * The answer of `ctx`; the defaults are added by `set`, so a control the middleware wrapped
   * gets them only once (they are the same values).
   */
  private _controlOf(ctx: HandlerContext, name: string): HttpResponseControl {
    const control = ctx.find(HTTP_RESPONSE);
    if (control === undefined) {
      throw new DeveloperError(
        'leyyo.caller.cookie.no-answer',
        'A cookie is set only in an HTTP call',
        {
          name,
          hint: 'A cookie is a Set-Cookie header of the HTTP answer of ctx; a call that came another way (a job, a consumer) has no answer to write it to.',
          fix: 'Set cookies only in a handler of an HTTP route (@Get, @Post, ...), with the ctx of that call.',
        },
      );
    }
    return control;
  }

  /**
   * The defaults of the settings, as cookie attributes. With the middleware off they are the
   * section's own defaults (`Secure`, `HttpOnly`, `SameSite=Lax`): a cookie is never set weaker
   * because the section is switched off.
   */
  private _defaults(): CookieOptions {
    const settings = this.settings.current ?? new CallerCookieConfig();
    const sameSite = settings.sameSite;
    return {
      secure: settings.isSecure || sameSite === 'none',
      httpOnly: settings.isHttpOnly,
      sameSite,
      path: settings.path,
      ...(settings.domain === undefined ? {} : { domain: settings.domain }),
    };
  }

  private _unsign(value: string, secrets: readonly string[]): string | undefined {
    for (const secret of secrets) {
      const verified = unsign(value, secret);
      if (verified !== false) {
        return verified;
      }
    }
    return undefined;
  }
}

/** Cookies of the caller middleware: `cookieJar.read(ctx)`, `cookieJar.setSigned(...)`. */
export const cookieJar: CookieJar = new CookieJarImpl();
