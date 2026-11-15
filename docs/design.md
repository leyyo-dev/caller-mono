# Design

The decisions of the caller middleware that are not obvious from the code. The rules of the
repository are in `CONTRIBUTING.md`; open work is in `docs/todo.md`.

## 1. Forwarded headers (`@leyyo/caller-ip`)

Decided 2026-11-13.

- `CALLER_IP_FORWARDED_HEADERS` names the headers the trusted proxies write the client address
  into: `X-Forwarded-For` (the default, the behaviour before), `Forwarded` (RFC 7239), or both.
  Any other name is the developer error `leyyo.caller.ip.unknown-forwarded-header`.
- There is no automatic precedence between the two. A proxy that writes one header passes the
  other on from the client as it came; whichever header the resolver preferred, a client could
  send the one the proxy leaves alone and choose its address. Only the operator knows which
  header the proxies write, so only the listed headers are read.
- With both listed and both sent, each is walked on its own and they must name the same address.
  When they disagree, one of them came from the client and nothing tells which: neither is
  believed and the connection's address (the nearest proxy) is taken. When only one is sent, it
  is taken.
- Both headers go through the same trusted-proxy walk: `Forwarded` is turned into its list of
  `for` hops and handed to proxy-addr like an `X-Forwarded-For` value, so the two can never
  differ in what they trust (from the right, the first hop that is not a trusted proxy).
- `unknown`, obfuscated nodes (`_hidden`), an element without `for`, an element with two `for`
  and any malformed node (an IPv6 address without brackets, an open quote) are hops that are not
  addresses. proxy-addr never trusts them, so the walk stops there and `caller.ip` stays unset: a
  trusted proxy said it does not know the address, and the proxy's own address would be wrong.
- Ports (`:4711`, obfuscated `:_abc`) are dropped; IPv4 mapped to IPv6 comes back as IPv4.
- The value is split at every `,` and `;`, also inside quotes. A node (an address, `unknown`,
  `_hidden`) never holds them, and a quote-aware split would let a client's open quote swallow
  the element its proxy appends and hide its address (from rate limiting by IP, for example).
- Several `Forwarded` headers reach the resolver joined by `,` (Node joins them), which is the
  same list.

## 2. Checks that refuse a call (`@leyyo/caller-origin`, `@leyyo/caller-app`)

Decided 2026-11-13 (todo [3]).

- Two checks, each in the package of the tool it needs: `CallerOriginCheck` refuses a call from a
  `forbidden` host, `CallerAppCheck` a call of an outdated app. No package of its own: a check of
  both would install both packages for a service that needs one, and each check stays next to the
  settings it reads.
- They are checks (`defineCheck` of `@leyyo/core`), not enrichers: enrichers never end a call.
  They run in the contexts of the enrichers (`CALLER_CONTEXTS`: HTTP, GraphQL, WebSocket with its
  upgrade request, gRPC) and pass a call without a caller's request.
- A check classifies the call itself with `originClassifier` / `appParser` instead of reading
  `caller`: it works without the enricher, and a missing enricher can never make it pass silently.
- One error class per kind of refusal, recognized by its name:
  - `ForbiddenOriginError` extends `ForbiddenError` (403), params `host`.
  - `OutdatedAppError` extends `ForbiddenError` (403), params `app`, `version` (when sent),
    `minimum`; the check also sets `App-Expected-Version` (`CALLER_APP_ANSWER_HEADER`).
  - Not 426 Upgrade Required: RFC 9110 keeps it for a switch of protocol and requires an `Upgrade`
    header naming one; a newer app version is not a protocol. The app tells the case by the
    error's name and reads the version from the answer header.
- Off by default: `CALLER_ORIGIN_SHOULD_REFUSE` and `CALLER_APP_SHOULD_REFUSE` are `false`, so a
  check added with `pipeline.use(...)` lets every call pass until the switch is turned on, per
  environment, in code (`settings.configure({ shouldRefuse: true })`) or in the environment. A
  section switched off (`CALLER_ORIGIN=off`) refuses nothing either.
- What passes: a safe call (`CALLER_ORIGIN_SAFE_METHODS`) or a call without an HTTP request
  without `Origin` and `Referer`; a call without the `App` header (browsers, other services); an
  app without a minimum.
- An HTTP call that changes something without a host (no `Origin` and no `Referer`, or
  `Origin: null` without `Referer`) is refused with `MissingOriginError` (403, params `method`)
  while the check refuses: browsers send `Origin` with every such call, so a missing one is a page
  that hid it (a sandboxed frame, a `data:` page) or a client that is not a browser. A service
  that calls such routes leaves the check off on them. `Origin` and `Referer` never come from the
  query stand-in (`?--origin=`): a link could otherwise choose its host. An app that sends a name
  without a version while it has a minimum is outdated, as in `caller.isOutdatedApp`.

