# Use cases

The reasons behind the caller middleware, written down for the examples, the tutorials and the
getting-started guide (Phase 6 of leyyo/common-mono's `todo.md`), so each one can tell the story
behind its API. One section per feature: the situation, what a NestJS team does today, what Leyyo
offers, and what it brings. The decisions themselves are in `design.md`.

## Who is calling, read once, available everywhere

**Situation.** A service needs the caller's language, device, IP country and app version deep in
its code: in a price rule, an audit record, a log line. Passing the request down, or reading
headers in services, ties business code to HTTP and breaks for GraphQL, WebSocket and gRPC.

**In NestJS.** Each value is a custom param decorator (`@Ip()` exists natively, the rest is
`@Headers()` or a hand-written decorator), read in the controller and passed down; request-scoped
providers or nestjs-cls give it to services at a cost.

**What Leyyo offers.** Each middleware package writes its fields into `caller`, the context of
the running call; services read it anywhere below the handler.

```ts
import { pipeline, registry } from '@leyyo/core';
import { caller } from '@leyyo/caller';
import { CallerAgent } from '@leyyo/caller-agent';
import { CallerIp } from '@leyyo/caller-ip';

pipeline.use(registry.get(CallerIp));
pipeline.use(registry.get(CallerAgent));

// anywhere in the call
caller.country; // 'TR' (with CALLER_IP_GEO=true)
caller.deviceType; // 'mobile'
caller.ip; // personal data: masked in logs
```

**What it brings.**

- Business code never reads a header and works the same on HTTP, GraphQL, WebSocket and gRPC
  (`CALLER_CONTEXTS`).
- Personal data (`ip`, `userId`, ...) is marked once and masked in every log.
- The fields travel on to the services this call calls, in W3C `baggage`, when they trust it.
- An own enricher is `defineCallerEnricher(fqn, (ctx) => ...)`; enrichers never end a call.

**caller-u11**

## The real client address behind proxies (2026-11-13)

**Situation.** Behind a load balancer and an ingress, the connection's address is the proxy's.
The client's address is in `X-Forwarded-For` or `Forwarded` (RFC 7239), which a client can also
send. Rate limits and audits keyed on a spoofed address are worthless.

**In NestJS.** Express's `trust proxy` (on proxy-addr) does the trusted walk of
`X-Forwarded-For` for HTTP; `Forwarded` is not read, and other transports have nothing.

**What Leyyo offers.** `@leyyo/caller-ip` believes forwarded headers only from
`CALLER_IP_TRUSTED_PROXIES`, reads only the headers listed in `CALLER_IP_FORWARDED_HEADERS`
(`X-Forwarded-For`, `Forwarded`, or both), and walks both through the same proxy-addr walk.

```bash
CALLER_IP_TRUSTED_PROXIES='10.0.0.0/8;loopback'
CALLER_IP_FORWARDED_HEADERS='Forwarded'
```

**What it brings.**

- A client cannot choose its address: a header the proxies do not write is never read.
- With both headers listed and both sent, they must agree; otherwise neither is believed.
- An `unknown` or obfuscated hop leaves `caller.ip` unset instead of taking the proxy's address.
- `Forwarded` is split at every `,` and `;`, also inside quotes, so an open quote of the client
  cannot swallow the element its proxy appends.

**Why it is shaped this way.** There is no automatic precedence between the two headers: only
the operator knows which one the proxies write, and a precedence would let a client send the
other.

**caller-u12** caller-t129, caller-t130, caller-t219, caller-t222

**caller-d223** caller-t219, caller-t220, caller-t222 — Reading the client's address from `req.ip` (or `CALL_REQUEST.ip`) with the framework's trust-proxy on (Express's `trust proxy`, which the GCP Functions Framework turns on; Fastify's `trustProxy`): it is the left-most `X-Forwarded-For` entry, which the client writes, so a new value per request gets around `@RateLimit` (`by: 'ip'`), the geo lookup, `isKnownIp` and `isVpn`. `@CallerIp` starts at `CALL_REQUEST.peer`, the socket's address, and believes forwarded headers only from `CALLER_IP_TRUSTED_PROXIES`, read from the right; leave the framework's setting off.

## Country, time zone and VPN flag of the address

**Situation.** A shop shows prices in the caller's currency, a fraud rule flags VPN traffic, an
internal route trusts the office's addresses.

**In NestJS.** Nothing; a team calls geoip-lite in a middleware and keeps its own address lists.

**What Leyyo offers.** `@leyyo/caller-ip` also writes `caller.country`, `caller.timeZone`,
`caller.isKnownIp` (`CALLER_IP_KNOWN`) and `caller.isVpn` (`CALLER_IP_VPN`). The country and the
time zone need `CALLER_IP_GEO=true` (off by default since `@leyyo/caller-ip` of 2026-12-27,
caller-t491): the geo data holds about 104 MiB of buffers from the first lookup on, which an
application that needs only the address (a rate limit by address, the log) should not pay. Without
it `caller.country` and `caller.timeZone` stay unset, so a date formatted with
`caller.timeZone ?? 'UTC'` is in UTC for a caller without a `Timezone` header, and a gateway with
`CallerIp` passes neither on.

**What it brings.**

- Country and time zone without a service call.
- Office and VPN ranges are settings, not code.

**caller-u13**

## Refusing outdated mobile apps (2026-11-13)

**Situation.** Version 2.0 of the mobile app changed an API. Older apps must be told to update,
with the version they need, instead of failing in strange ways.

**In NestJS.** Nothing; a team writes a guard that parses a custom header and compares versions.

**What Leyyo offers.** `@leyyo/caller-app` reads `App: sales-mobile/2.4.1` into `caller`, and
`@CallerAppCheck()` refuses an app below its minimum with `OutdatedAppError` (403) and the
`App-Expected-Version` answer header, on every caller transport.

```ts
import { CallerAppCheck } from '@leyyo/caller-app';

pipeline.use(registry.get(CallerAppCheck));
// CALLER_APP_MINIMUM='sales-mobile=2.0.0', CALLER_APP_SHOULD_REFUSE=true
```

**What it brings.**

- The app recognises the case by the error's name and reads the version from the header.
- Off by default (`CALLER_APP_SHOULD_REFUSE=false`), so it can be turned on per environment.
- Browsers and other services (no `App` header) pass.

**Why it is shaped this way.** Not 426 Upgrade Required: RFC 9110 keeps it for a switch of
protocol, and a newer app is not one.

**caller-u14**

## Where a call comes from, and refusing forbidden hosts (2026-11-13)

**Situation.** A service wants to know whether a call comes from its own front end, a developer
machine or somewhere else, and to refuse writes from hosts that must not call it.

**In NestJS.** CORS settings (native) decide what a browser may read; classifying the origin and
refusing a write server-side is a hand-written guard.

**What Leyyo offers.** `@leyyo/caller-origin` writes `caller.originHost` and `caller.originKind`
(`known`, `forbidden`, `dev`, `other`) from `Origin`, else `Referer`. `@CallerOriginCheck()`
refuses a forbidden host (`ForbiddenOriginError`, 403) and a write without any host
(`MissingOriginError`, 403), since a browser always sends `Origin` with such a call.

```ts
originClassifier.settings.configure({ known: ['*.leyyo.dev'], forbidden: ['evil.example'] });
pipeline.use(registry.get(CallerOriginCheck));
```

**What it brings.**

- A page that hides its origin (a sandboxed frame, a `data:` page) cannot get past the check.
- The check classifies the call itself, so a missing enricher can never make it pass silently.
- Off by default, like the app check.

**caller-u15**

## Headers in the query, but never the dangerous ones (2026-11-15)

**Situation.** Some clients cannot send headers: a browser's WebSocket upgrade, a link. They put
`?--accept-language=tr` in the URL. The same trick must never work for a credential or for the
headers that say where a call comes from.

**In NestJS.** There is no such convention; each team decides per case, and tokens in query
strings (`?access_token=`) are common.

**What Leyyo offers.** `callerHeaders.read(ctx, name)` reads a header or its query stand-in
(`CALLER_QUERY_PREFIX`, `--` by default). A fixed list never comes from the query: `Origin`,
`Referer`, `Forwarded`, `X-Forwarded-For`, `X-Real-Ip`, `Authorization`, `Proxy-Authorization`,
`Cookie`.

**What it brings.**

- Clients without headers still send their language or app.
- A link cannot pick its origin or address, and a token never lands in access logs, browser
  history or `Referer`.

**Why it is shaped this way.** The list has no setting: a switch would make the rule "off by
default" instead of "never". A WebSocket client authenticates with its first message instead.

**caller-u16**

## The caller fields from the gateway in one header (2026-11-15)

**Situation.** Behind a gateway, every service parses the same `Accept-Language`, `User-Agent`,
IP country and app header again. The gateway has already done it once.

**In NestJS.** Nothing; each service parses the headers itself, or a team invents a header format
that drifts between the gateway and the services.

**What Leyyo offers.** `@leyyo/caller-gateway`: the gateway writes the fields into one
`Caller` header, an RFC 8941 dictionary, and the services read it with `@CallerFromGateway`. The
same package writes and reads, so the format cannot drift.

```http
Caller: language=tr, country=TR, time-zone="Europe/Istanbul", is-vpn=?0, device-type=mobile
```

```ts
// in the service behind the gateway
pipeline.use(registry.get(CallerFromGateway));
// CALLER_GATEWAY_TRUSTED_PROXIES='10.0.12.0/24'

// on a leyyo gateway, for every call it sends on
callerGateway.write(headers); // removes a Caller the client sent, writes its own
```

**What it brings.**

- The header enrichers of the service do nothing while it is on, so the work is done once.
- The header is believed only from `CALLER_GATEWAY_TRUSTED_PROXIES` (none by default); a client
  that reaches a pod directly cannot write the fields.
- Personal data and the token's fields (`ip`, `userId`, `sessionId`, ...) are never carried.
- Another gateway's header and shape are settings (`CALLER_GATEWAY_HEADER`,
  `callerGateway.useFormat`).

