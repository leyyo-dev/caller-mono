# Design

The decisions of the caller middleware that are not obvious from the code. The rules of the
repository are in `CONTRIBUTING.md`; open work is in `docs/todo.md` of leyyo/common-mono.

## 1. Forwarded headers (`@leyyo/caller-ip`)

Decided 2026-11-13.

- The walk starts at `CALL_REQUEST.peer` of leyyo/core (2026-11-27, caller-210), the connection's
  own address, set by every provider of leyyo/server-mono from the socket (or from what a function
  platform's front end saw); never at `CALL_REQUEST.ip`. Express's `trust proxy` (which the GCP
  Functions Framework turns on) and Fastify's `trustProxy` make `req.ip` the left-most
  `X-Forwarded-For` entry, which the client writes: a new value per call got around the rate
  limit, the geo lookup and the address lists, and naming the gateway forged the trusted
  `Caller` header. Without a peer there is no address. `callerGateway.isTrusted` reads the same
  peer. The trust-proxy settings of the frameworks stay off; this walk replaces them.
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
- Ports (`:4711`, obfuscated `:_abc`) are dropped, in `X-Forwarded-For` and the client header too
  (2026-12-24); IPv4 mapped to IPv6 comes back as IPv4.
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
  `csrfGuard.token(ctx)` answers the same token as the context within one call. After
  `regenerate()` or `destroy()` of `@leyyo/caller-session` the context holds the renewed token
  (section 7).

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
  counter in Redis. A Redis that does not answer in `CALLER_LIMIT_REDIS_TIMEOUT_MS` is treated
  as failed for that call (section 7).
- Settings are checked where they are given, not per call: the `validate` of `CallerIpConfig`
  (address lists, forwarded headers) and `CallerLimitConfig` (`by`, `anonymous`) fails the config load, and
  `CallerSettings.configure(...)` runs the same `validate` for settings in code. An enricher would
  only log the error and the call would go on without its field.
- Cookies set through `cookieJar` get the section's defaults (`Secure`, `HttpOnly`,
  `SameSite=Lax`) also with `CALLER_COOKIE=off`. Sessions refuse with
  `leyyo.caller.session.cookie-off` then: the secrets are not read, and taking unsigned ids instead
  would drop the signing silently.
- A cookie that ends up `SameSite=None`, by the settings or by its own `sameSite`, is always
  `Secure`, also with `CALLER_COOKIE_IS_SECURE=false` or its own `secure: false`: browsers drop a
  `SameSite=None` cookie without `Secure`, so the setting is decided on the merged attributes of
  the call, not on the settings alone.
- A session a call loaded is written back with `SessionStore.update`, which writes only while the
  store still has it (`replace` of the document collection; since 2026-12-02 an update by revision
  of the records store, section 9), so a logout running at the same time wins. A call that changed
  nothing only moves the end (`SessionStore.touch`, 2026-12-24), so a slow read never writes old values
  over newer ones. `destroy()` and `regenerate()` count also when the call fails (2026-12-24): the old
  id must not outlive the call that gave it up. An ended session is deleted when a call meets it, and by a sweep every
  `CALLER_SESSION_SWEEP_INTERVAL_MS` (2026-11-15; the records store's `expire` since 2026-12-02,
  section 9): the document collection had no expiry of its
  own (`@leyyo/document` has no TTL), so the sweep finds at most `CALLER_SESSION_SWEEP_BATCH`
  ended sessions with `find` and removes them; every instance sweeps, a session another one
  removed first is ignored. The memory store keeps at most `CALLER_SESSION_MAX_RECORDS` sessions,
  evicting the anonymous one written longest ago, a signed-in one (regenerated, or written with
  `caller.userId`) only when no anonymous one is left, so a flood of anonymous sessions never signs
  the users out (counted, logged once a minute), and warns once outside a local run. The records
  store keys a session by the SHA-256 of its id (`sha256:` and base64url), so a read-only leak of
  the table or a backup hands over no live session. The
  memory store keeps raw ids: whoever reads its records reads the process, cookie secrets too. A session ends `CALLER_SESSION_MAX_LIFETIME_MS` after its creation however often it
  is used, and the sweep and the save after the handler have their own limits (section 7).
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
  bound to the token's session. A move of the session package renews the CSRF token on its own;
  a sign-in that moves the token's session calls `csrfGuard.renew(ctx)` (section 7).
