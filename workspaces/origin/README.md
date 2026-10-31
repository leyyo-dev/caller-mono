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

                  ░██          ░██

 ░███████ ░██░████░██ ░████████░██░████████
░██    ░██░███    ░██░██    ░██░██░██    ░██
░██    ░██░██     ░██░██    ░██░██░██    ░██
░██    ░██░██     ░██░██   ░███░██░██    ░██
 ░███████ ░██     ░██ ░█████░██░██░██    ░██
                            ░██
                      ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 origin
🟩 referer
🟩 cors

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/caller-origin

The host a call comes from, from `Origin` or else `Referer`, and its kind: `known` (ours),
`forbidden`, `dev` (a developer machine) or `other`. It only marks the call; refusing a forbidden
host is up to the service.

## Setup

```bash
npm install @leyyo/core @leyyo/server @leyyo/caller @leyyo/caller-origin
```

Put it on a controller or a route, or add it for every call at startup:

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerOrigin } from '@leyyo/caller-origin';

pipeline.use(registry.get(CallerOrigin));
```

Services read `caller`, never the headers:

```ts
import { caller } from '@leyyo/caller';

caller.originHost; // 'app.leyyo.net'
caller.originKind; // 'known'
```

## Settings

Hosts are separated by `;`; `*.leyyo.net` stands for `leyyo.net` and every subdomain of it.
A forbidden host wins over the other lists.

| Key                       | Default                     | What                        |
| ------------------------- | --------------------------- | --------------------------- |
| `CALLER_ORIGIN`           | on                          | `off` turns it off          |
| `CALLER_ORIGIN_KNOWN`     | empty                       | hosts of our own            |
| `CALLER_ORIGIN_FORBIDDEN` | empty                       | hosts that must not call us |
| `CALLER_ORIGIN_DEV`       | `localhost;127.0.0.1;[::1]` | hosts of developer machines |

In code: `originClassifier.settings.configure({ known: ['*.leyyo.net'] })`; code wins over the
environment.
