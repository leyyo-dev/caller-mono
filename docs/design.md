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
- What passes: a call without `Origin` and `Referer` (other services, many tools); a call without
  the `App` header (browsers, other services); an app without a minimum. An app that sends a name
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
