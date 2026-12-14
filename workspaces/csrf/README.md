<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██
                    ░██░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████
░██    ░██      ░██ ░██░██░██    ░██░███
░██        ░███████ ░██░██░█████████░██
░██    ░██░██   ░██ ░██░██░██       ░██
 ░███████  ░█████░██░██░██ ░███████ ░██

                                ░████
                               ░██
 ░███████  ░███████ ░██░████░████████
░██    ░██░██       ░███       ░██
░██        ░███████ ░██        ░██
░██    ░██       ░██░██        ░██
 ░███████  ░███████ ░██        ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 csrf
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-csrf

CSRF protection for routes that browsers call with cookies: the browser's Fetch Metadata first,
then a double-submit token. The page gets
a token (`csrfGuard.token(ctx)`, also set in a signed `csrf` cookie) and sends it back in the
`Csrf-Token` header of every call that changes something; `@CallerCsrf()` refuses a call whose
header does not carry the token of its cookie with `CsrfTokenError` (403).

```ts
import { CallerCsrf, csrfGuard } from '@leyyo/caller-csrf';

@Get('/csrf')
csrf(_input: unknown, ctx: HandlerContext): { token: string } {
  return { token: csrfGuard.token(ctx) }; // the front end keeps it and sends `Csrf-Token`
}

@Post('/orders')
@CallerCsrf() // or pipeline.use(registry.get(CallerCsrf)) for every call
create(input: NewOrderDto): Promise<OrderDto> { ... }
```

A page with a plain HTML form cannot send a header: the form sends the token back in its field
`_csrf` (`CALLER_CSRF_FIELD_NAME`), read from url-encoded and multipart bodies only; the header
wins when both are there. Every call `@CallerCsrf()` lets through has its token in the context,
`csrfContext.token` (a safe call gets one, with its cookie, when it has none), a field marked
`render`, so the page's template writes it with the `context` helper of `@leyyo/template`:

```html
<form method="post" action="/orders">
  <input type="hidden" name="_csrf" value="{{#context}}leyyo.caller.Csrf.token{{/context}}" />
  ...
</form>
```

A DTO that refuses unknown fields (`@Dto({ extra: 'reject' })`) declares `_csrf` when a form posts
to it; the default (`strip`) drops it.

- The cookie is written with `cookieJar.setSigned` of `@leyyo/caller-cookie`: encrypted with the
  key ring of `@leyyo/protect` when it is set up, else signed with `CALLER_COOKIE_SECRETS`; one of
  them must be there (a safe call through `@CallerCsrf()` needs it too, to give its page a token).
- The cookie is `__Host-csrf` (`Path=/`, no `Domain`) while the cookie defaults are `Secure`
  without a `Domain`, so a sibling subdomain cannot plant one; else `csrf`.
- When the call has a session (`caller.sessionId`: the `sid` of a token, or the session of
  `@leyyo/caller-session` with `@CallerSession()` or `@CallerSessionId()` on the call), the token is bound to it:
  `<random>.<binding>`, the binding being the session id and the random part protected by the
  key ring for the purpose `caller.csrf` when `@leyyo/protect` is set up (the session id is not
  readable in the token), else their HMAC-SHA256 made with the first cookie secret; a binding of
  the secrets is still accepted while they are set. A call of the session refuses a token of another session or of none, and a page of the
  session replaces such a token. A call without a session takes any token of its cookie.
- A sign-in changes the session, so the token the sign-in call came with (bound to no or the old
  session) no longer fits: the next call that changes something would be refused (403) until a
  safe call gave the page a new one. `session.regenerate()` and `session.destroy()` of
  `@leyyo/caller-session` renew the token on their own (through `sessionChanges` of
  `@leyyo/caller`), in an HTTP call while `CALLER_CSRF` is not `off`: a new token bound to the new
  session (unbound after `destroy()`), in the cookie and `csrfContext.token`; answer it in the
  body, as a page does.
  ```ts
  @Post('/login')
  @CallerCsrf()
  async login(input: LoginDto, ctx: HandlerContext): Promise<{ csrfToken: string }> {
    await signIn(input, ctx); // sessions.of(ctx).regenerate(), ...
    return { csrfToken: csrfGuard.token(ctx) }; // the token regenerate() renewed
  }
  ```
