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
caller.deviceId; // '5b0f0f0e-...', when the app sends one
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

## The device id

`caller.deviceId` is the id the caller's app made for its device: a UUID the front end or the mobile
app creates once, keeps (`localStorage`, the app's storage) and sends with every call.

```http
Device-Id: 5b0f0f0e-9f3a-4c51-8a52-3f8f3a1f2c77
```

```ts
// in the browser, once
const id = localStorage.getItem('device-id') ?? crypto.randomUUID();
localStorage.setItem('device-id', id);
```

- Any version of UUID is taken, in lower case; anything else is left out and the call goes on
  (caller-t514).
- It is personal data: masked in logs, and it never travels in `baggage`. Behind a gateway the
  `Caller` header carries it as `device-id` (caller-t515).
- It proves nothing. A client can send any id and a cleared browser makes a new one, so use it to
  notice a new device, to count or to group, never to let somebody in.
- A browser on another origin may send it only when CORS allows the header (`Device-Id`).

Behind a gateway that sends the caller fields in one header (`@leyyo/caller-gateway`), this
enricher reads nothing while `@CallerFromGateway` is on; the fields come from the header.

## Settings

| Key                             | Default      | What                                     |
| ------------------------------- | ------------ | ---------------------------------------- |
| `CALLER_AGENT`                  | on           | `off` turns it off                       |
| `CALLER_AGENT_HEADER`           | `User-Agent` | the header read                          |
| `CALLER_AGENT_DEVICE_HEADER`    | `Device-Id`  | the header of the device id; empty: none |
| `CALLER_AGENT_HAS_CLIENT_HINTS` | `true`       | read `Sec-CH-UA*`                        |

Parsed agents are kept (the last 1000); `agentParser.parse(value)` works outside a call too.