- Rate limits are keyed only on what a client cannot multiply (2026-11-27, caller-211,
  caller-212). An IPv6 address is cut to its first `CALLER_LIMIT_IPV6_PREFIX` bits (64) before it
  becomes a key, by `ip` and in the `by-ip` fallback: a /64 is one subnet whose interface ids a
  host picks at will (RFC 4291 2.5.1), so full addresses gave one host a counter per call. 64 is
  the smallest block a host can rotate in; a smaller number (RFC 6177 gives sites /48 to /64,
  express-rate-limit 8 uses 56) also groups a site's subnets and its hosts, so it is the
  operator's choice. IPv4-mapped addresses are keyed as their IPv4 address, or every mapped
  caller would share the counter of `::ffff:0:0/64`. `@CallerSessionId()` writes only the id of a
  stored session that has not ended, so `by: 'session'` never counts an id the client made up;
  such a call falls back to its IP. It reads the store for it (one read per call: `load` takes the
  record `identify` read). `by: 'session'` is not refused with unsigned ids, as the todo first
  proposed: once the store vouches for the id, signing adds nothing to counting (a client gets a
  signed id as easily as an unsigned one, by making a session), and refusing would only break
  services without `CALLER_COOKIE_SECRETS`.

## 5. Headers the query never stands in for (`@leyyo/caller`)

Decided 2026-11-15.

- `callerHeaders.read` never takes these from their query stand-in (`?--<header>=`), whoever
  reads them: `Origin`, `Referer`, `Forwarded`, `X-Forwarded-For`, `X-Real-Ip` (a link could
  choose where the call seems to come from), `Authorization`, `Proxy-Authorization` and `Cookie`
  (a credential in a URL ends up in access logs, proxy logs, the browser's history and the
  `Referer` of the next call).
- The list is fixed in `NEVER_FROM_QUERY` of `workspaces/base/src/headers.ts`, with no setting
  to open it: a switch would make the rule "off by default" instead of "never".
- A WebSocket client authenticates with its first message after the upgrade, never with a token
  in the URL; `SECURITY_JWT_QUERY` of `@leyyo/security-jwt` is dropped for it (leyyo/security-mono).
- `@leyyo/security-api-key` keeps its own `?apiKey=` (`SECURITY_API_KEY_QUERY`, off by default),
  read outside `callerHeaders`, so this list does not cover it; decided the same day.
- The CSRF token is not on the list: `@leyyo/caller-csrf` reads its header from the request
  directly, never through `callerHeaders`, so it has no query stand-in.

## 6. The caller fields from the gateway (`@leyyo/caller-gateway`)

Decided 2026-11-15.

- Behind a gateway, the gateway works out the caller fields once and sends them in one header; the
  app reads that header instead of each header one by one. Both sides live in one package,
  `@leyyo/caller-gateway`, so the format cannot drift between the gateway and the app.
- The app opts in with an enricher, `pipeline.use(registry.get(CallerFromGateway))`. It writes the
  fields into `caller` and sets `callLanguage` from `locale` (else `language`) through the
  language policy, as `@CallerLanguage` does; a tag the policy refuses leaves both out.
- While it is on, the enrichers of `@leyyo/caller-language`, `-agent`, `-app` and `-origin` do
  nothing, so both ways never fill `caller` in the same call. The switch is central:
  `callerGatewaySwitch` of `@leyyo/caller`, asked by `defineCallerEnricher` for every enricher
  defined with `isReplacedByGateway`; the gateway package sets its check when it loads. It is on
  when `CALLER_GATEWAY` is on and `@CallerFromGateway` is a middleware of the whole application
  (whatever its place in `pipeline.use`), or when it already ran in the call (on a route: only
  the enrichers after it). `@leyyo/caller-ip` still reads the address from the forwarded headers
  but writes only `caller.ip` then; the fields it works out from the address come from the header.
