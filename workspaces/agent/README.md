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

Chromium-based browsers send a reduced `User-Agent` (a frozen version and OS, `K` as the model
on Android) and the low-entropy User-Agent Client Hints (W3C) on every HTTPS request:
`Sec-CH-UA`, `Sec-CH-UA-Platform` and `Sec-CH-UA-Mobile`. They win over the agent: the browser is
the significant brand (`Microsoft Edge` as `Edge`, `Google Chrome` as `Chrome`, never the GREASE
brand), the OS the platform (`macOS` as `Mac OS`), and `?1` makes the device `mobile`; a hint
that is not well-formed is ignored (caller-t285 to caller-t287). The package sends no
`Accept-CH`: these three come without it, and the high-entropy hints it would ask for (full
version, platform version, model) are fingerprinting surface the caller fields do not need.
`agentParser.parse(userAgent, { brands, platform, mobile })` works outside a call too.

Behind a gateway that sends the caller fields in one header (`@leyyo/caller-gateway`), this
enricher reads nothing while `@CallerFromGateway` is on; the fields come from the header.

## Settings

| Key                             | Default      | What               |
| ------------------------------- | ------------ | ------------------ |
| `CALLER_AGENT`                  | on           | `off` turns it off |
| `CALLER_AGENT_HEADER`           | `User-Agent` | the header read    |
| `CALLER_AGENT_HAS_CLIENT_HINTS` | `true`       | read `Sec-CH-UA*`  |

Parsed agents are kept (the last 1000); `agentParser.parse(value)` works outside a call too.