**Why it is shaped this way.** The header has no signature because no security decision rests on
it: refusals happen at the gateway, and the check packages keep reading their own headers.

**caller-u17**

**caller-d224** caller-t112, caller-t221 — Deciding whether a call came from the gateway by `CALL_REQUEST.ip`: behind a framework's trust-proxy setting it is the client's own `X-Forwarded-For`, so `X-Forwarded-For: <gateway address>` plus a hand-made `Caller` header would be believed (`isKnownIp`, `originKind`, `appName` forged). `callerGateway.isTrusted` reads `CALL_REQUEST.peer`, the connection's own address.

## The caller's language for the whole call

**Situation.** Errors, texts and outgoing calls must use the caller's language, picked from
`Accept-Language` among the languages the application speaks.

**In NestJS.** nestjs-i18n has resolvers (header, query, cookie) and does this well within HTTP;
passing the language to outgoing calls and to `Content-Language` is the team's code.

**What Leyyo offers.** `@CallerLanguage` of `@leyyo/caller-language` negotiates the tag through
the language policy of `@leyyo/core` and sets the call's language (`callLanguage`).

**What it brings.**

- Error answers come in the caller's language, `Content-Language` carries it, and outgoing calls
  pass it on.
- Regions, scripts and custom locales (`pt-BR`, `en-x-foo-bar`) once `@leyyo/i18n-locale` is
  attached, decided in one place.

