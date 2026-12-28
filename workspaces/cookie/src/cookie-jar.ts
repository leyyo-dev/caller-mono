import { CALL_REQUEST, DeveloperError, token, type HandlerContext } from '@leyyo/core';
import { answerControls, CallerSettings } from '@leyyo/caller';
import { HTTP_RESPONSE, type CookieOptions, type HttpResponseControl } from '@leyyo/server';
import type { DataProtection } from '@leyyo/protect';
import { parseCookie } from 'cookie';
import { sign, unsign } from 'cookie-signature';
import { CallerCookieConfig } from './config/cookie.config.ts';
import { FQN } from './leyyo/namespace.ts';

/** The cookies of a request: plain ones by name, and the signed ones whose signature holds. */
export interface RequestCookies {
  /** Every cookie of the `Cookie` header, as sent (a signed one with its signature). */
  readonly plain: Readonly<Record<string, string>>;
  /**
   * The cookies whose integrity holds, without their prefix: those protected by the key ring
   * (`p:`, encrypted, when `@leyyo/protect` is set up) and those signed with one of the secrets
   * (`s:`). A cookie that fails either check is left out, never thrown.
   */
  readonly signed: Readonly<Record<string, string>>;
}

/** The cookies of the running call, kept in its handler context by the middleware. */
export const HTTP_COOKIES = token<RequestCookies>(FQN.of('HttpCookies'));

/** Whether the answer of the call is watched by `keepPrivate`. */
const KEPT_PRIVATE = token<boolean>(FQN.of('CookieKeptPrivate'));

/** What a signed cookie starts with, as `cookie-parser` writes it. */
const SIGNED = 's:';

/** What a cookie protected by the key ring of `@leyyo/protect` starts with. */
const PROTECTED = 'p:';

/** The purpose of the cookies protected by the key ring; the cookie's name is a nested purpose. */
const PURPOSE = 'caller.cookie';

/**
 * The key under which `@leyyo/protect` keeps its `dataProtection` on `globalThis`
 * (`DATA_PROTECTION_KEY`); read there, so the package is an optional peer that is never imported.
 */
const DATA_PROTECTION = Symbol.for('@leyyo/protect/protection');

