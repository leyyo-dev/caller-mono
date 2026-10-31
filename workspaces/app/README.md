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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/caller-app

The calling mobile app from its `App` header (`App: sales-mobile/2.4.1`), with minimum versions
compared by `semver` (re-exported). An app older than its minimum gets the version it needs in the
`App-Expected-Version` answer header; refusing the call is up to the service.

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

## Settings

| Key                        | Default                | What                                                  |
| -------------------------- | ---------------------- | ----------------------------------------------------- |
| `CALLER_APP`               | on                     | `off` turns it off                                    |
| `CALLER_APP_HEADER`        | `App`                  | the header read, `<name>/<version>`                   |
| `CALLER_APP_KNOWN`         | empty                  | names of our own apps (`sales-mobile;sales-tablet`)   |
| `CALLER_APP_MINIMUM`       | empty                  | the lowest version of each app (`sales-mobile=2.0.0`) |
| `CALLER_APP_ANSWER_HEADER` | `App-Expected-Version` | the answer header for an outdated app; empty: none    |

In code: `appParser.settings.configure({ minimum: { 'sales-mobile': '2.0.0' } })`; code wins over
the environment.
