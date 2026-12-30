# Contributing

Leyyo monorepo of the caller middleware (the leyyo `mon` and `prv` rules, `mon.11.9`): middleware
that find out who is calling from the headers of a call and write it into the call's context, and
the geo reference data. The base package `@leyyo/caller` (the `caller` context fields, the header
reader, the shared parts) lives in `workspaces/base`; every other package lives in
`workspaces/{role}` and is published as `@leyyo/caller-{role}` (`workspaces/ip` is
`@leyyo/caller-ip`). The root `workspaces` field lists them in build order. Versions, commits,
banners and publishing come from the global leyyo CLI (`npm i -g @leyyo/cli-runner`); nothing a CI
runs needs it. The decisions are in `docs/design.md`, open work in `docs/todo.md` of leyyo/common-mono.

## Dependencies

- `@leyyo/core` and `@leyyo/server` (for `HTTP_REQUEST` / `HTTP_RESPONSE`) come from the registry.
  `@leyyo/core` and `@leyyo/caller` are peer dependencies of every middleware package, and dev
  dependencies for its own tests; `@leyyo/caller` is linked from `workspaces/base` (`"*"`).
  `@leyyo/server` is a peer of the packages that read or write the HTTP call (`app`, `cookie`,
  `csrf`, `limit`, `origin`, `session`); `agent`, `gateway`, `ip` and `language` read the
  caller's request of `@leyyo/core` only. `csrf` and `session` build on `@leyyo/caller-cookie`.
  `@leyyo/caller-geo` needs only `@leyyo/core`.
- `@leyyo/caller-idempotency` builds on `@leyyo/lock` (a peer: the application attaches the lock
  store) and has `@leyyo/protect` as an optional peer, found on `globalThis` like
  `@leyyo/caller-cookie` does. It reads and writes the HTTP call through `HTTP_REQUEST` and
  `HTTP_RESPONSE` of `@leyyo/common-http` (a peer), not `@leyyo/server`, which only its tests take,
  as a dev dependency, to run routes on the memory provider. Its tests take `@leyyo/broker` and `@leyyo/queue` as dev
  dependencies, for their memory drivers. `@leyyo/caller-testing` holds the shared store
  suites (`/suite`, the only package with `vitest` as a peer, `mon.4.6`); packages take it as a dev
  dependency. `@leyyo/caller-idempotency-records` is the durable store on `@leyyo/record`
  (peers `@leyyo/entity` and `@leyyo/record`), a package of its own so
  `@leyyo/caller-idempotency` never depends on entity-mono; its tests take the entity adapters of
  PostgreSQL, MySQL, MongoDB and Couchbase as dev dependencies. `@leyyo/caller-session-records`
  is the durable session store on the same layer, for the same reasons; `@leyyo/caller-session`
  keeps only the memory store, and `@leyyo/caller-testing` takes `@leyyo/caller-session` as an
  optional peer for its session suite.
- Each package is the only one that installs its library, and re-exports it, in the spirit of
  `prv.3.2`. The exception is geoip-lite in `@leyyo/caller-ip`: importing it loads about 100 MB of
  data, so it is loaded on the first lookup and not re-exported.
- ua-parser-js stays on 1.x, the last MIT-licensed line; 2.x is AGPL.
- structured-headers (`@leyyo/caller-gateway`) reads and writes the RFC 8941 dictionary of the
  gateway's `Caller` header; it stays on `~2.1.1`.
