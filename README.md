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

░█████████████  ░███████ ░████████  ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 monorepo

🟦 typescript

🟥 x-monorepo

# @leyyo/caller-mono

Who is calling, for the Leyyo platform on Node.js. Middleware that read the caller's headers
(language, user agent, IP address, app, origin) and write what they find into the context of the
call; cookies, sessions, CSRF tokens, rate limits and idempotent calls; plus the reference data of countries,
currencies and time zones.

| Workspace                        | Package                             | What                                                                                                                                                               |
| -------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `workspaces/base`                | `@leyyo/caller`                     | the `caller` context fields, the header reader (with the query stand-in), the session changes (`sessionChanges`), the shared parts                                 |
| `workspaces/geo`                 | `@leyyo/caller-geo`                 | countries, currencies, time zones and their validators                                                                                                             |
| `workspaces/language`            | `@leyyo/caller-language`            | `@CallerLanguage`: `Accept-Language`, and the caller's time zone from the `Timezone` header                                                                        |
| `workspaces/agent`               | `@leyyo/caller-agent`               | `@CallerAgent`: `User-Agent` and the User-Agent Client Hints (`Sec-CH-UA`, `-Platform`, `-Mobile`)                                                                 |
| `workspaces/ip`                  | `@leyyo/caller-ip`                  | `@CallerIp`: the client address behind trusted proxies (`X-Forwarded-For`, `Forwarded`), its country and time zone                                                 |
| `workspaces/app`                 | `@leyyo/caller-app`                 | `@CallerApp`: the calling mobile app and its minimum version; `@CallerAppCheck` refuses outdated apps                                                              |
| `workspaces/origin`              | `@leyyo/caller-origin`              | `@CallerOrigin`: `Origin` / `Referer` and the kind of the host; `@CallerOriginCheck` refuses forbidden hosts                                                       |
| `workspaces/gateway`             | `@leyyo/caller-gateway`             | `@CallerFromGateway`: the caller fields a gateway sends in one header (`Caller`); `callerGateway` writes it on the gateway                                         |
| `workspaces/cookie`              | `@leyyo/caller-cookie`              | `@CallerCookie`: cookies read and signed (encrypted with `@leyyo/protect` when set up), the secure defaults of the answer's cookies                                |
| `workspaces/limit`               | `@leyyo/caller-limit`               | `@RateLimit`: rate limiting and slowing down, in memory or in Redis; `RateLimit` and `RateLimit-Policy` headers, 429 with `Retry-After`                            |
| `workspaces/session`             | `@leyyo/caller-session`             | `@CallerSession`: sessions, their id in a signed cookie, kept in memory or a durable store                                                                         |
| `workspaces/csrf`                | `@leyyo/caller-csrf`                | `@CallerCsrf`: CSRF protection by Fetch Metadata (`Sec-Fetch-Site`) first, then a double-submit token (`Csrf-Token`)                                               |
| `workspaces/idempotency`         | `@leyyo/caller-idempotency`         | `@Idempotent`: the `Idempotency-Key` header; a repeat gets the first answer, 422 with another body, 409 while it runs; the memory idempotency store (experimental) |
| `workspaces/testing`             | `@leyyo/caller-testing`             | the shared idempotency and session store tests (Vitest, `@leyyo/caller-testing/suite`), for tests only (experimental)                                              |
| `workspaces/idempotency-records` | `@leyyo/caller-idempotency-records` | the durable idempotency store on the system records of `@leyyo/record`, on any record store (experimental)                                                         |
| `workspaces/session-records`     | `@leyyo/caller-session-records`     | the durable session store on the system records of `@leyyo/record`, on any record store (experimental)                                                             |

## Commands

| Command                    | What                                                           |
| -------------------------- | -------------------------------------------------------------- |
| `npm run check`            | types, lint, format, knip and tests of every workspace         |
| `npm run fix`              | formats and fixes lint findings                                |
| `npm run build`            | builds every workspace into its `dist/`                        |
| `npm run test:dist`        | tests the built `dist/` output                                 |
| `leyyo commit "<message>"` | commits, raising the version of every workspace when needed    |
| `leyyo publish`            | pushes, tests, builds and publishes to Verdaccio what it lacks |

See `CONTRIBUTING.md` for the rules of the repository, `docs/design.md` for the decisions and
`docs/todo.md` of leyyo/common-mono for what comes next.
