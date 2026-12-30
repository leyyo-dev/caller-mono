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
 ░████████ ░██████░████████░███████ ░██    ░██    ░██░██████ ░██    ░██
░██    ░██      ░██  ░██  ░██    ░██░██    ░██    ░██     ░██░██    ░██
░██    ░██ ░███████  ░██  ░█████████ ░██  ░████  ░██ ░███████░██    ░██
░██   ░███░██   ░██  ░██  ░██         ░██░██ ░██░██ ░██   ░██░██   ░███
 ░█████░██ ░█████░██  ░████░███████    ░███   ░███   ░█████░██░█████░██
       ░██                                                          ░██
 ░███████                                                     ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 gateway
🟩 structured-fields
🟩 baggage
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-gateway

The caller fields from the gateway. Behind a gateway, the gateway works out who is calling once
(language, user agent, IP country with `CALLER_IP_GEO=true`, app, origin) and sends it in one header; the apps behind it
read that header instead of each header one by one. The same package writes the header on the
gateway and reads it in the app, so the format cannot drift between them.

```http
Caller: language=tr, country=TR, time-zone="Europe/Istanbul", is-vpn=?0, device-type=mobile, browser=Safari, browser-version="17.5", device-id="5b0f0f0e-9f3a-4c51-8a52-3f8f3a1f2c77", app-name=sales-mobile, app-version="2.4.1", origin-host="sales.leyyo.dev", origin-kind=known
```

The default format is an RFC 8941 dictionary (Structured Field Values for HTTP, through the
`structured-headers` package, re-exported as `structuredHeaders`) with kebab-case
keys; empty fields are left out. It carries every field of `caller` except the address and the
token's: `ip`, `userId`, `clientId`, `sessionId`, `actorId` and `tenantId` (each app verifies its token
itself).

## Setup

```bash
npm install @leyyo/core @leyyo/caller @leyyo/caller-gateway
```

### In the app behind the gateway

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerFromGateway } from '@leyyo/caller-gateway';

pipeline.use(registry.get(CallerFromGateway));
```

`@CallerFromGateway` writes the fields of the header into `caller` and sets the language of the
call (`callLanguage`) like `@CallerLanguage` does. While it is on, the enrichers of
`@leyyo/caller-language`, `-agent`, `-app` and `-origin` read nothing, wherever they stand in the
pipeline, and `@leyyo/caller-ip` writes only `caller.ip` (from the forwarded headers, as before).
On a route or a controller (`@CallerFromGateway()`) it turns them off only after it, in the calls
it runs in.

A missing header gives no fields and a `debug` line (calls that skip the gateway, such as health
probes, have none); a broken one gives no fields and a warning. The call is never refused for it (caller-t100, caller-t109). The
header is never read from the query (`?--caller=`; caller-t109).

The header carries no signature, so it is believed only from the gateways of
`CALLER_GATEWAY_TRUSTED_PROXIES` (none by default): set it to the addresses the gateway connects
from (`10.0.12.0/24`, `loopback` locally). The peer is `CALL_REQUEST.peer` of `@leyyo/core`, the
connection's own address, never `CALL_REQUEST.ip` (a framework's trust-proxy setting takes that
from the client's `X-Forwarded-For`), so naming the gateway in `X-Forwarded-For` gains a client
nothing (caller-t221). A call from any other peer is read as if the app had no
gateway: its header is ignored (warned at most once a minute) and the header enrichers read their
own headers again, so a client that reaches the app directly cannot write the fields itself
(caller-t112, caller-t114, caller-t345).
Nothing that refuses a call relies on it: refusals (an outdated app, a forbidden origin) happen at the gateway, and the check packages
(`@CallerAppCheck`, `@CallerOriginCheck`) keep reading their own headers.

### On the gateway (a leyyo app)

The gateway runs the caller middleware as usual, then writes the header into every call it sends
on:

```ts
import { callerGateway } from '@leyyo/caller-gateway';

callerGateway.write(headers); // removes any Caller the client sent, then writes its own
callerGateway.header(); // the value alone, for the current caller
```

## Settings

| Key                              | Default  | What                                                                                                                |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------- |
| `CALLER_GATEWAY`                 | on       | `off` turns `@CallerFromGateway` off; the header enrichers read again                                               |
| `CALLER_GATEWAY_HEADER`          | `Caller` | the header the gateway writes and the app reads                                                                     |
| `CALLER_GATEWAY_TRUSTED_PROXIES` | empty    | the gateways (addresses, ranges, `loopback`, `uniquelocal`; separated by `;`) whose header is believed; empty: none |

In code: `callerGateway.settings.configure({ header: 'X-Caller' })`; code wins over the
environment. A header name that is not a token fails the config load.

## Another format

A gateway that is not a leyyo app may send another payload. Give the app (and a leyyo gateway)
its format, once at startup:

```ts
callerGateway.useFormat({
  parse: (value) => JSON.parse(value),
  format: (fields) => JSON.stringify(fields),
});
```

Whatever the format returns is checked before it reaches `caller`: a text field takes a non-empty
string, a boolean field a boolean, `originKind` one of `OriginKindItems`; a value that fails is
left out with a warning. `structuredFieldFormat` is the default, exported for formats that wrap it.

## Onward to other services

The carried fields are marked `propagate` in `caller`, so they travel on to the services this
app calls in the W3C `baggage` header (`propagation` of `@leyyo/core`) over HTTP calls, events and
WebSocket, with no code of this package. A service reads them only when it trusts baggage
(`SERVER_IS_BAGGAGE_TRUSTED`), and as suggestions: a value its own middleware sets replaces them.
A WebSocket connection keeps the values of its upgrade request for its whole life.