**caller-u18**

## Signed cookies with secure defaults

**Situation.** Every cookie a service sets should be `Secure`, `HttpOnly` and `SameSite=Lax`
unless it says otherwise, and signed cookies must survive a rotation of the secret.

**In NestJS.** cookie-parser reads and verifies; every `res.cookie(...)` repeats its options.

**What Leyyo offers.** `@leyyo/caller-cookie`: `@CallerCookie()` reads `plain` and `signed`
cookies into `HTTP_COOKIES`; `cookieJar` sets cookies with the section's defaults, and
`CALLER_COOKIE_SECRETS` lists secrets newest first, each one verifying.

```ts
cookieJar.set(ctx, 'theme', 'dark', { maxAge: 86_400 }); // Secure, HttpOnly, SameSite=Lax
cookieJar.setSigned(ctx, 'session', sessionId);
```

**What it brings.**

- A forgotten option cannot ship an insecure cookie; the defaults apply even with
  `CALLER_COOKIE=off`.
- Secrets rotate without logging everyone out.
- A WebSocket message reads the cookies of its upgrade request.

**caller-u19**

## Sessions kept in the database, safely (2026-11-14)

**Situation.** Sessions must survive a restart and be shared by every pod. A logout running at the
same time as a slow request must not be undone when that request saves the session.

**In NestJS.** express-session with a store package (connect-redis, connect-mongo), configured as
Express middleware; HTTP only. A store keeping sessions in Redis alone loses them on a restart.

**What Leyyo offers.** `@leyyo/caller-session`, with the id in a signed cookie and the values in
the system records of a record store (`@leyyo/caller-session-records`, the table
`leyyo_caller_sessions` on any database of the record stores; in memory for tests):

```ts
pipeline.use(registry.get(CallerSession));
SessionRecords.create().configure({ store: 'main' }).attach();

const session = sessions.of(ctx);
session.set('cart', items);
session.regenerate(); // a new id after a sign-in
session.destroy(); // sign-out
```

**What it brings.**

- A loaded session is written back only while the store still has it, so a concurrent logout
  wins.
- Ended sessions are swept by the database's clock, the same moment on every pod; the memory store
  is bounded and warns outside a local run.
- A client that drops its cookie on every call never gets a session id counted for it: a new
  session's id is the caller's only once something is written into it.
- With `CALLER_COOKIE=off` sessions refuse every call, instead of trusting unsigned ids.
- `caller.sessionId` follows `regenerate()` and `destroy()`; a token's session id wins.
- A rolling session still ends `CALLER_SESSION_MAX_LIFETIME_MS` (seven days) after it was made,
  however often it is used; `regenerate()` keeps its creation time. express-session has no
  absolute lifetime: a team keeps a creation time in the session and checks it itself.