/** Reads the cookies of a call and sets the cookies of its answer with the defaults. */
export interface CookieJar {
  /** Settings in code, over `CALLER_COOKIE_*`. */
  readonly settings: CallerSettings<CallerCookieConfig>;
  /**
   * The data protection of `@leyyo/protect` when it is set up (installed, imported by the
   * application and its key ring loaded); `undefined` otherwise. With it, `setSigned` encrypts
   * with the key ring instead of signing with the secrets, and CSRF tokens are bound to their
   * session through it.
   */
  readonly protection: DataProtection | undefined;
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
   * From now on an answer of the call that sets a cookie is never one a shared cache may keep: its
   * `Cache-Control` becomes `private` (without `public` and `s-maxage`; one with `private` or
   * `no-store` stays), whether the header or the cookie comes first. `set` and `setSigned` do it on
   * their own; a middleware that sets its cookie after the handler (`@CallerSession`) calls it
   * before. Nothing outside an HTTP call.
   * @see RFC 9111 7.3
   */
  keepPrivate(ctx: HandlerContext): void;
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
   * Sets a cookie whose value the client cannot change unseen. With `@leyyo/protect` set up
   * (`protection`), the value is encrypted and authenticated with the key ring, for the purpose
   * `caller.cookie` and the cookie's name (`p:<payload>`), so the browser cannot read it either and
   * a value cannot be moved to another cookie; else it is signed with the first secret
   * (`s:<value>.<HMAC>`, readable by the browser), the HMAC made over `name=value`, so it cannot be
   * moved either. Both kinds are read back in `signed`.
   * @throws {DeveloperError} `leyyo.caller.cookie.no-secret` without protection and secrets,
   * `leyyo.caller.cookie.no-answer` outside an HTTP call.
   */
  setSigned(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void;
  /**
   * The name and options of a cookie no other host may set: `__Host-<name>` with `Path=/` when the
   * defaults are `Secure` without a `Domain` (RFC 6265bis 4.1.3.2), so a sibling subdomain cannot
   * plant one with the same name (the CSRF token, the session id); else `<name>` as it is.
   * @see RFC 6265bis 4.1.3.2
   */
  hostCookie(name: string): { readonly name: string; readonly options: CookieOptions | undefined };
}

/** The prefix of a cookie bound to the host that set it. */
const HOST_PREFIX = '__Host-';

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
    const protection = this.protection;
    const signed: Record<string, string> = {};
    for (const [name, value] of Object.entries(plain)) {
      const verified = value.startsWith(SIGNED)
        ? this._unsign(name, value.slice(SIGNED.length), secrets)
        : value.startsWith(PROTECTED) && protection !== undefined
          ? this._unprotect(protection, name, value.slice(PROTECTED.length))
          : undefined;
      if (verified !== undefined) {
        signed[name] = verified;
      }
    }
    return { plain, signed };
  }

  get protection(): DataProtection | undefined {
    const found = (globalThis as Record<symbol, unknown>)[DATA_PROTECTION] as
      DataProtection | undefined;
    return found?.isReady === true ? found : undefined;
  }

  get defaults(): CookieOptions {
    return this._defaults();
  }

  wrap(control: HttpResponseControl): HttpResponseControl {
    return answerControls.wrap(control, {
      setCookie: (name, value, options) => {
        control.setCookie(name, value, this._withDefaults(options));
      },
    });
  }

  keepPrivate(ctx: HandlerContext): void {
    const control = ctx.find(HTTP_RESPONSE);
    if (control === undefined || ctx.find(KEPT_PRIVATE) === true) {
      return;
    }
    ctx.setLocal(KEPT_PRIVATE, true);
    let hasCookie = false;
    let given = this._cacheControlOf(control);
    ctx.setLocal(
      HTTP_RESPONSE,
      answerControls.wrap(control, {
        setHeader: (name, value) => {
          if (name.toLowerCase() !== 'cache-control') {
            control.setHeader(name, value);
            return;
          }
          given = { name, value };
          control.setHeader(name, hasCookie ? this._privateOf(value) : value);
        },
        setCookie: (name, value, options) => {
          control.setCookie(name, value, options);
          hasCookie = true;
          if (given !== undefined) {
            control.setHeader(given.name, this._privateOf(given.value));
          }
        },
      }),
    );
  }

  set(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void {
    this.keepPrivate(ctx);
    this._controlOf(ctx, name).setCookie(name, value, this._withDefaults(options));
  }

  clear(ctx: HandlerContext, name: string, options?: Pick<CookieOptions, 'path' | 'domain'>): void {
    this.set(ctx, name, '', { ...options, maxAge: 0 });
  }

  /**
   * The `Cache-Control` set before the answer was watched: `@leyyo/server` keeps the headers set on
   * its control (`headers`, since 2.0.140); nothing is known of a control without them.
   */
  private _cacheControlOf(
    control: HttpResponseControl,
  ): { readonly name: string; readonly value: string } | undefined {
    const { headers } = control as { readonly headers?: Readonly<Record<string, unknown>> };
    const [name, value] =
      Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === 'cache-control') ?? [];
    return name !== undefined && typeof value === 'string' ? { name, value } : undefined;
  }

  /** A `Cache-Control` for the browser of this caller only. */
  private _privateOf(value: string): string {
    const directives = value
      .split(',')
      .map((d) => d.trim())
      .filter((d) => d !== '');
    const nameOf = (d: string): string => (d.split('=')[0] ?? '').trim().toLowerCase();
    if (directives.some((d) => ['private', 'no-store'].includes(nameOf(d)))) {
      return value;
    }
    const kept = directives.filter((d) => !['public', 's-maxage'].includes(nameOf(d)));
    return ['private', ...kept].join(', ');
  }

  hostCookie(name: string): { readonly name: string; readonly options: CookieOptions | undefined } {
    const defaults = this.defaults;
    return defaults.secure === true && defaults.domain === undefined
      ? { name: HOST_PREFIX + name, options: { path: '/' } }
      : { name, options: undefined };
  }

  setSigned(ctx: HandlerContext, name: string, value: string, options?: CookieOptions): void {
    const protection = this.protection;
    if (protection !== undefined) {
      const payload = protection.forPurpose(PURPOSE).forPurpose(name).protect(value);
      this.set(ctx, name, PROTECTED + payload, options);
      return;
    }
    const secret = this.settings.current?.secrets[0];
    if (secret === undefined) {
      throw new DeveloperError(
        'leyyo.caller.cookie.no-secret',
        'A signed cookie needs the key ring of @leyyo/protect or a secret: CALLER_COOKIE_SECRETS',
        {
          name,
          hint: 'A signed cookie is encrypted with the key ring of @leyyo/protect when it is set up, else it carries an HMAC of its value made with the newest secret; without either it cannot be protected or checked later.',
          fix: `Set up @leyyo/protect (import it, ProtectEntity.create().configure({ store: 'main' }).attach() of @leyyo/protect-entity, PROTECT_MASTER_KEYS), or set CALLER_COOKIE_SECRETS (newest first, separated by ;), or set the cookie unsigned: cookieJar.set(ctx, '${name}', value).`,
        },
      );
    }
    this.set(ctx, name, SIGNED + value + '.' + this._signatureOf(name, value, secret), options);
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
   * `options` over the defaults. A cookie that ends up `SameSite=None` is always `Secure`, also
   * when its own `sameSite` made it so and the settings say `CALLER_COOKIE_IS_SECURE=false`:
   * browsers drop a `SameSite=None` cookie without `Secure`.
   */
  private _withDefaults(options: CookieOptions | undefined): CookieOptions {
    const merged = { ...this._defaults(), ...options };
    return merged.sameSite === 'none' && merged.secure !== true
      ? { ...merged, secure: true }
      : merged;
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

  /**
   * The value of a cookie protected by the key ring; `undefined` when it fails (changed, of
   * another cookie, expired, of a revoked or unknown key): such a cookie counts as missing.
   */
  private _unprotect(
    protection: DataProtection,
    name: string,
    payload: string,
  ): string | undefined {
    try {
      return protection.forPurpose(PURPOSE).forPurpose(name).unprotect(payload);
    } catch {
      return undefined;
    }
  }

  /**
   * The HMAC of an `s:` cookie: over `name=value`, so a signed value is never taken under another
   * cookie's name; the form of `cookie-signature` (base64 of SHA-256, without padding).
   */
  private _signatureOf(name: string, value: string, secret: string): string {
    const signed = sign(`${name}=${value}`, secret);
    return signed.slice(signed.lastIndexOf('.') + 1);
  }

  /**
   * The value of an `s:` cookie (`<value>.<HMAC>`) whose HMAC one of the secrets made over
   * `name=value`; `undefined` when none holds, as for one made over the value only.
   */
  private _unsign(name: string, signed: string, secrets: readonly string[]): string | undefined {
    const dot = signed.lastIndexOf('.');
    if (dot < 0) {
      return undefined;
    }
    const value = signed.slice(0, dot);
    const bound = `${name}=${signed}`;
    for (const secret of secrets) {
      if (unsign(bound, secret) !== false) {
        return value;
      }
    }
    return undefined;
  }
}

/** Cookies of the caller middleware: `cookieJar.read(ctx)`, `cookieJar.setSigned(...)`. */
export const cookieJar: CookieJar = new CookieJarImpl();
