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
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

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
caller.timeZone; // 'Europe/Istanbul'; the caller's own `Timezone` header wins (@CallerLanguage)
caller.isVpn; // false
```

Behind a gateway that sends the caller fields in one header (`@leyyo/caller-gateway`), it still
reads the address from the forwarded headers while `@CallerFromGateway` is on, but writes only
`caller.ip`: `country`, `timeZone`, `isKnownIp` and `isVpn` come from the header (and the address
data is not loaded).

## Settings

Lists are separated by `;`; entries are addresses, ranges (`10.0.0.0/8`) or `loopback`,
`linklocal`, `uniquelocal`.

| Key                           | Default           | What                                                                                      |
| ----------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| `CALLER_IP`                   | on                | `off` turns it off                                                                        |
| `CALLER_IP_TRUSTED_PROXIES`   | empty             | proxies whose forwarded headers are believed                                              |
| `CALLER_IP_FORWARDED_HEADERS` | `X-Forwarded-For` | the headers the proxies write: `X-Forwarded-For`, `Forwarded` or both                     |
| `CALLER_IP_CLIENT_HEADER`     | empty             | a header with the client address (`CF-Connecting-IP`), believed only from a trusted proxy |
| `CALLER_IP_KNOWN`             | empty             | addresses of our own: `caller.isKnownIp`                                                  |
| `CALLER_IP_VPN`               | empty             | addresses of VPNs: `caller.isVpn`                                                         |
| `CALLER_IP_GEO`               | `true`            | looks up the country and time zone                                                        |

In code: `ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] })`; code wins over the
environment.

## Forwarded headers

The walk starts at the peer of the call (`CALL_REQUEST.peer` of `@leyyo/core`): the connection's
own address, which every provider of leyyo/server-mono takes from the socket (or, on a function
platform, from what its front end saw), never `CALL_REQUEST.ip`, which a framework's trust-proxy
setting (Express's `trust proxy`, which the GCP Functions Framework turns on; Fastify's
`trustProxy`) takes from the client's own `X-Forwarded-For`. Without a trusted proxy the peer is
the client, and no forwarded header is read; a call without a peer gets no `caller.ip`. Leave the
frameworks' trust-proxy settings off: this walk replaces them.

Behind trusted proxies the address is the last hop, read from the right, that is not a trusted
proxy, in `X-Forwarded-For` or `Forwarded` (RFC 7239): `for=192.0.2.60;proto=https`,
`for="[2001:db8:cafe::17]:4711"`, several elements and several headers (joined by `,`).

- Only the headers of `CALLER_IP_FORWARDED_HEADERS` are read; set the one your proxies write
  (`Forwarded` for a proxy that writes only it). A header the proxies leave alone passes through
  from the client as it is, so reading it would let the client choose its address.
- With both listed (every proxy writes both) and both sent, they must name the same address;
  otherwise neither is believed and the connection's address is taken.
- An `unknown` or obfuscated (`for=_hidden`) node, an element without `for` and a malformed
  element are hops that are not trusted: when the walk reaches one, the address is unknown and
  `caller.ip` stays unset.
- `Forwarded` is split at every `,` and `;`, also inside quotes (a node never holds them): a quote
  the client leaves open cannot swallow the element its proxy appends.