## 3. The CSRF token of a form (`@leyyo/caller-csrf`)

Decided 2026-11-13 (leyyo/server-mono todo [18]).

- A plain HTML form cannot send the `Csrf-Token` header, so `@CallerCsrf()` also reads the token
  from the form field `_csrf` (`CALLER_CSRF_FIELD_NAME`), the name Express's and Rails' CSRF
  tools use. Only url-encoded and multipart bodies are read; a JSON body comes from code, which
  can send the header.
- The header wins when both are there: a script that sets the header means it, and a form field
  never overrides it.
- The page gets the token from the call's context, not from `@leyyo/server-render` and not from a
  helper of `@leyyo/template`: `csrfContext` is a context field marked `render`
  (`leyyo.caller.Csrf.token`), which the existing `context` helper writes
  (`{{#context}}leyyo.caller.Csrf.token{{/context}}`). No package depends on another for it.
- A safe call through `@CallerCsrf()` gets a token (and its signed cookie, when it has none), so
  every page it answers can hold a form; a call that changes something and passes keeps the
  cookie's token in the context, so a page answered again (a form with errors) has it too.
  `csrfGuard.token(ctx)` answers the same token as the context within one call.

## 4. Fail closed (`@leyyo/caller-limit`, `-ip`, `-cookie`, `-session`, `-csrf`)

Decided 2026-11-14 (security review).

- Rate limiting: a call whose caller is not known (`by` gives `undefined`: no user on a login
  route, no `@CallerIp()` before) follows `CALLER_LIMIT_ANONYMOUS` (2026-11-15, replacing the
  shared `anonymous` counter of 2026-11-14): `by-ip` (default) counts it by its IP, and lets it
  through uncounted when the IP is unknown too, counted in `rateLimiter.skipped` and warned once a
  minute; `skip` lets it through; `shared` keeps the one counter. One counter for all unknown
  callers let one client rate-limit everyone where the platform gives no IP (a cross-tenant DoS
  lever), so it is opt-in. `@RateLimit(...)` on a route counts in the route's own bucket, also without
  `points`; only the limiter of every call (`pipeline.use(...)`, no options) counts in `app`. The
  key prefix holds the window (`caller-limit:<bucket>:<windowMs>`), so windows never share a
  counter in Redis.
- Settings are checked where they are given, not per call: the `validate` of `CallerIpConfig`
  (address lists, forwarded headers) and `CallerLimitConfig` (`by`, `anonymous`) fails the config load, and
  `CallerSettings.configure(...)` runs the same `validate` for settings in code. An enricher would
  only log the error and the call would go on without its field.
- Cookies set through `cookieJar` get the section's defaults (`Secure`, `HttpOnly`,
  `SameSite=Lax`) also with `CALLER_COOKIE=off`. Sessions refuse with
  `leyyo.caller.session.cookie-off` then: the secrets are not read, and taking unsigned ids instead
  would drop the signing silently.
- A session a call loaded is written back with `SessionStore.update`, which writes only while the
  store still has it (`replace` of the document collection), so a logout running at the same time
  wins. An ended session is deleted when a call meets it, and by a sweep every
  `CALLER_SESSION_SWEEP_INTERVAL_MS` (2026-11-15): the document collection has no expiry of its
  own (`@leyyo/document` has no TTL), so the sweep finds at most `CALLER_SESSION_SWEEP_BATCH`
  ended sessions with `find` and removes them; every instance sweeps, a session another one
  removed first is ignored. The memory store keeps at most `CALLER_SESSION_MAX_RECORDS` sessions,
  evicting the one written longest ago (counted, logged once a minute), and warns once outside a
  local run.
- The CSRF token is bound to `caller.sessionId` when the call has one: `<random>.<HMAC-SHA256 of
the session id and the random part>` with the first cookie secret, every secret verifying. A
  token pair of another session (planted from a sibling subdomain) is refused. The cookie is
  `__Host-csrf` while the cookie defaults are `Secure` without a `Domain`.
- `caller.sessionId` is the session of a token (`@leyyo/security-jwt`) or of
  `@leyyo/caller-session`. The session package writes it when it loads or makes a session, moves
  it on `regenerate()` and clears it on `destroy()`. `@CallerCsrf()` is a check and checks run
  before interceptors, so the enricher `@CallerSessionId()` writes the id of the session cookie
  before them. The token's id wins: the session package writes the field only while it is empty
  or holds the id it wrote itself, and the JWT check (a check, after the enrichers) overwrites the
  cookie's id. With both, put the authentication check before `@CallerCsrf()`, so the token is
  bound to the token's session.
