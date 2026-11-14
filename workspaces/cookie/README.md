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

                              ░██       ░██
                              ░██
 ░███████  ░███████  ░███████ ░██    ░██░██ ░███████
░██    ░██░██    ░██░██    ░██░██   ░██ ░██░██    ░██
░██       ░██    ░██░██    ░██░███████  ░██░█████████
░██    ░██░██    ░██░██    ░██░██   ░██ ░██░██
 ░███████  ░███████  ░███████ ░██    ░██░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

# @leyyo/caller-cookie

Cookies of an HTTP call: the cookies of the request, read and the signed ones verified, and the
secure defaults of every cookie the answer sets. A WebSocket message reads the cookies of the
upgrade request of its connection; it sets none. It wraps `cookie` and `cookie-signature`.

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerCookie, cookieJar, HTTP_COOKIES } from '@leyyo/caller-cookie';

pipeline.use(registry.get(CallerCookie)); // every call; or @CallerCookie() on a route

// In a handler (`ctx` is its HandlerContext):
const { plain, signed } = ctx.find(HTTP_COOKIES) ?? cookieJar.read(ctx);
cookieJar.set(ctx, 'theme', 'dark', { maxAge: 86_400 }); // with the defaults
cookieJar.setSigned(ctx, 'session', sessionId); // `s:` + signature of the first secret
cookieJar.clear(ctx, 'theme');
```

- `@CallerCookie()` reads the `Cookie` header into `HTTP_COOKIES`: `plain` holds every cookie,
  `signed` the ones whose signature a secret verifies (without the signature). It also gives the
  answer's `setCookie` the defaults, so `ctx.find(HTTP_RESPONSE).setCookie(...)` gets them too.
- `cookieJar.set`, `clear` and `setSigned` write with the defaults also on a route without the
  middleware; outside an HTTP call they are a developer error (`leyyo.caller.cookie.no-answer`).
- The defaults fill only what a cookie does not give itself. With `CALLER_COOKIE=off` the
  section's own defaults (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`) still fill them in
  `cookieJar`; `cookieJar.defaults` answers them.

| Key                          | Default | What                                                                              |
| ---------------------------- | ------- | --------------------------------------------------------------------------------- |
| `CALLER_COOKIE`              | on      | `off`: the middleware neither reads nor changes them                              |
| `CALLER_COOKIE_IS_SECURE`    | `true`  | `Secure`; `SameSite=None` sets it always                                          |
| `CALLER_COOKIE_IS_HTTP_ONLY` | `true`  | `HttpOnly`                                                                        |
| `CALLER_COOKIE_SAME_SITE`    | `lax`   | `lax`, `strict` or `none` (`CookieSameSite`); another value fails the config load |
| `CALLER_COOKIE_PATH`         | `/`     | `Path`                                                                            |
| `CALLER_COOKIE_DOMAIN`       | none    | `Domain`                                                                          |
| `CALLER_COOKIE_SECRETS`      | none    | secrets of signed cookies, newest first (`;`); secret                             |