- A sign-in that moves `caller.sessionId` another way (the session of a token,
  `@leyyo/security-jwt`) calls `csrfGuard.renew(ctx)` after it and answers the token it returns.
  Calling it after the session package already renewed the token is harmless: the last token
  wins.
- With the session package, `regenerate()` and `destroy()` need `CALLER_COOKIE_SECRETS` or
  `@leyyo/protect` while this package is loaded: without them they fail with
  `leyyo.caller.cookie.no-secret`.
- `GET`, `HEAD` and `OPTIONS` are never checked (`CALLER_CSRF_SAFE_METHODS`; caller-t353).
- Fetch Metadata first (W3C Fetch Metadata Request Headers, a resource isolation policy): a
  browser says where a call comes from in `Sec-Fetch-Site`, a header no page can set. A call that
  changes something with `same-origin` (the page's own origin) or `none` (started by the user)
  passes without a token; one with `cross-site` is refused with `CrossSiteRequestError` (403,
  params `site`, `mode`, `dest`), also with a good token and also as a navigation (a cross-site
  form post is the classic CSRF), unless its `Origin` is in `CALLER_CSRF_CROSS_SITE_ORIGINS`.
  `same-site` (a sibling subdomain: an app on `app.example.com` calling `api.example.com`), an
  allowed origin, an unknown value and a browser or client without the header fall back to the
  token, as before (caller-t281 to caller-t283). `CALLER_CSRF_SHOULD_USE_FETCH_METADATA=false`
  checks the token only (caller-t284). A call that passed by Fetch Metadata has no token in
  `csrfContext.token` unless it read one (`csrfGuard.token(ctx)`).
- The `Origin` as a second line of defence, for a browser that sends no `Sec-Fetch-Site` (one
  from before 2023): a call that changes something whose `Origin` is `null` or another origin than
  the call's own (its `Host`, or the first `X-Forwarded-Host` of a proxy in front; default ports
  left out) is refused with `CrossSiteRequestError` (params `site` empty, `mode`, `dest`,
  `origin`) before the token is looked at, unless it is in `CALLER_CSRF_CROSS_SITE_ORIGINS`
  (caller-t386). It only refuses: the token stays required for a call from the own origin, and a
  call without `Origin` (a client that is no browser) is left to the token. A call with a known
  `Sec-Fetch-Site` is decided by it, so a sibling subdomain (`same-site`) is not refused by its
  `Origin`; on such an old browser, list the sibling's origin in `CALLER_CSRF_CROSS_SITE_ORIGINS`.
  `CALLER_CSRF_SHOULD_CHECK_ORIGIN=false` leaves the `Origin` to the token (caller-t387).
- Calls of other services (no browser, no cookie) need no CSRF protection; keep it on the routes
  browsers call.

| Key                                     | Default            | What                                                 |
| --------------------------------------- | ------------------ | ---------------------------------------------------- |
| `CALLER_CSRF`                           | on                 | `off`: every call passes                             |
| `CALLER_CSRF_COOKIE_NAME`               | `csrf`             | the cookie of the token (`__Host-`)                  |
| `CALLER_CSRF_HEADER_NAME`               | `Csrf-Token`       | the header the token comes back in                   |
| `CALLER_CSRF_FIELD_NAME`                | `_csrf`            | the form field it comes back in                      |
| `CALLER_CSRF_SAFE_METHODS`              | `GET;HEAD;OPTIONS` | methods that are never checked                       |
| `CALLER_CSRF_SHOULD_USE_FETCH_METADATA` | `true`             | `Sec-Fetch-Site` decides first                       |
| `CALLER_CSRF_CROSS_SITE_ORIGINS`        | none               | cross-site origins the token decides for             |
| `CALLER_CSRF_SHOULD_CHECK_ORIGIN`       | `true`             | a foreign `Origin` without Fetch Metadata is refused |
