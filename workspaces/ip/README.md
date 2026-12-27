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
query (caller-t136). The country and time zone (`caller.country`, `caller.timeZone`) come from
`geoip-lite` with `CALLER_IP_GEO=true`; its data holds about 104 MiB of buffers from the first
lookup on, so the lookup is off by default (caller-t491) and geoip-lite is not re-exported. Without
it both fields stay unset: a date formatted with `caller.timeZone ?? 'UTC'` is in UTC for a caller
without a `Timezone` header, and a gateway with `CallerIp` passes neither on.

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

| Key                           | Default           | What                                                                                               |
| ----------------------------- | ----------------- | -------------------------------------------------------------------------------------------------- |
| `CALLER_IP`                   | on                | `off` turns it off                                                                                 |
| `CALLER_IP_TRUSTED_PROXIES`   | empty             | proxies whose forwarded headers are believed                                                       |
| `CALLER_IP_FORWARDED_HEADERS` | `X-Forwarded-For` | the headers the proxies write: `X-Forwarded-For`, `Forwarded` or both                              |
| `CALLER_IP_CLIENT_HEADER`     | empty             | a header with the client address (`CF-Connecting-IP`), believed only from a trusted proxy          |
| `CALLER_IP_KNOWN`             | empty             | addresses of our own: `caller.isKnownIp`                                                           |
| `CALLER_IP_VPN`               | empty             | addresses of VPNs: `caller.isVpn`                                                                  |
| `CALLER_IP_GEO`               | `false`           | looks up the country and time zone (`caller.country`, `caller.timeZone`); about 104 MiB of buffers |

In code: `ipResolver.settings.configure({ trustedProxies: ['10.0.0.0/8'] })`; code wins over the
environment.

## Forwarded headers

The walk starts at the peer of the call (`CALL_REQUEST.peer` of `@leyyo/core`): the connection's
own address, which every provider of leyyo/server-mono takes from the socket (or, on a function
platform, from what its front end saw), never `CALL_REQUEST.ip`, which a framework's trust-proxy
setting (Express's `trust proxy`, which the GCP Functions Framework turns on; Fastify's
`trustProxy`) takes from the client's own `X-Forwarded-For` (caller-t219, caller-t220). Without a trusted proxy the peer is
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
- A port next to an address is dropped, in both headers and in the client header
  (`203.0.113.7:51234`, as Azure's gateways write it, `[2001:db8::1]:443`; caller-t445,
  caller-t446). An IPv6 address with a port needs its brackets. `X-Forwarded-For` and the client
  header also take one without them when the text is no address itself (`2001:db8::1:51234`;
  caller-t463); a port of up to four digits after a shortened address (`2001:db8::1:443`) reads as
  part of the address, since nothing tells them apart. Make the proxy write the brackets.
- An `unknown` or obfuscated (`for=_hidden`) node, an element without `for` and a malformed
  element are hops that are not trusted: when the walk reaches one, the address is unknown and
  `caller.ip` stays unset.

**The scheme** (security-7). Behind an ingress that ends TLS the socket of the service is plain
HTTP for a call the client made over HTTPS. When the package is imported it registers
`ipResolver.forwardedTls` with `requestTls` of `@leyyo/core`: when the connection's address is a
trusted proxy, the scheme is the last entry of `X-Forwarded-Proto` (read with `X-Forwarded-For`) or
the `proto` of the last element of `Forwarded`, the one the nearest proxy wrote; when both are read
and they disagree, or the peer is no trusted proxy, the transport's own `CallRequest.isTls` counts
(caller-t407). `@leyyo/security-basic` refuses Basic credentials that came in plain text by it.
Make the nearest proxy write the scheme the client used (nginx ingress behind a load balancer:
`use-forwarded-headers`), not its own.

- `Forwarded` is split at every `,` and `;`, also inside quotes (a node never holds them): a quote
  the client leaves open cannot swallow the element its proxy appends (caller-t144).

**Behaviour change (2026-12-24):** before, an address with a port in `X-Forwarded-For` left
`caller.ip` unset, and one in the client header was ignored.

## IPv4 inside IPv6

`caller.ip` is always in the form of `ipAddress.normalize` of `@leyyo/caller`: an IPv6 address
that carries an IPv4 address is that IPv4 address, in all three forms, dotted or in hex
(caller-t317, caller-t318):

| Form       | Example              | `caller.ip` |
| ---------- | -------------------- | ----------- |
| mapped     | `::ffff:192.0.2.1`   | `192.0.2.1` |
| translated | `::ffff:0:192.0.2.1` | `192.0.2.1` |
| compatible | `::192.0.2.1`        | `192.0.2.1` |

The unspecified (`::`) and loopback (`::1`) addresses stay as they are. The same form is taken for
the socket peer, every hop of `X-Forwarded-For` and `Forwarded`, the client header, the entries of
`CALLER_IP_TRUSTED_PROXIES`, `CALLER_IP_KNOWN` and `CALLER_IP_VPN` (`::10.0.0.0/104` is
`10.0.0.0/8`), `ipResolver.classify` and `ipResolver.locate`, so `caller.ip`, the lists, the
location and the rate limit of `@leyyo/caller-limit` never disagree (caller-t319, caller-t320).

Behaviour change (2026-12-02): before, only the mapped form was turned into IPv4; a translated or
compatible address stayed in `caller.ip` as it came, missed IPv4 entries of the lists, and was
neither trusted as a proxy nor accepted as a list entry. Tests: caller-t316 (the forms),
caller-t317 (the socket peer), caller-t318 (behind a trusted proxy), caller-t319 (the lists and
the location), caller-t320 (with the rate limit), caller-t321 (the trusted gateways of
`@leyyo/caller-gateway`).