- Header and format are settings, since other gateways may send another key or payload:
  `CALLER_GATEWAY_HEADER` (default `Caller`, a token of RFC 9110 or the load fails) and
  `callerGateway.useFormat({ parse(value), format(fields) })`. The default format is an RFC 8941
  dictionary with kebab-case keys, empty fields left out:
  `Caller: language=tr, country=TR, time-zone="Europe/Istanbul", is-vpn=?0, device-type=mobile`.
  A text is a bare token where the field allows one and the value fits, else a string; booleans
  are `?0`, or the key alone for true; a text that is not printable ASCII cannot be an sf-string
  and is left out. Parameters, unknown keys, numbers, lists and byte sequences are ignored.
- The dictionary is read and written by the `structured-headers` package (2.1.x, MIT, ESM, no
  dependencies of its own; decided 2026-11-15, replacing a parser written in the package), wrapped
  by `structuredFieldFormat`, and re-exported as `structuredHeaders`. Only tokens, strings and
  booleans are taken; numbers, dates, byte sequences, display strings and inner lists give no
  value, and its parse error becomes `leyyo.caller.gateway.malformed`.
- Whatever a format returns is checked before it reaches `caller`: a text field takes a non-empty
  string, a boolean field a boolean, `originKind` one of `OriginKindItems`. A value that fails is
  left out with a warning. A missing header gives `{}` and a `debug` line (2026-11-15: every call
  that skips the gateway, such as a health probe, has none, so a warning would be noise); one the
  format cannot read (`leyyo.caller.gateway.malformed` of the default) gives `{}` and a warning.
  The call is not
  refused.
- The header is read from the request's headers only, never through `callerHeaders`: a query
  stand-in (`?--caller=`) would pass a gateway that only removes the header.
- Gateway side (a leyyo gateway): `callerGateway.header()` builds the value from the current
  `caller`; `callerGateway.write(headers)` removes every header of that name (any case) and writes
  its own, so a `Caller` the client sent never reaches the app.
- Carried: every field of `caller` except `ip` (each app reads it from the
  forwarded headers) and the token's (`userId`,
  `clientId`, `sessionId`, `actorId`, `tenantId`; the app verifies its JWT itself). The fields the address
  gives (`country`, `timeZone`, `isKnownIp`, `isVpn`) are carried.
- `deviceId` (2026-12-30, the user): a UUID the front end makes, keeps and sends as `Device-Id`;
  `@leyyo/caller-agent` reads it, next to the other device fields, so no package is added for one
  header. It is personal data, so it stays out of `baggage`; the gateway's `Caller` carries it as
  `device-id`, one hop. Only a UUID is taken: free text could be a name or a phone number.
- No signature: the header is information only, and no security decision in the app rests on it.
  Refusals (an outdated app, a forbidden origin) happen at the gateway; `@CallerAppCheck` and
  `@CallerOriginCheck` keep reading their own headers. So `@CallerFromGateway` is only for apps
  whose calls all come through the gateway.
- Trusted gateways (audit 3, 5.2, 2026-11-15): the header is believed only from the addresses of
  `CALLER_GATEWAY_TRUSTED_PROXIES` (addresses and ranges separated by `;`, `loopback`,
  `linklocal`, `uniquelocal`, as `CALLER_IP_TRUSTED_PROXIES`; a malformed list fails the load,
  `leyyo.caller.gateway.invalid-address`), matched against the address of the connection
  (`callerGateway.isTrusted(peer)`, the peer of `CALL_REQUEST`, never its `ip`). Empty, the default, believes no peer. A call from another
  peer is read as if the app had no gateway: its header is ignored (a warning at most once a
  minute, with the count ignored since), `callerGatewaySwitch` stays off, so the header enrichers
  read their own headers and `@leyyo/caller-ip` works out `isKnownIp`, `isVpn`, `country` from
  the real address. Before, a client that reached a pod directly (a misrouted Service, another pod)
  could set `isKnownIp`, `isVpn`, `originKind` and `isKnownApp` itself. A list of its own, not
  `CALLER_IP_TRUSTED_PROXIES`: a load balancer may be trusted for the address without writing
  the caller header, and the gateway package does not depend on `@leyyo/caller-ip`.
