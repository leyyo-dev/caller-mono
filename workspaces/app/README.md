<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██
                    ░██░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████░██████  ░████████ ░████████
░██    ░██      ░██ ░██░██░██    ░██░███░██████  ░██ ░██    ░██░██    ░██
░██        ░███████ ░██░██░█████████░██     ░███████ ░██    ░██░██    ░██
░██    ░██░██   ░██ ░██░██░██       ░██    ░██   ░██ ░███   ░██░███   ░██
 ░███████  ░█████░██░██░██ ░███████ ░██     ░█████░██░██░█████ ░██░█████
                                                     ░██       ░██
                                                     ░██       ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 app
🟩 version
🟩 semver
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-app

The calling mobile app from its `App` header (`App: sales-mobile/2.4.1`), with minimum versions
compared by `semver` (re-exported). An app older than its minimum gets the version it needs in the
`App-Expected-Version` answer header; `@CallerAppCheck()` refuses its call when it is turned on.

## Setup

```bash
npm install @leyyo/core @leyyo/server @leyyo/caller @leyyo/caller-app
```

Put it on a controller or a route, or add it for every call at startup:

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerApp } from '@leyyo/caller-app';

pipeline.use(registry.get(CallerApp));
```

Services read `caller`, never the headers:

```ts
import { caller } from '@leyyo/caller';

caller.appName; // 'sales-mobile'
caller.appVersion; // '2.4.1'
caller.isOutdatedApp; // false
```

Behind a gateway that sends the caller fields in one header (`@leyyo/caller-gateway`), this
enricher reads nothing while `@CallerFromGateway` is on; the fields come from the header.

`@CallerAppCheck()` still reads the `App` header.

## Settings

| Key                        | Default                | What                                                  |
| -------------------------- | ---------------------- | ----------------------------------------------------- |
| `CALLER_APP`               | on                     | `off` turns it off                                    |
| `CALLER_APP_HEADER`        | `App`                  | the header read, `<name>/<version>`                   |
| `CALLER_APP_KNOWN`         | empty                  | names of our own apps (`sales-mobile;sales-tablet`)   |
| `CALLER_APP_MINIMUM`       | empty                  | the lowest version of each app (`sales-mobile=2.0.0`) |
| `CALLER_APP_ANSWER_HEADER` | `App-Expected-Version` | the answer header for an outdated app; empty: none    |
| `CALLER_APP_SHOULD_REFUSE` | `false`                | `@CallerAppCheck()` refuses outdated apps             |

In code: `appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } })`; code wins over
the environment.

## Refusing outdated apps

```ts
import { CallerAppCheck } from '@leyyo/caller-app';

pipeline.use(registry.get(CallerAppCheck)); // or @CallerAppCheck() on a route or controller
```

With `CALLER_APP_SHOULD_REFUSE=true`, a call of an app older than its minimum (or without a
version while it has one) ends with `OutdatedAppError` (403, params `app`, `version`, `minimum`)
and `App-Expected-Version` tells it what to install, in HTTP, GraphQL, WebSocket and gRPC calls.
Off, every call passes. A call without the `App` header (a browser, another service) and an app
without a minimum pass; the check reads the header itself and needs no `@CallerApp()`.
