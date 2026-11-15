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
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 headers

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/caller

The base of the Leyyo caller middleware. Each middleware package (`@leyyo/caller-language`,
`-agent`, `-ip`, `-app`, `-origin`) writes its fields into `caller`, the context of the running
call; services read them anywhere below the handler and never read the headers themselves.

```ts
import { caller } from '@leyyo/caller';

caller.language; // 'tr'
caller.deviceType; // 'mobile'
caller.ip; // personal data: masked in logs
```

## Header values in the query

Clients that cannot send headers (WebSocket upgrades, links) put them in the query with a prefix:
`?--accept-language=tr` stands for `Accept-Language: tr`. A header always wins over the query.
`Origin` and `Referer` never come from the query: a link could choose where the call seems to come
from and pass `@CallerOriginCheck()`.

| Key                   | Default | What                               |
| --------------------- | ------- | ---------------------------------- |
| `CALLER_QUERY`        | on      | `off` turns the query stand-in off |
| `CALLER_QUERY_PREFIX` | `--`    | what a query key starts with       |

In code: `callerHeaders.query.configure({ prefix: 'h.' })`; code wins over the environment.

## Own middleware

`defineCallerEnricher(fqn, (ctx) => { ... })` defines a middleware like the packages do: it runs
in HTTP, GraphQL, WebSocket and gRPC calls (`CALLER_CONTEXTS`), on the caller's request
(`CALL_REQUEST` of `@leyyo/core`; a WebSocket message reads the upgrade request of its connection,
a gRPC call its metadata), and never ends one (an error is logged as a
warning). `callerHeaders.read(ctx,
name)` reads a header or its query stand-in, `CallerSettings` holds a config section with the
settings given in code, `LruCache` keeps costly results (at most `maxSize`, 1,000 by default; the entries it forgets are counted in `evicted`).