- Onward (option B): the carried fields are `propagate: true` in `caller`, so `propagation` of
  `@leyyo/core` carries them in the W3C `baggage` header of HTTP calls, events and WebSocket with
  no transport code here. A service reads inbound baggage only with `isBaggageTrusted`
  (`SERVER_IS_BAGGAGE_TRUSTED`, off by default; the same for the WebSocket server), and only as a
  suggestion: a value its own middleware sets replaces it. A WebSocket connection reads it from
  its upgrade and keeps it for its whole life. `caller.language` and `caller.locale` from baggage
  go through the language policy like `callLanguage`'s (`aslInboundFilter` of `@leyyo/core`,
  exported for it in 4.1.227, decided 2026-11-15); a tag it does not accept is dropped. They
  travel next to `callLanguage`'s own entries, a few bytes more in the 8 KB of baggage.

## 7. Session changes, lifetimes and time limits of the stores (`@leyyo/caller-session`, `-csrf`, `-limit`)

Decided 2026-11-24 (caller-5, caller-6, caller-10).

- The CSRF token follows the session on its own. `@leyyo/caller-session` and `@leyyo/caller-csrf`
  must not import each other, so the change goes through `sessionChanges` of `@leyyo/caller`:
  `regenerate()` and `destroy()` call `notify(ctx, { sessionId })` after `caller.sessionId`
  moved, and the CSRF package listens from the moment it loads and calls `csrfGuard.renew(ctx)`
  for the new id (unbound after `destroy()`). It renews only in an HTTP call (a request and an
  answer, since the token lives in a cookie of the answer) and while its section is on. The
  renewed token is in `csrfContext.token`, so a sign-in answers `csrfGuard.token(ctx)`; an
  explicit `renew` after it only issues the last token, which wins.
- A sign-in that moves `caller.sessionId` another way (the `sid` of a token) still calls
  `csrfGuard.renew(ctx)`: nothing tells the CSRF package about it.
- A listener that throws fails the call that changed the session. A developer error is never
  hidden: an application with the CSRF package loaded but neither `CALLER_COOKIE_SECRETS` nor
  `@leyyo/protect` fails at `regenerate()` with `leyyo.caller.cookie.no-secret`, instead of
  answering a sign-in whose next call would be refused.
- Absolute lifetime: with `CALLER_SESSION_IS_ROLLING` every call moves the end forward, so a
  session in use never ended. A session now ends `CALLER_SESSION_MAX_LIFETIME_MS` (seven days,
  `0` off) after its creation: the record keeps `createdAt`, the end written is the earlier of
  `ttlMs` from now and `createdAt + maxLifetimeMs`, and the cookie's `Max-Age` is the time left.
  `regenerate()` keeps the creation time, so a new id never extends the lifetime. A loaded record
  past its lifetime (the setting may have shrunk since it was written) is not taken and is
  deleted; a session that passes it during a call is deleted at the end of the call and its
  cookie cleared. A record of an older version without `createdAt` counts from the call that
  loads it, so no session ends at once after an upgrade.
- The sweep has a time limit, `CALLER_SESSION_SWEEP_TIMEOUT_MS` (30 seconds): only one sweep runs
  at a time, so a store that never answered held the flag and stopped the sweeps for good. A
  sweep past its limit is logged and given up, the next one may start, and its late answer is
  ignored.
- The session is saved after the handler succeeded. A store that fails then is logged as an
  error, never answered with a 5xx: the handler's work is done (an order placed, a mail sent), and
  a 5xx would make the client repeat it.
- The rate limiter has a time limit on Redis, `CALLER_LIMIT_REDIS_TIMEOUT_MS` (one second, `0`
  none). The insurance limiter of `rate-limiter-flexible` takes over only when Redis fails, not
  when it hangs, so a Redis that hangs held every call. Past the limit the counter of the instance
  (the same insurance limiter) counts the call, and a warning is logged per call.

