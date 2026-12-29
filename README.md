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

_Reusable middleware for the call lifecycle._

🟩 leyyo
🟩 monorepo

🟦 typescript

🟥 x-monorepo

# @leyyo/caller-mono

Who is calling, for the Leyyo platform on Node.js. Middleware that read the caller's headers
(language, user agent, IP address, app, origin) and write what they find into the context of the
call; cookies, sessions, CSRF tokens, rate limits and idempotent calls; plus the reference data of countries,
currencies and time zones.

| Workspace                                                                                                | Package                                                                                                | What                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [base](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/base)                               | [`@leyyo/caller`](https://www.npmjs.com/package/@leyyo/caller)                                         | the `caller` context fields, the header reader (with the query stand-in), the session changes (`sessionChanges`), the shared parts                                                                   |
| [geo](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/geo)                                 | [`@leyyo/caller-geo`](https://www.npmjs.com/package/@leyyo/caller-geo)                                 | countries, currencies, time zones and their validators                                                                                                                                               |
| [language](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/language)                       | [`@leyyo/caller-language`](https://www.npmjs.com/package/@leyyo/caller-language)                       | `@CallerLanguage`: `Accept-Language`, and the caller's time zone from the `Timezone` header                                                                                                          |
| [agent](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/agent)                             | [`@leyyo/caller-agent`](https://www.npmjs.com/package/@leyyo/caller-agent)                             | `@CallerAgent`: `User-Agent` and the User-Agent Client Hints (`Sec-CH-UA`, `-Platform`, `-Mobile`)                                                                                                   |
| [ip](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/ip)                                   | [`@leyyo/caller-ip`](https://www.npmjs.com/package/@leyyo/caller-ip)                                   | `@CallerIp`: the client address behind trusted proxies (`X-Forwarded-For`, `Forwarded`), its country and time zone                                                                                   |
| [app](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/app)                                 | [`@leyyo/caller-app`](https://www.npmjs.com/package/@leyyo/caller-app)                                 | `@CallerApp`: the calling mobile app and its minimum version; `@CallerAppCheck` refuses outdated apps                                                                                                |
| [origin](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/origin)                           | [`@leyyo/caller-origin`](https://www.npmjs.com/package/@leyyo/caller-origin)                           | `@CallerOrigin`: `Origin` / `Referer` and the kind of the host; `@CallerOriginCheck` refuses forbidden hosts                                                                                         |
| [gateway](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/gateway)                         | [`@leyyo/caller-gateway`](https://www.npmjs.com/package/@leyyo/caller-gateway)                         | `@CallerFromGateway`: the caller fields a gateway sends in one header (`Caller`); `callerGateway` writes it on the gateway                                                                           |
| [cookie](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/cookie)                           | [`@leyyo/caller-cookie`](https://www.npmjs.com/package/@leyyo/caller-cookie)                           | `@CallerCookie`: cookies read and signed (encrypted with `@leyyo/protect` when set up), the secure defaults of the answer's cookies                                                                  |
| [limit](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/limit)                             | [`@leyyo/caller-limit`](https://www.npmjs.com/package/@leyyo/caller-limit)                             | `@RateLimit`: rate limiting and slowing down, in memory or in Redis; `RateLimit` and `RateLimit-Policy` headers, 429 with `Retry-After`                                                              |
| [session](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/session)                         | [`@leyyo/caller-session`](https://www.npmjs.com/package/@leyyo/caller-session)                         | `@CallerSession`: sessions, their id in a signed cookie, kept in memory or a durable store                                                                                                           |
| [csrf](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/csrf)                               | [`@leyyo/caller-csrf`](https://www.npmjs.com/package/@leyyo/caller-csrf)                               | `@CallerCsrf`: CSRF protection by Fetch Metadata (`Sec-Fetch-Site`) first, then a double-submit token (`Csrf-Token`)                                                                                 |
| [idempotency](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/idempotency)                 | [`@leyyo/caller-idempotency`](https://www.npmjs.com/package/@leyyo/caller-idempotency)                 | `@Idempotent`: the `Idempotency-Key` header; a repeat gets the first answer, 422 with another body, 409 while it runs; the memory idempotency store (experimental)                                   |
| [testing](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/testing)                         | [`@leyyo/caller-testing`](https://www.npmjs.com/package/@leyyo/caller-testing)                         | the shared idempotency and session store tests (Vitest, `@leyyo/caller-testing/suite`), for tests only (experimental)                                                                                |
| [idempotency-records](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/idempotency-records) | [`@leyyo/caller-idempotency-records`](https://www.npmjs.com/package/@leyyo/caller-idempotency-records) | the durable idempotency store on the system records of `@leyyo/record`, on any record store (experimental)                                                                                           |
| [session-records](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/session-records)         | [`@leyyo/caller-session-records`](https://www.npmjs.com/package/@leyyo/caller-session-records)         | the durable session store on the system records of `@leyyo/record`, on any record store (experimental)                                                                                               |
| [types](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/types)                             | [`@leyyo/caller-types`](https://www.npmjs.com/package/@leyyo/caller-types)                             | Types of the Leyyo caller packages, for Node.js and front ends alike: currency codes and the exchange currencies                                                                                     |
| [cache](https://github.com/leyyo-dev/caller-mono/tree/main/workspaces/cache)                             | [`@leyyo/caller-cache`](https://www.npmjs.com/package/@leyyo/caller-cache)                             | Caller middleware of the Leyyo platform: a response cache of GET routes by route, query and the caller's isolation, with ETag, 304 and Cache-Control, kept in a @leyyo/cache connection or in memory |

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