**caller-u20** caller-t204

## CSRF tokens bound to the session (2026-11-13)

**Situation.** Routes called by browsers with cookies need CSRF protection, also for plain HTML
forms that cannot send a header, and a token planted from a sibling subdomain must not work.

**In NestJS.** csrf-csrf (double submit, with session binding through a getter) is a good
community package; reading the token from a form field and giving it to a template is the team's
code.

**What Leyyo offers.** `@CallerCsrf()` of `@leyyo/caller-csrf`: a double-submit token in a signed
`__Host-csrf` cookie, sent back in the `Csrf-Token` header or the `_csrf` form field, and bound to
`caller.sessionId` when the call has one. The page gets it from the context.

```ts
@Post('/orders')
@CallerCsrf()
create(input: NewOrderDto): Promise<OrderDto> { ... }
```

```html
<input type="hidden" name="_csrf" value="{{#context}}leyyo.caller.Csrf.token{{/context}}" />
```

**What it brings.**

- A token of another session is refused; the `__Host-` cookie cannot be set from a subdomain.
- Forms and scripts work the same way; the header wins when both are sent.
- No package depends on the template engine: the token is a context field marked `render`.

**caller-u21**

## Cookies and CSRF tokens on a key ring that rotates (2026-11-18)

**Situation.** A session cookie signed with a secret is readable by the browser (and by whatever
reads its storage), and the secret is one value that someone has to rotate by hand. A team wants
the cookie unreadable and its keys rotated on their own, without logging everyone out.

**In NestJS.** cookie-parser signs with secrets; encryption means express-session's store or a
hand-written cipher around `res.cookie`, and the key rotation is the team's own work. ASP.NET Core
does it with its Data Protection API.

**What Leyyo offers.** When `@leyyo/protect` is set up (an optional peer: imported by the
application, a key store, `PROTECT_MASTER_KEYS`), `cookieJar.setSigned` encrypts the value with
the key ring for the purpose `caller.cookie` and the cookie's name (`p:<payload>`), and the CSRF
token is bound to its session through the purpose `caller.csrf`. Nothing else changes in the code.

```ts
import { ProtectEntity } from '@leyyo/protect-entity';

ProtectEntity.create().configure({ store: 'main' }).attach();
cookieJar.setSigned(ctx, 'sid', sessionId); // p:<AES-256-GCM payload>, unreadable in the browser
```

**What it brings.**

- The browser sees no session id, user id or cart in a cookie, and a value cannot be moved from
  one cookie to another.
- Keys rotate every 90 days on their own; old cookies keep working until their key is revoked.
- Moving from secrets to the key ring logs nobody out: `s:` cookies and HMAC-bound CSRF tokens of
  `CALLER_COOKIE_SECRETS` are still read while the secrets stay set.
- Without `@leyyo/protect` nothing is loaded and the secrets work as before.

**caller-u22**

## Rate limits on every transport (2026-11-14)

**Situation.** A login route allows five attempts a minute per IP; the whole API allows a hundred
calls a minute per user; GraphQL, WebSocket messages and gRPC calls must count too, and every pod
must count together.

**In NestJS.** `@nestjs/throttler` is native, with named limits and a storage interface; Redis
storage is a community package. GraphQL and WebSocket need a guard that overrides
`getRequestResponse`, gRPC has no ready support, and slowing down (rather than refusing) is
express-slow-down, HTTP only.

**What Leyyo offers.** `@RateLimit` of `@leyyo/caller-limit`, on `rate-limiter-flexible`: the
same check for HTTP, GraphQL, WebSocket messages and gRPC, counted by IP, user, client, session
or a function of the call, in memory or in Redis.

```ts
pipeline.use(registry.get(RateLimit)); // every call, CALLER_LIMIT_* settings, bucket 'app'

@Post('/login')
@RateLimit({ points: 5, windowMs: 60_000, by: 'ip', delayAfter: 3, delayMs: 200 })
login(input: LoginDto): Promise<TokenDto> { ... }

rateLimiter.useRedis({ client: redis }); // ioredis; isNodeRedis: true for node-redis
```

**What it brings.**