- **Log out everywhere (the user, 2026-12-26).** `userSignOut` of `@leyyo/caller` is the one call;
  `@leyyo/caller-session` and `@leyyo/websocket` register their part (`onSignOut`), so neither
  imports the other. A session record holds `userId` (indexed), from `signIn(ctx, { userId })` or
  `caller.userId`; `SessionStore.destroyOf` is required, not optional: a store without it would let
  a sign-out look done. The connections run last (`isLast`), after their sessions are gone. An
  existing session table needs its new index: `leyyo run core.schema`.

## 8. Idempotent calls (`@leyyo/caller-idempotency`, `@leyyo/caller-testing`)

Decided 2026-12-02 (server-40 of leyyo/common-mono's `todo.md`, the user's decisions on Claude's
proposal; built the same day).

- **Scope.** The id of a key is SHA-256 of the tenant (`caller.tenantId`, or
  `idempotency.useTenant(reader)`; caller-507, 2026-12-30), the caller (`caller.userId`, else `caller.clientId`, else `caller.sessionId`; never the IP),
  the route (the FQN of the controller and its method) and the key. A caller with none of them
  shares the scope of the route. The store sees only the digest.
- **Fingerprint.** SHA-256 of the body, the route parameters and the uploaded files of an HTTP
  call, object keys sorted (the raw input of the handler on other transports). Another fingerprint
  with the same key is 422 `IdempotencyKeyReusedError`, after the call and while it runs. An
  uploaded file counts with its name, type, size and a SHA-256 of its bytes, so a keyed upload is
  read once more, as a stream; a request without files has the fingerprint it had before files
  counted.
- **The key.** `Idempotency-Key` (`CALLER_IDEMPOTENCY_HEADER`), read from `CALL_REQUEST` only,
  never from a query stand-in. The draft writes it as an sf-string (`"abc"`); a quoted value is
  unquoted, a bare one taken as it is. 1 to `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH` (255) printable
  ASCII characters, else 400 `IdempotencyKeyInvalidError`; none on a `required` route is 400
  `IdempotencyKeyMissingError`; none elsewhere runs the call as usual.
- **Running.** The running call is held by a lease of `@leyyo/lock`
  (`caller-idempotency:<digest>`, `CALLER_IDEMPOTENCY_LEASE_MS`, 30 s, renewed every third), next
  to a `running` record with the fingerprint. A call that finds the lock held answers 409
  `IdempotencyKeyRunningError` with `Retry-After` (`CALLER_IDEMPOTENCY_RETRY_AFTER_SECONDS`, 1).
  A call that gets the lock reads the record again: a `completed` one is replayed, a `running` one
  belongs to a holder that died (its lease ended) and is taken over with an update by revision;
  with `keepServerErrors` it is not run but answered 409 `IdempotencyOutcomeUnknownError`
  (2026-12-24), since that route asked for no second run of work that may be done.
- **Finished.** A success or a 4xx is written as `completed` with an update by the revision of the
  running record, so a holder whose lease ended and whose key was taken over cannot overwrite the
  new answer (its write is refused and logged). A 5xx (thrown, or a status the handler set), a
  stream remove the record. An answer that cannot be stored is written as `completed` without one
  (2026-12-25): the work is done, so a repeat gets 409 `IdempotencyOutcomeUnknownError`. A store that fails after the
  handler is asked again for up to a second under the lease (2026-12-24), then logged, never turned into another answer: the work is done.
- **The stored answer.** A success keeps the status the handler set (none keeps the route's
  default on the replay), its media type, the headers of `CALLER_IDEMPOTENCY_KEPT_HEADERS`
  (`Location`, `Content-Location`, `ETag`, `Last-Modified`, `Link`, `Content-Disposition`; never
  `Set-Cookie`) and the result serialized; bytes as base64. The replay returns the result through
  the output pipeline of the route again, so the body is the same. A 4xx keeps the error's public
  JSON, its status and its headers; the replay throws the revived error (`reviveError`), so its
  text is in the language of the repeat.
- **Replay headers.** `Idempotent-Replayed: true`, the key header echoed as it came, and
  `Cache-Status: leyyo-idempotency; hit` (RFC 9211, `CALLER_IDEMPOTENCY_CACHE_NAME`; server-436's
  caller part), on a replayed success and a replayed error.
