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

                                         ░██
                                         ░██
 ░██████  ░████████ ░███████ ░████████░████████
      ░██░██    ░██░██    ░██░██    ░██  ░██
 ░███████░██    ░██░█████████░██    ░██  ░██
░██   ░██░██   ░███░██       ░██    ░██  ░██
 ░█████░██░█████░██ ░███████ ░██    ░██   ░████
                ░██
          ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 user-agent
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-agent

Browser, operating system, device, engine and CPU of the caller from `User-Agent`, parsed with
`ua-parser-js` (re-exported as `UAParser`). It stays on ua-parser-js 1.x, the last MIT-licensed
line; 2.x is AGPL.

## Setup

```bash
npm install @leyyo/core @leyyo/server @leyyo/caller @leyyo/caller-agent
```

Put it on a controller or a route, or add it for every call at startup:

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerAgent } from '@leyyo/caller-agent';

pipeline.use(registry.get(CallerAgent));
```

Services read `caller`, never the headers:

```ts
import { caller } from '@leyyo/caller';

caller.browser; // 'Chrome'
caller.deviceType; // 'mobile', undefined for a desktop
```

Behind a gateway that sends the caller fields in one header (`@leyyo/caller-gateway`), this
enricher reads nothing while `@CallerFromGateway` is on; the fields come from the header.

## Settings

| Key                   | Default      | What               |
| --------------------- | ------------ | ------------------ |
| `CALLER_AGENT`        | on           | `off` turns it off |
| `CALLER_AGENT_HEADER` | `User-Agent` | the header read    |

Parsed agents are kept (the last 1000); `agentParser.parse(value)` works outside a call too.