- Inside this repository packages resolve to their source through the `@leyyo/caller-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.

## Code

The code rules of leyyo/common-mono's `CONTRIBUTING.md` apply here as they are: English, JSDoc on
every export, `.ts` extensions in relative imports, `import type`, full strictness, no `any`,
standard TC39 decorators, `@leyyo/core` imported first.

- A middleware is defined with `defineCallerEnricher`: it runs in the calls of `CALLER_CONTEXTS`,
  writes into `caller` and never ends a call (an error is logged as a warning).
- A middleware that refuses calls is a check of its own (`defineCheck`), next to the enricher whose
  tool it uses (`CallerOriginCheck`, `CallerAppCheck`): it throws one error class per kind of
  refusal, works without the enricher, and refuses only when its `shouldRefuse` setting is on
  (`docs/design.md`).
- An enricher whose fields the gateway's `Caller` header carries is defined with
  `isReplacedByGateway: true`, so it does nothing while `@CallerFromGateway` of
  `@leyyo/caller-gateway` fills `caller` (`callerGatewaySwitch`, `docs/design.md` section 6). A new
  field of `caller` is carried and `propagate`d unless it is personal data or a token's.
- Values go into `caller` as small scalars (ctx.6.1); personal data is marked `pii`.
- Every middleware has a `switchable` config section `CALLER_<ROLE>` and a tool object
  (`languageReader`, `agentParser`, `ipResolver`, `appParser`, `originClassifier`) with its
  `settings`; code wins over the environment.
- Headers are read with `callerHeaders.read`, which also takes their query stand-in
  (`?--<header>=`); the IP address and its forwarding headers, `Origin`, `Referer` and the
  credentials (`Authorization`, `Proxy-Authorization`, `Cookie`) never are. The list lives in
  one place, `NEVER_FROM_QUERY` of `workspaces/base/src/headers.ts`; no caller repeats it.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[caller-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono).
- `describe`/`test` are imported from `vitest` (never `it`); assertions use `node:assert`
  (`import { strict as assert } from 'node:assert'`), and `testMatch` of `@leyyo/core/testing`
  where it has no form (`same`, `like`, `error`, `anyOf`, `text`, `someOf`). Never Vitest's
  `expect`; ESLint asks for `test` and for an assertion in every test.
- A middleware is tested by invoking it on a `HandlerContext` with `HTTP_REQUEST` set, inside
  `asl.run('http', ...)`; no test starts a server or reaches the network. The tests build that
  call with the helpers of `test/support.ts` at the root (`inCall`, `enrich`, `runCheck`,
  `handlerContext`, and `guardSuite` for the guard tests); no test file declares its own. Config
  sources, thrown errors and waiting come from `testTool` of `@leyyo/core/testing`. `@leyyo/server`, which they need, is a dev dependency of the root.
- Literals have a file of their own and are registered in the package's `src/literals.ts`
  (`OriginKind`, `CookieSameSite`, `RateLimitField`, the geo lists), with their texts in its
  `en.json`, checked by its texts test.
- Test runs are quiet: console output shows only for failing tests, and test workers write
  nothing to stdout (`vitest.setup.ts`).
- The record stores of `@leyyo/caller-idempotency-records` and `@leyyo/caller-session-records` run
  on the servers of the leyyo catalog when their keys are set (`test/servers.test.ts`), skipped
  otherwise. Each such suite names what it runs against with `vitestKit.useRealRun(...)` of
  `@leyyo/test` (a dev dependency of the root); a full run with the server keys and
  `LEYYO_REAL_RUNS=1` (`LEYYO_REAL_RUNS=1 npm test`) records it in `docs/real-runs.json`. Never
  record with a filter (`-t`, one file), never write a line by hand.

## Notes from the todo (2026-11-09)

- The JWT check (`@leyyo/caller-auth`) moved to leyyo/security-mono as `@leyyo/security-jwt`
  (2026-11-11); it still fills `caller.userId`, `clientId`, `sessionId`, `actorId` and `tenantId`.
- Getting a token of our own for outgoing calls (the `CLIENT_ID` / `CLIENT_SECRET` of the old
  `hdr-auth`) is the `tokenProvider` of `HttpClient` in leyyo/http-mono, not a middleware here.

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of each package it changes and leaves the others as they are. Stage the files (`git add`), then `leyyo commit "<message>"` raises the build number of the changed packages when needed (`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook (`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves the version of a package that did not change. `leyyo publish` pushes, tests, builds and publishes to Verdaccio what it lacks.