- **Personal data.** The fields marked `@Pii` or `@Secret`, at any depth, in the declared answer
  type of the route (`@Output`, else its recorded signature) or in the class of a value, are
  encrypted with `@leyyo/protect` (purpose `leyyo.caller.idempotency`, one payload per field)
  and decrypted on the replay. `@leyyo/protect` is an optional peer found on `globalThis`, as in
  `@leyyo/caller-cookie`; an answer with such fields and no loaded key ring is sent, not stored
  (`leyyo.caller.answer.no-protection` logged), so a repeat runs again. Sealing loses nothing, so
  every doubt seals: a field personal in one member of a union, a key the type does not declare. A
  value without the form of a declared type with personal data is not stored
  (`leyyo.caller.answer.unmapped`).
- **The store contract** is small, so a store of system records can carry it: `now()`, `get`,
  `insert` if absent, `update` and `remove` by revision, each record with its time to live by the
  store's clock (`CALLER_IDEMPOTENCY_TTL_MS`, 24 h; `@Idempotent({ ttlMs })` per route). Never
  Redis: answers are data that must survive. The shared store suite (`idempotencyStoreSuite`) is
  under `@leyyo/caller-testing/suite` (`mon.4.6`).
- **Attached by a setup** (caller-361, the store convention of the user, 2026-12-07,
  `docs/stores.md` of leyyo/common-mono): `IdempotencyRecords.create(name?).configure({ store })
.attach()` of `@leyyo/caller-idempotency-records` builds the records store, hands it to
  `idempotency.attach(name, store)` and adds it to `entityLoops`; `@Idempotent` reads the store
  `main` (`idempotency.get()`). `idempotency.use(store)` and the exported `recordsIdempotencyStore`
  are gone, without deprecation. The memory store moved from `@leyyo/caller-testing` into
  `@leyyo/caller-idempotency` (`idempotency.attachMemory`, `memoryIdempotencyStore`): without an
  attached `main` one is made, with a developer warning in `development` and `test`, elsewhere
  refused unless a reason is given (`memory: { reason }`, `CALLER_IDEMPOTENCY_MEMORY_REASON`). The
  start (`IdempotencyHost`) makes and checks it when `@Idempotent` is used, so the former
  `leyyo.caller.idempotency.no-store` is gone.
  2026-12-23 (the user): a process that never starts `IdempotencyHost` (no lifecycle, only
  `idempotency.handle`) has no start to fail at, so there the first call with a key checks the
  memory `main` before the store keeps anything: refused, the call fails with
  `leyyo.caller.idempotency.memory-refused`; allowed, the line `…memory.exception` is logged then
  (now with a `hint`). Each store is checked and logged once, whichever comes first, the start or
  the first call; a later call costs one flag. Before the config stage the variable cannot be read,
  so the check waits for the start or the next call. An empty option no longer hides the variable
  (before, `memory: { reason: '' }` was refused although the variable was set). A store taken with
  `idempotency.get()` and written by hand is not checked there.
  2026-12-29 (caller-498): the stated reason of the keys covers the locks of the running calls when
  no lock store is attached; before, each needed its own (`LOCK_MEMORY_REASON`). With the keys in
  one process shared locks protect nothing more, so a second reason said nothing new. The locks
  then live in a memory store of their own, `caller-idempotency`, not in the lazy `main` of
  `@leyyo/lock`: the reason never lets another lock of the application run in memory. The other
  way round is still refused: durable keys with locks in memory let two pods run one key at once.
