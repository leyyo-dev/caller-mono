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

# @leyyo/caller-csrf

CSRF protection for routes that browsers call with cookies: a double-submit token. The page gets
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

- The cookie is signed with `CALLER_COOKIE_SECRETS` of `@leyyo/caller-cookie`, which must be set.
- `GET`, `HEAD` and `OPTIONS` are never checked (`CALLER_CSRF_SAFE_METHODS`).
- Calls of other services (no browser, no cookie) need no CSRF protection; keep it on the routes
  browsers call.

| Key                        | Default            | What                               |
| -------------------------- | ------------------ | ---------------------------------- |
| `CALLER_CSRF`              | on                 | `off`: every call passes           |
| `CALLER_CSRF_COOKIE_NAME`  | `csrf`             | the cookie of the signed token     |
| `CALLER_CSRF_HEADER_NAME`  | `Csrf-Token`       | the header the token comes back in |
| `CALLER_CSRF_SAFE_METHODS` | `GET;HEAD;OPTIONS` | methods that are never checked     |
