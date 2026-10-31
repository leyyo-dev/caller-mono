<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██                     ░██
                    ░██░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████   ░██░████████
░██    ░██      ░██ ░██░██░██    ░██░███░██████░██░██    ░██
░██        ░███████ ░██░██░█████████░██        ░██░██    ░██
░██    ░██░██   ░██ ░██░██░██       ░██        ░██░███   ░██
 ░███████  ░█████░██░██░██ ░███████ ░██        ░██░██░█████
                                                  ░██
                                                  ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 ip
🟩 geoip
🟩 proxy

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

# @leyyo/caller-ip

The real IP address of the caller, its country and time zone. Forwarded headers are believed only
from trusted proxies (`proxy-addr`, re-exported as `proxyAddr`); without them the connection's own
address is taken, so a caller cannot choose its address. The address is never taken from the
query. The country and time zone come from `geoip-lite`; its data takes about 100 MB of memory
and is loaded on the first lookup, so geoip-lite is not re-exported.

## Setup

```bash
npm install @leyyo/core @leyyo/server @leyyo/caller @leyyo/caller-ip
```

Put it on a controller or a route, or add it for every call at startup:

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerIp } from '@leyyo/caller-ip';

pipeline.use(registry.get(CallerIp));
```

Services read `caller`, never the headers:

```ts
import { caller } from '@leyyo/caller';

caller.ip; // '203.0.113.7', personal data: masked in logs
caller.country; // 'TR'
caller.timeZone; // 'Europe/Istanbul'
caller.isVpn; // false
```

## Settings

Lists are separated by `;`; entries are addresses, ranges (`10.0.0.0/8`) or `loopback`,
`linklocal`, `uniquelocal`.

| Key                         | Default | What                                                                                      |
| --------------------------- | ------- | ----------------------------------------------------------------------------------------- |
| `CALLER_IP`                 | on      | `off` turns it off                                                                        |
| `CALLER_IP_TRUSTED_PROXIES` | empty   | proxies whose `X-Forwarded-For` is believed                                               |
| `CALLER_IP_CLIENT_HEADER`   | empty   | a header with the client address (`CF-Connecting-IP`), believed only from a trusted proxy |
| `CALLER_IP_KNOWN`           | empty   | addresses of our own: `caller.isKnownIp`                                                  |
| `CALLER_IP_VPN`             | empty   | addresses of VPNs: `caller.isVpn`                                                         |
| `CALLER_IP_GEO`             | `true`  | looks up the country and time zone                                                        |

In code: `ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] })`; code wins over the
environment. Only `X-Forwarded-For` is read, not `Forwarded` (RFC 7239).