- **The durable store** (2026-12-02, the user): not SQL and document drivers of this repository but
  a records store on `@leyyo/record` of leyyo/entity-mono, the shared layer of system
  records; its collection is named `idempotency` in the namespace `caller`, which the layer writes
  as `leyyo_caller_idempotency`. Built the same day as `recordsIdempotencyStore({ store,
expireEveryMs, clockRefreshMs })` of `@leyyo/caller-idempotency-records`
  (`workspaces/idempotency-records`):
  - **A package of its own**, not a store inside `@leyyo/caller-idempotency`: the store needs
    `@leyyo/entity` and `@leyyo/record` as peers, and an application on another store (or
    a function platform without record stores) should not install entity-mono for idempotency;
    its server tests also need six record stores and their drivers as dev dependencies.
  - **The body** is `{ value, expiresAt }`; `expiresAt` is the TTL field (indexed as `ttl`), set
    to the store's `now() + ttlMs` on every write. `open()` is the collection's `start()`,
    `ensure()` is left to the schema step, `insert` is `insertIfAbsent`, `update` and `remove` go
    by revision with `RecordConflictError` mapped to `undefined` / `false`.
  - **Ended records.** The layer's writes by revision would also take an ended record nobody
    wrote over; the contract treats it as absent, so `update` and `remove` first read the live
    record and compare its revision (one more read per write; the window between the read and
    the write only lets a record that ended in it be written, as if a moment earlier).
  - **Expiry.** The store is an `EntityLoop` of `@leyyo/entity`: `entityLoops.add(store)` starts
    it when the application is ready (`start()` checks the record store, then `expire()` every
    `expireEveryMs`, 10 minutes, one at a time, a failure logged as a warning) and stops it when
    it drains; a platform cron ticks it once (`tick`) when it runs no loop. Every pod expires:
    one `DELETE` on SQL, a sweep by CAS on the document stores, both safe to run at once.
  - **Tests.** The shared suite (caller-t235 to t243) on the memory record store, with a fake
    clock and the real one, and on PostgreSQL, MySQL, SQL Server, Oracle, MongoDB and Couchbase
    when their keys are set (each test on an emptied collection); the store's own tests are caller-t296 to t300.
- **Transports.** HTTP on every provider and the function platforms, through the call layer of the
  core (`CALL_REQUEST`, the handler interceptor, `HTTP_RESPONSE` only for the status and headers;
  `HTTP_REQUEST` for the body and the route parameters of the fingerprint).
