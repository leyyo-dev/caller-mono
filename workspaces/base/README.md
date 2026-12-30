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
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 headers
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller

The base of the Leyyo caller middleware. Each middleware package (`@leyyo/caller-language`,
`-agent`, `-ip`, `-app`, `-origin`) writes its fields into `caller`, the context of the running
call; services read them anywhere below the handler and never read the headers themselves.

```ts
import { caller } from '@leyyo/caller';

caller.language; // 'tr'
caller.deviceType; // 'mobile'
caller.ip; // personal data: masked in logs
```

## Header values in the query

Clients that cannot send headers (WebSocket upgrades, links) put them in the query with a prefix:
`?--accept-language=tr` stands for `Accept-Language: tr`. A header always wins over the query (caller-t49).
Some headers never come from the query, whoever reads them (caller-t52, caller-t53):

- `Origin` and `Referer`: a link could choose where the call seems to come from and pass
  `@CallerOriginCheck()`; the same for `Forwarded`, `X-Forwarded-For` and `X-Real-Ip`, so the
  IP address never comes from the query either (caller-t53).
- `Authorization`, `Proxy-Authorization` and `Cookie`: a credential in a URL ends up in access
  logs, proxy logs, the browser's history and the `Referer` of the next call. A WebSocket client
  that cannot send headers authenticates with its first message after the upgrade.

| Key                   | Default | What                               |
| --------------------- | ------- | ---------------------------------- |
| `CALLER_QUERY`        | on      | `off` turns the query stand-in off |
| `CALLER_QUERY_PREFIX` | `--`    | what a query key starts with       |

In code: `callerHeaders.query.configure({ prefix: 'h.' })`; code wins over the environment.

## Behind a gateway

A gateway may work out the caller fields once and send them in one header
(`@leyyo/caller-gateway`). While `@CallerFromGateway` is on, every enricher defined with
`isReplacedByGateway` (those of `-language`, `-agent`, `-app` and `-origin`) does nothing, and
`@leyyo/caller-ip` writes only `caller.ip`; `callerGatewaySwitch.isOn(ctx)` tells whether it is on
for a call.

The fields a service further on needs are marked `propagate`, each with a `maxLength` (the
baggage of the process must fit `PROPAGATION_MAX_BYTES` of `@leyyo/core`): `language` (8),
`locale` (35), `browser` (32), `os` (24), `deviceType` (16), `country` (2), `timeZone` (40),
`appName` (32), `appVersion` (16), `originKind` (16) and the flags `isKnownIp`, `isVpn`,
`isKnownApp`, `isOutdatedApp`. They travel on to the services this call calls in the W3C
`baggage` header (`propagation` of `@leyyo/core`). A service takes them only from a call with a
service token, or when it trusts the network (`SERVER_IS_BAGGAGE_TRUSTED`), and only as a
suggestion its own middleware may replace; `language` and `locale` go through the language
policy first. The device details (`browserVersion`, `osVersion`, `deviceVendor`, `deviceModel`,
`engine`, `cpu`), `originHost`, `ip`, `deviceId`, `isTimeZoneStated` and the token's fields (`userId`,
`clientId`, `sessionId`, `actorId`, `tenantId`) stay in the service the call enters.

`caller.tenantId` is the organization (tenant) the call belongs to. Only a verified credential
writes it: the claim named by `SECURITY_JWT_TENANT_CLAIM` (`@leyyo/security-jwt`), or `tenantId` of
the verifier of an API key or a password. The response cache and the idempotency keys are kept
apart by it without any wiring. A scheme of your own writes the identity it verified with
`callerWriter.identify({ userId, clientId, actorId, tenantId })`: a field given as `undefined` is
cleared, so nothing of a credential before it stays in the context (caller-t510).

The enrichers write through `callerWriter.set(field, value)`, which leaves out a value longer than
the field's `maxLength` (a caller's header never fails the call); `caller.set` refuses it with
`leyyo.core.asl.over-limit`.

## Session changes

`sessionChanges` passes the session changes of a call between packages that do not import each
other: `@leyyo/caller-session` tells it after `regenerate()` (the new id) and `destroy()` (none),
once `caller.sessionId` moved, and `@leyyo/caller-csrf` listens to renew its token.