- `RateLimit-Policy` and `RateLimit` headers (the IETF draft's structured form), 429 with
  `Retry-After`; outside HTTP the error has `retryAfterSeconds`.
- When Redis fails, the instance's own counters take over until it is back.
- Callers that cannot be told apart follow `CALLER_LIMIT_ANONYMOUS` (`by-ip` by default), so one
  client cannot use up the limit of every anonymous caller.
- A wrong setting fails the config load, not a call.

**caller-u23**

## Rate limits a client cannot multiply (2026-11-27)

**Situation.** A login or OTP route allows five attempts a minute per caller. The attacker's
host has a routed IPv6 /64 (common at home and in clouds) and sends each attempt from a new
address of it, or sends a new random session cookie with each attempt to a route counted by
session.

**In NestJS.** `@nestjs/throttler` keys on `req.ip` as it is, so every IPv6 address is a new
tracker unless `getTracker` is overridden by hand; a session-keyed tracker takes the cookie as
the client sends it. express-rate-limit 8 masks IPv6 with `ipv6Subnet` (56 by default).

**What Leyyo offers.** `@RateLimit` keys an IPv6 caller by its /64 (`CALLER_LIMIT_IPV6_PREFIX`),
and `@CallerSessionId()` writes only the id of a session the store has, so a made-up id is counted
by its IP.

```ts
pipeline.use(registry.get(CallerIp));
pipeline.use(registry.get(CallerSessionId));

@Post('/otp')
@RateLimit({ points: 5, windowMs: 60_000, by: 'session' }) // unknown sessions: by their IP
verify(input: OtpDto): Promise<void> { ... }
```

```dotenv
CALLER_LIMIT_IPV6_PREFIX=56 # also group the subnets of a site
```

**What it brings.**

- Rotating addresses inside one /64 stay one caller, and the counters grow per /64, not per
  address.
- IPv4 addresses and IPv6 addresses that carry one (mapped, translated, compatible) are counted whole.
- Random or ended session ids get no counter; the call is counted by its IP.

**caller-u231** caller-t225, caller-t226, caller-t227, caller-t228, caller-t229, caller-t230

**caller-d232** caller-t225 — Keying a rate limit on the full IPv6 address (`req.ip`, `caller.ip` in a `by` function): a host with a /64 picks a new address per call and gets a fresh counter each time. Count by `ip` (cut to `CALLER_LIMIT_IPV6_PREFIX`), or cut the address yourself in a `by` function.

**caller-d233** caller-t228, caller-t229 — Counting by a session id taken from the cookie as it comes (a `by` function reading the `sid` cookie): a client sends a random id per call and is never limited. Count by `session`, which `@CallerSessionId()` fills only for stored sessions.

## Renewing the CSRF token after a sign-in on its own (2026-11-24)

**Situation.** A sign-in changes the session (a new id against session fixation), so the CSRF
token the page holds, bound to no or the old session, no longer fits: the next call that changes
something would be refused with 403. A sign-out leaves a token bound to a session that is gone.

**In NestJS.** With csrf-csrf the sign-in handler generates a new token itself after
`req.session.regenerate()`, overwriting the old one; a handler that forgets it ships a login that
breaks the next form.

**What Leyyo offers.** `regenerate()` and `destroy()` of `@leyyo/caller-session` tell
`sessionChanges` of `@leyyo/caller`, and `@leyyo/caller-csrf` renews its token for the new
session (unbound after `destroy()`), in its cookie and `csrfContext.token`.

```ts
@Post('/login')
@CallerCsrf()
async login(input: LoginDto, ctx: HandlerContext): Promise<{ csrfToken: string }> {
  await signIn(input, ctx); // sessions.of(ctx).regenerate(), ...
  return { csrfToken: csrfGuard.token(ctx) }; // the token regenerate() renewed
}
```

**What it brings.**

- No sign-in or sign-out can forget the renewal; the two packages still do not import each other.
- An explicit `csrfGuard.renew(ctx)` after it is harmless: the last token wins. It is still needed
  when the session moves another way (the session of a token).
- Without `CALLER_COOKIE_SECRETS` or `@leyyo/protect`, `regenerate()` fails at once with
  `leyyo.caller.cookie.no-secret`, instead of a sign-in whose next call is refused.

**caller-u24** caller-t205, caller-t206

## Time limits on session and limit stores (2026-11-24)

**Situation.** A database or a Redis that hangs, rather than fails, must not take the service
with it: the session sweep must not stop for good, a call must not wait on a rate-limit counter,
and a call whose work is done must not answer 5xx because its session could not be written.

**In NestJS.** express-session saves the session before it ends the answer, so a store that
hangs holds the answer and a store error reaches the error handler; time limits are the store
package's business. `@nestjs/throttler` with a Redis storage waits as long as the client does;
the insurance limiter of `rate-limiter-flexible` helps only when Redis fails, not when it hangs.

**What Leyyo offers.** Time limits with defaults, and a save that never fails a finished call:

| Key                               | Default | What                                                    |
| --------------------------------- | ------- | ------------------------------------------------------- |
| `CALLER_SESSION_SWEEP_TIMEOUT_MS` | `30000` | a sweep past it is given up; the next one runs          |
| `CALLER_LIMIT_REDIS_TIMEOUT_MS`   | `1000`  | a counter past it is counted by the instance; `0`: none |

**What it brings.**

- A store that hangs once never stops the sweeps; the timeout is logged.
- A Redis that hangs never holds the calls: the instance counts them, with a warning.
- A session that cannot be saved after the handler is logged as an error; the call keeps its
  answer.

**caller-u25** caller-t201, caller-t202, caller-t203

## Sessions behind a cache (planned, todo [7])

**What Leyyo plans.** The session store behind the platform's cache-aside layer with a negative
cache, so a busy service reads its sessions from the cache and an unknown session id does not
reach the database again and again.

**caller-u26**

## At parity with NestJS

Reading the user agent (`ua-parser-js`, kept on the MIT 1.x line), the reference data of
countries, currencies and time zones (`@leyyo/caller-geo` wraps `i18n-iso-countries`,
`currency-codes`, `country-to-currency` and `countries-and-timezones`, with `IsCountry`,
`IsCurrency` and `IsTimeZone` validators): a Nest team uses the same libraries directly. Leyyo's
gain there is the shared `caller` context and one copy of each library per process.

**caller-u27**

## A repeated request runs once (`Idempotency-Key`, 2026-12-02)

**Situation.** A client posts a payment, the connection drops before the answer, and the client
sends it again. Without a guard the order is placed twice; with a guard that only checks "seen
before", the retry gets nothing useful back, and two pods that see the retry and the original at
the same moment both run it.

**In NestJS.** Nothing built in: a hand-written interceptor around a Redis `SET NX`, or a
community package that keeps answers in a cache. Neither tells a retry with another body from a
real retry, holds a running request across pods with a lease, or keeps personal data out of the
stored answer.

**What Leyyo offers.** `@Idempotent()` of `@leyyo/caller-idempotency` on a route: the first call
with a key runs under a lease of `@leyyo/lock`, its answer (a success or a 4xx) is kept in a durable
store for 24 hours, and a repeat with the same body and route parameters gets it again with
`Idempotent-Replayed: true`.

```ts
import { idempotency, Idempotent } from '@leyyo/caller-idempotency';

IdempotencyRecords.create().configure({ store: 'main' }).attach(); // a durable store; memory in tests
LockRecords.create().configure({ store: 'main' }).attach();

@Post('/payments')
@Idempotent({ required: true })
pay(input: PaymentInput): Promise<PaymentDto> { ... }
```

**What it brings.**

- A retry gets the first answer again, its status, `Location` and body, so the client can go on.
- Another body with the same key is 422 `IdempotencyKeyReusedError`; a repeat while the first
  still runs is 409 `IdempotencyKeyRunningError` with `Retry-After`, on every pod at once.
- A pod that dies while it runs does not lock the key for a day: the key is taken over once its
  lease ended.
- A 5xx frees the key, so the client's retry runs again; a 4xx is kept, so a refused request stays
  refused.
- Keys are scoped by tenant, caller and route: two users who pick the same key never meet.
- `@Pii` fields of the stored answer are encrypted with `@leyyo/protect`; the store never holds
  them in clear, and the replay is whole.

**Why it is shaped this way.** The lock and the record are two things: the lease says who runs now
(and ends by itself when a pod dies), the record says what the answer was, written with a
revision check, so a late answer of a dead pod never overwrites the one that took over.

**caller-u275** caller-t245, caller-t246, caller-t247, caller-t248, caller-t250, caller-t251, caller-t252, caller-t253, caller-t255, caller-t256

**caller-d276** caller-t250 — Keeping "in progress" in the answer store only, with no lease: a pod that dies while the request runs leaves the key running until the record ends (24 hours), and every retry is refused with 409. The running call is held with a lease of `@leyyo/lock`, renewed while the handler runs; once it ends the next call takes the key over.

**caller-d277** caller-t256, caller-t257 — Storing the answer of an idempotent route as it is: the store then holds the personal data of every answer for a day, in clear, outside the tables whose access is controlled. `@Pii` and `@Secret` fields are encrypted with `@leyyo/protect`; without a key ring the answer is sent but not stored.

## A client sees its quota before it runs out (`RateLimit`, 2026-12-02)

**Situation.** A client of a public API calls in bursts. It learns about the limit only from a
429, so it backs off too late, or it guesses a pause. Libraries that read the headers expect the
IETF names, not each server's own.

**In NestJS.** `@nestjs/throttler` writes `X-RateLimit-Limit`, `X-RateLimit-Remaining` and
`X-RateLimit-Reset`, the names of no standard; the draft's `RateLimit-Policy` and `RateLimit`
are written by hand.

**What Leyyo offers.** `@RateLimit` writes the headers of the IETF draft "RateLimit header fields
for HTTP" (draft-ietf-httpapi-ratelimit-headers-12) on every counted answer:
`RateLimit-Policy: "app";q=100;w=60` and `RateLimit: "app";a=99;w=42`, with `Retry-After` on the
refused one.

**What it brings.**

- A client knows its quota and how long until the window ends on every answer, and slows down
  before the 429.
- A call counted by the app's limit and its route's lists both policies.
- The headers name no class, method, IP or user: a route's own bucket is `route`, and there is no
  partition key.

**Why it is shaped this way.** The draft lets a server send the fields on every answer or only
near the limit (5.1). Every answer: two short headers cost nothing next to a call, and a client
that sees them only near the limit cannot tell "far from it" from "no limit".

**caller-u292** caller-t278, caller-t279, caller-t280

## A cross-site request refused without a token (Fetch Metadata, 2026-12-02)

**Situation.** A single-page app posts to its own API with a cookie session. The double-submit
token works, but every call has to carry it, and a page that forgot it gets a 403 that looks like
an attack.

**In NestJS.** `csurf` is deprecated; the tokens are a community package (`csrf-csrf`), and Fetch
Metadata is a hand-written middleware.

**What Leyyo offers.** `@CallerCsrf()` reads the browser's `Sec-Fetch-Site` first: a call of the
page's own origin passes without a token, a cross-site one that changes something is refused with
`CrossSiteRequestError` (403), and the rest (a sibling subdomain, an old browser, another client)
falls back to the token.

**What it brings.**

- The classic CSRF, a form or a script on another site posting with the user's cookie, is refused
  by a header no page can forge, also when a token leaked.
- Same-origin calls need no token.
- A partner origin can be let through to the token check (`CALLER_CSRF_CROSS_SITE_ORIGINS`).

**caller-u293** caller-t281, caller-t282, caller-t283, caller-t284

## The real browser behind a reduced User-Agent (Client Hints, 2026-12-02)

**Situation.** Chrome freezes its `User-Agent`: the minor version is `0.0.0`, Android devices are
all `K`, and Edge, Opera and Brave look like Chrome. Statistics and support screens show the wrong
browser and miss phones.

**In NestJS.** Nothing built in; a UA parser in an interceptor, the hints read by hand.

**What Leyyo offers.** `@CallerAgent()` reads `Sec-CH-UA`, `Sec-CH-UA-Platform` and
`Sec-CH-UA-Mobile` next to `User-Agent`: the significant brand, the platform and the mobile flag
win over the reduced agent.

**What it brings.**

- `caller.browser` is `Edge` for Edge, `caller.os` the real platform, `caller.deviceType` `mobile`
  for a phone behind `Android 10; K`.
- No `Accept-CH`, so no high-entropy hints are asked for: no new fingerprinting surface.

**caller-u294** caller-t285, caller-t286, caller-t287

## The caller's own time zone (`Timezone`, 2026-12-02)

**Situation.** A report shows "today" or a reminder fires at 9:00 in the user's time. The zone of
the IP is a guess that is wrong behind a VPN, a mobile network or a travelling user; the app knows
the real one.

**In NestJS.** Nothing built in; the app sends a custom header and every handler reads and checks
it.

**What Leyyo offers.** `@CallerLanguage()` reads a `Timezone` header with an IANA name into
`caller.timeZone`, checked against the runtime's time zone data, and marks it
`caller.isTimeZoneStated`; `@CallerIp()` never replaces it with the IP's guess.

**What it brings.**

- One place for the caller's zone, `caller.timeZone`, whichever middleware wrote it.
- A value that is not a known zone (an offset, a typo, an injection attempt) is ignored, never
  stored or passed on.

**caller-u295** caller-t288, caller-t289, caller-t290, caller-t291

## The other currencies, units and zones of a value, filled on save (`wideFiller`, 2026-12-23)

**Situation.** An order is entered as 1250.50 TRY, 3 km, due at 01:30 in Istanbul; the list shows
it in USD and EUR, in miles, in New York time, and a report sums `values.USD`. A front end that
sends those numbers itself can send any number.

**In NestJS.** Nothing built in; each service multiplies by a rate with `Math.round(x * 100) / 100`
(1.005 becomes 1.00) and formats zones with a date library of its choice.

**What Leyyo offers.** `wideFiller.fillMoney`, `fillUnit` and `fillDate` of `@leyyo/caller-geo`
take the value as the client sent it, drop its `values`, and fill them again: the amount in the
`selected` currencies at the rates the service gives, the units from its unit lookup, the moment in
the IANA zones.

**What it brings.**

- A client cannot set a derived value: whatever `values` it sent is never read.
- Money is converted in exact decimals and rounded once, half away from zero, to the minor unit of
  each currency (ISO 4217: `JPY` 0, `KWD` 3); no service repeats the float mistake.
- The offset of a zone is the one it has at that moment, daylight saving time included, from the
  engine's own time zone data.

**caller-u426** caller-t416, caller-t417, caller-t418, caller-t420, caller-t422, caller-t423

## A wide value that cannot be filled is refused, by kind (`wideFiller`, 2026-12-23)

**Situation.** A client sends `"try"` as the currency, `+03:00` as the time zone or 30 February as
the day; the rate service has no rate for a currency yet; a developer lists a unit in `selected`
that the lookup lacks.

**In NestJS.** Each service decides; often a `NaN` or `Invalid Date` is stored.

**What Leyyo offers.** One error class per kind: `InvalidWideValueError` (422) with the widget and
the part that is wrong, `WideRateMissingError` (503) with the two currencies, and a
`DeveloperError` with a fix for a wrong `selected`, `precision` or unit factor.

**What it brings.**

- Nothing half-filled is stored: a value is filled whole or the save fails.
- The user's mistake, the missing rate and the developer's mistake are told apart by class, and the
  error never carries the entered value.

**caller-u427** caller-t419, caller-t421, caller-t424, caller-t425

## The fiscal period of a day in every country, filled on save (`wideFiller.fillFiscal`, 2026-12-29)

**Situation.** An invoice of 11 December 2026 belongs to the fourth quarter in Türkiye and to the
third quarter of the year 2027 in India; a report groups by both.

**In NestJS.** Nothing built in; each service writes its own month arithmetic.

**What Leyyo offers.** `wideFiller.fillFiscal(value, { calendar, selected })` of
`@leyyo/caller-geo`: the service says when the fiscal year of a country starts
(`{ startMonth: 4, startDay: 6 }`), the helper fills year, quarter and period per country.

**What it brings.**

- A report reads one stored field (`values.IN.quarter`), and a client cannot set it.
- The service keeps the choice of the calendar: a budget year, a tax year or its own.

**caller-u505** caller-t499, caller-t500, caller-t501

## One pod, one reason: idempotent routes without a database (2026-12-29)

**Situation.** A small service runs one pod and has no database; it wants `@Idempotent` and accepts
that a restart forgets the keys.

**In NestJS.** `IdempotencyModule` has one switch, `allowInMemoryStorage: true`, which takes no reason.

**What Leyyo offers.** `CALLER_IDEMPOTENCY_MEMORY_REASON='one pod'`: the reason covers the keys and
the locks of the running calls.

**What it brings.**

- One line, and the reason is logged as a warning at every start.
- The other locks of the application are not covered: a scheduled job that needs a lock shared by
  the pods is still refused in memory.

**caller-u506** caller-t502, caller-t503, caller-t504

## Logging a person out everywhere (`userSignOut`, 2026-12-26)

**Situation.** A phone is stolen, a password was changed or someone left the company: every session
of the person must end now, on every device, and a page that is open must stop getting live data.

**In NestJS.** express-session finds a session by its id only; a team keeps its own index of
sessions per user, deletes them in a loop and disconnects the sockets of each gateway through the
adapter of its WebSocket library.

**What Leyyo offers.**

```ts
await userSignOut.everywhere(user.id); // { sessions: 3, 'websocket-connections': 1 }
```

**What it brings.**

- One call for the sessions of every store and the WebSocket connections of every pod; the packages
  register themselves.
- The sessions go first, so a client that connects again at once is refused.
- A call that runs meanwhile never writes its session back.
- A part that fails never hides: the others still end, and the call fails so it is tried again.

**caller-u490** caller-t484, caller-t485, caller-t486, caller-t487, caller-t488, caller-t489

## The same device again (2026-12-30)

**Situation.** A shop wants to tell a user "a new device signed in", or count devices per user. The
user agent does not tell two phones of one model apart, and a session id changes at every sign-in.

**In NestJS.** A `@Headers('device-id')` parameter in each controller that needs it, passed down by
hand; nobody checks its form, and it lands unmasked in the logs.

**What Leyyo offers.** The front end makes a UUID once and sends it as `Device-Id`; `@CallerAgent`
checks it and writes `caller.deviceId`, readable anywhere in the call and masked in logs. Behind a
gateway it comes in the `Caller` header as `device-id`.

**What it brings.** One line in the front end, none in the controllers, on HTTP, GraphQL, WebSocket
and gRPC alike. It is no proof of anything: a client may send any id.

**caller-u516** caller-t514, caller-t515