- **Queue and broker consumers** (server-40, built 2026-12-02): `@Idempotent` runs in the `event`
  context too, so a redelivered job or message runs once and its first result (a success or a 4xx)
  is kept. The key is read from `CALL_REQUEST`, which `@leyyo/broker` fills with the headers of a
  message and `@leyyo/queue` (from 2.0.59, the same change) with those of a job, names in lower
  case; the mechanism lives here only, so any transport that fills the call request is covered.
  Without the header, a field of the handler's input of the format `leyyo.caller.IdempotencyKey`
  carries the key (the user's note: "a payload field elsewhere, a type marker"); the header wins.
  The fingerprint of such a call is the raw input (the data of the job or the message). A 409 is
  thrown to the queue or the broker, which tries again later; a 5xx frees the key.
- **The key format** `leyyo.caller.IdempotencyKey` (`IdempotencyKey`, a validator with the
  primitive `string`, like core's `leyyo.core.Email`): printable ASCII; its length is checked by
  `@Idempotent` against `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH` (400 `IdempotencyKeyInvalidError`),
  since the format cannot read the config. Named in the package's namespace (`leyyo.caller`), not
  `leyyo.IdempotencyKey` as the first note had it. A key from a field is never echoed as a header
  on a replay.
- **No `@leyyo/server` peer**: the fingerprint reads the body, the route parameters and the files
  from `HTTP_REQUEST` and the answer is captured through `HTTP_RESPONSE`, both of
  `@leyyo/common-http`, so the package depends on the HTTP contract, not on `@leyyo/server`.
- **Names.** `@Idempotent({ ttlMs, required })`: the draft's `ttl` carries its unit (`nam.2.10`).

## 9. Sessions on the system records (`@leyyo/caller-session`, `@leyyo/caller-session-records`)

Decided 2026-12-02 (entity-681 of leyyo/common-mono's `todo.md`, caller sessions among the users of
the system record layer; caller-301 in the same round).

- **The durable store** moves from `sessionStores.document(collection)` of
  `@leyyo/caller-session` to `recordsSessionStore({ store, clockRefreshMs })` of
  `@leyyo/caller-session-records` (`workspaces/session-records`), a package of its own for the
  reasons of section 8 (peers `@leyyo/entity` and `@leyyo/record`, four entity adapters
  for its tests). Its collection is `sessions` in the namespace `caller`: `leyyo_caller_sessions`.
- **Attached by a setup** (caller-362, `docs/stores.md` of leyyo/common-mono):
  `SessionRecords.create(name?).configure({ store }).attach()` hands the store to
  `sessions.attach(name, store)`; the middleware reads `main`. `sessions.useStore(...)` and the
  exported `recordsSessionStore` are gone. The memory default stays, but at its first use it runs
  with a developer warning in `development` and `test` and is refused elsewhere unless a reason is
  given (`memory: { reason }`, `CALLER_SESSION_MEMORY_REASON`), instead of the former warning
  outside a local run.
  2026-12-23 (the user): the check is at the first call with a session (sessions have no start
  check), once per store; before the config stage the variable cannot be read, so a call there is
  not decided and the next call after the load is. The line `…memory.exception` carries a `hint`,
  and an empty option no longer hides the variable.
  `@leyyo/caller-session` keeps only the memory store; the document store and its
  `SessionCollection` and `SessionQuery` are removed. Sessions were never kept in Redis only; a
  cache in front of the records store may only be cache-aside (caller-7).
- **The store's clock.** `SessionStore` gains an optional `now()`. When a store has it, the
  middleware takes every time from it (the creation and the end of a session, whether a record
  ended, the time handed to the sweep), never from the pod, so every pod ends a session at the
  same moment. The records store answers the collection's `now()` (the offset kept for
  `clockRefreshMs`); the memory store has none and uses the pod's clock.
- **The body** is `{ data, expiresAt, createdAt }`, the fields the document store wrote;
  `expiresAt` is the TTL field. `set` is `insertIfAbsent`, else an `update` at the revision found;
  `update` reads the live record and writes at its revision, `false` when there is none (an ended
  or destroyed session is never made again); `destroy` reads and removes at the revision. A write
  that lost a race (`RecordConflictError`) is read and written again after a random wait of up to
  5 ms, ten times in all, then thrown: the last writer wins, as on the memory store.
- **Expiry** is the middleware's sweep (`CALLER_SESSION_SWEEP_INTERVAL_MS`), which calls the
  store's `sweep`, the collection's `expire()`: every ended record by the store's clock, safe on
  every pod at once. No `EntityLoop` of its own: the sweep of the middleware already runs and stops
  with the lifecycle.
- **Data of the document store** (`@leyyo/caller-session` up to 2.0.17) is never read, moved or
  dropped by the new store: without a copy its users sign in again once; an application that
  keeps them copies the live documents once into the collection (`insertIfAbsent`, same fields);
  the old collection is dropped by hand after the longest session lifetime. No leyyo package drops
  a table or a collection on its own.
- **The published id (caller-301).** `load()` wrote the id of every new session into
  `caller.sessionId`, also of one never stored, so `rateLimiter.consume(ctx, { by: 'session' })`
  after `@CallerSession()` counted a fresh random id on every call of a client that drops its
  cookie. Now a new session's id is published only once it is going to be stored: at its first
  value (a new session without values is never stored), or at `regenerate()`, a step of the
  application; a loaded session's id at once, as before. The CSRF token of a new session is bound
  to it when it is issued after the first value. A client that drops its cookie still gets a new
  session wherever a handler writes into one before the count; counting by session is meant for
  stored sessions, by IP for the rest.
- **IPv4 inside IPv6** (caller-301's rest). Besides the mapped form (`::ffff:a.b.c.d`), the
  translated (`::ffff:0:a.b.c.d`, RFC 2765) and the deprecated compatible form (`::a.b.c.d`, not
  `::` and `::1`) are counted as their IPv4 address, never in one /64 bucket.
- **Tests.** The shared session suite (caller-t302 to t310, `sessionStoreSuite` of
  `@leyyo/caller-testing/suite`) on the memory store, on the records store on the memory entity
  store (a fake clock and the real one) and on PostgreSQL, MySQL, SQL Server, Oracle, MongoDB and
  Couchbase when their keys are set; the records store's own tests are caller-t311 and t312, the published id
  caller-t313, the IPv4 forms caller-t314, and a bulk request counted by IP caller-t315.