```ts
import { sessionChanges } from '@leyyo/caller';

const off = sessionChanges.onChange((ctx, change) => {
  change.sessionId; // the id the call has from now on; undefined after destroy()
});
off(); // removes the listener
```

A listener runs inside the call whose session changed; one that throws fails that call. Only
`@leyyo/caller-session` calls `sessionChanges.notify(ctx, change)`.

## Own middleware

`defineCallerEnricher(fqn, (ctx) => { ... })` defines a middleware like the packages do: it runs
in HTTP, GraphQL, WebSocket and gRPC calls (`CALLER_CONTEXTS`), on the caller's request
(`CALL_REQUEST` of `@leyyo/core`; a WebSocket message reads the upgrade request of its connection,
a gRPC call its metadata), and never ends one (an error is logged as a
warning; caller-t59). `callerHeaders.read(ctx,
name)` reads a header or its query stand-in, `CallerSettings` holds a config section with the
settings given in code, `LruCache` keeps costly results (at most `maxSize`, 1,000 by default; the entries it forgets are counted in `evicted`). `defineCallerEnricher(fqn, enrich, { isReplacedByGateway: true })`
defines one whose fields the gateway's header carries.

## Stored answers

`answerControls.wrap(control, { setCookie })` puts members in front of the answer control of a call
(`HTTP_RESPONSE`) and leaves the rest to the control itself. Never spread one (`{ ...control }`): the
control of `@leyyo/server` is a class instance, and its setters are lost (caller-t452).

`answerCodecs.of(purpose)` turns the answer of a call into JSON a store keeps and back: the result
(none, bytes, or JSON), the status, content type and headers the handler set, or the 4xx error it
threw with the headers it asked for. `@Idempotent` of `@leyyo/caller-idempotency` keeps its answers
with it (`leyyo.caller.idempotency`), the response cache of `@leyyo/caller-cache` too
(`leyyo.caller.cache`). Fields marked `@Pii` or `@Secret` are sealed with `@leyyo/protect` for the
purpose, so a store never holds personal data in clear; without a loaded key ring such an answer is
refused (`leyyo.caller.answer.no-protection`). `NEVER_KEPT_HEADERS` (`set-cookie`,
`authorization`) are never kept, whatever a setting names: a stored answer goes to whoever asks for
it again.

`ofResult(result, captured, kept, route)` takes the handler (`{ host, member }`, the
`HandlerContext` itself) whose declared answer type marks the fields; without it only the classes
of the result do, and a plain object is kept as it is.

**Behaviour change (2026-12-24):** the personal fields are found by the declared answer type of
the route (`@Output`, else the return type recorded by `leyyo extract`) as well as by the class of each
value, so a plain object, a row or parsed JSON is sealed like a DTO instance, at any depth. Before,
only DTO instances were sealed and a plain object was kept in clear. Next to personal data a key
the type does not declare is sealed too, and so is a personal field below one that `ReplaceFields`
gave another type (caller-t467). The fields of a utility type are those of the class `@leyyo/core`
makes for the whole expression (caller-t469). A value without the form of a declared type that has
personal data is sent, not kept (`leyyo.caller.answer.unmapped` logged), and so is an answer whose
type is an expression core cannot map to a DTO class (`Readonly<PersonDto>`, `Partial` of a generic
DTO) when it holds personal data (caller-t470).

## IP addresses

`ipAddress` gives an IP address the one form every caller package compares (`caller.ip`, the rate
limit's counter, the trusted proxies, the known and VPN lists): an IPv6 address that carries an
IPv4 address, mapped (`::ffff:192.0.2.1`), translated (`::ffff:0:192.0.2.1`) or compatible
(`::192.0.2.1`), is that IPv4 address; `::`, `::1` and every other address stay as given.

```ts
import { ipAddress } from '@leyyo/caller';

ipAddress.normalize('::ffff:0:192.0.2.1'); // '192.0.2.1'
ipAddress.normalizeEntry('::10.0.0.0/104'); // '10.0.0.0/8', a list entry
ipAddress.toGroups('2001:db8::1'); // the eight 16-bit groups
```

Tests: caller-t316.
