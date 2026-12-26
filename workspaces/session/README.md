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

 ░███████  ░███████  ░███████░███████ ░██ ░███████ ░████████
░██       ░██    ░██░██     ░██       ░██░██    ░██░██    ░██
 ░███████ ░█████████ ░███████░███████ ░██░██    ░██░██    ░██
       ░██░██              ░██     ░██░██░██    ░██░██    ░██
 ░███████  ░███████  ░███████░███████ ░██ ░███████ ░██    ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 session
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/caller-session

Sessions of HTTP calls: the session id travels in a cookie (signed with the secrets of
`@leyyo/caller-cookie` when they are set), the values are kept in a store, and the middleware
writes a session after the handler only when it changed (or to move its end forward), so a call
that only reads its session costs no write to the store.

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerSession, sessions } from '@leyyo/caller-session';
import { SessionRecords } from '@leyyo/caller-session-records';

pipeline.use(registry.get(CallerSession)); // every call; or @CallerSession() on a route
SessionRecords.create().configure({ store: 'main' }).attach(); // the table leyyo_caller_sessions

// In a handler (`ctx` is its HandlerContext):
const session = sessions.of(ctx);
session.set('cart', items);
session.get('cart');
sessions.signIn(ctx, { userId: user.id }); // at a sign-in: a new id, signed in, the user's
session.destroy(); // sign-out: the store forgets it, the cookie is deleted
session.createdAt; // when it was made (milliseconds since the epoch)
```

- **Log a user out everywhere:** `await userSignOut.everywhere(user.id)` of `@leyyo/caller` ends
  every session of the user (after a password change, a stolen device, a dismissal), then cuts the
  user's open WebSocket connections on every pod (`@leyyo/websocket`), and answers how many
  (`{ sessions: 3, 'websocket-connections': 1 }`; caller-t485).
  - A session knows its user from `signIn(ctx, { userId })`, else from the first call that has
    `caller.userId` (caller-t486); a session written by an older version gets it at its next call.
  - A call of the user that runs meanwhile never brings its session back. To keep the device that
    asked, sign it in again afterwards: `sessions.signIn(ctx, { userId })` (caller-t487).
  - It fails when something could not be ended (`MultipleError`, after everything else was): call it
    again. A JWT already handed out stays valid until it expires; keep those short, or answer
    `isSessionRevoked` in the provider.
  - Add what the application keeps itself:
    `userSignOut.onSignOut('refresh-tokens', (userId) => tokens.removeOf(userId))`.
- Stores (`docs/stores.md` of leyyo/common-mono): the middleware uses the store `main`.
  `SessionRecords.create().configure({ store: 'main' }).attach()` of
  `@leyyo/caller-session-records` attaches the durable store on the system records of
  `@leyyo/record` (the table `leyyo_caller_sessions` on any record store);
  `sessions.attach(name, store)` takes a `SessionStore` of your own, `sessions.get(name?)` answers
  an attached one, and a name attached twice is `leyyo.caller.session.name-taken`.
  `sessions.attachMemory(name?, { maxRecords?, memory? })` keeps them in the process; without an
  attached `main` a memory one is made at the first call with a session
  (`sessionStores.memory()` makes one without attaching it, for a test).
  Sessions are data that must survive, so they are kept in the database, never in a cache only;
  a cache in front of the database store may only be cache-aside. The document store
  (`sessionStores.document(collection)`) was removed on 2026-12-02: its sessions stay in their
  collection, see "Moving from the document store" of `@leyyo/caller-session-records`.
- A store with a clock (`SessionStore.now()`, the database's) gives every time the middleware
  uses: the end and the creation of a session, whether it ended, the sweep; so every pod ends a
  session at the same moment. A store without one (the memory store) uses the pod's clock.
- The memory store is bounded: at most `CALLER_SESSION_MAX_RECORDS` (100,000) sessions; when it is
  full the anonymous session written longest ago (the one that ends first) is evicted, counted in
  `store.evicted` and logged (`session store full, sessions evicted`, at most once a minute;
  caller-t196, caller-t354). Signed-in sessions are evicted only when no anonymous one is left, so
  a flood of anonymous sessions (a bot putting something into a cart from 100,000 addresses)
  never signs the users out (caller-t390). A session is signed in (`session.isSignedIn`, kept in
  the record as `isSignedIn`) once it was regenerated, `session.regenerate()` being the step right
  after a sign-in, or once a call wrote it with `caller.userId` set (caller-t391); call
  `sessions.signIn(ctx)` (or `regenerate()`) at every sign-in, also for that.
- Session fixation: `sessions.signIn(ctx)` gives the session the request brought a new id right
  after the credentials were checked, so an id set in the browser before (a link, a sibling
  subdomain, a shared machine) never becomes a signed-in session; the old id is gone from the
  store (caller-t393). A call that ends with `caller.userId` on a session it brought stored as
  anonymous, with its id unchanged, logs the developer warning `leyyo.caller.session.fixation`
  once (caller-t394); a new session is never reported, its id was made in that call. The cookie is
  `__Host-sid`, so a sibling subdomain cannot set it either.
- The memory store keys a session by its id as it is: a leak of its records is a leak of the
  process's memory, which holds the cookie secrets too, so hashing the ids there would protect
  nothing. The records store of `@leyyo/caller-session-records` keys them by their SHA-256.
  Other instances do not see its sessions and a restart loses them, so at its first use it runs in
  `development` and `test` with a developer warning (`leyyo.caller.session.memory`), elsewhere
  (`DEPLOY_ENV`) only with a reason, `attachMemory('main', { memory: { reason } })` or
  `CALLER_SESSION_MEMORY_REASON`; without one the call fails with
  `leyyo.caller.session.memory-refused`.
- Ended sessions are deleted by a sweep every `CALLER_SESSION_SWEEP_INTERVAL_MS` (one minute; a
  loop of `backgroundWork` of `@leyyo/core` started by the first call, stopped by
  `sessions.close()`, which the lifecycle calls after the drain; a running sweep is deferred work,
  so the stop of the application waits for it before the store closes): the memory store
  deletes all of them, the records store all of them by the store's clock (`expire` of the
  collection). A custom `SessionStore` takes part with `sweep(now, limit)`, at most
  `CALLER_SESSION_SWEEP_BATCH` (1,000) per sweep.
  A sweep the store does not answer in `CALLER_SESSION_SWEEP_TIMEOUT_MS` (30 seconds) is given up
  and logged (`session sweep timed out; the next sweep starts again`), so a store that hangs once
  never stops the sweeps; its late answer is ignored (caller-t201).
- A session ends `CALLER_SESSION_TTL_MS` after it was last written, and never later than
  `CALLER_SESSION_MAX_LIFETIME_MS` (seven days) after it was made, however often it is used: with
  `CALLER_SESSION_IS_ROLLING` a busy session would otherwise never end (caller-t204). `0` turns the absolute
  limit off. `regenerate()` keeps the creation time (`session.createdAt`), the record keeps it as
  `createdAt`, and the cookie's `Max-Age` never outlives the session (caller-t204, caller-t312). A session past its lifetime
  is deleted when a call meets it; one that passes it during a call is deleted at the end of the
  call and its cookie cleared. A record without `createdAt` (written by an older version) counts
  from the call that loads it.
- A failed call writes no value of the session, but `destroy()` and `regenerate()` count also when the
  call then throws (`sessions.of(ctx).destroy(); throw new UnauthorizedError()`): the session is
  ended and its cookie deleted, or it moves to the new id as it was before the call, not signed in by
  it, and the old id ends (caller-t453, caller-t454).

  **Behaviour change (2026-12-24):** before, both were lost with the call and the old id stayed valid.

- A call that keeps nothing in a new session gets no cookie. Storing
  empty sessions would make a record for every call that comes without a cookie (a crawler, a
  health check, a first visit), which the store keeps and sweeps for nothing and which would push
  real sessions out of the bounded memory store.
- The session is written after the handler succeeded. A store that fails then is logged as an
  error (`session could not be saved after the call`); the call keeps its answer, never a 5xx (caller-t203).
- With `CALLER_COOKIE_SECRETS` the id is signed and an unsigned id is not taken; without them the
  random id (24 bytes) is trusted as it is. With `CALLER_COOKIE=off` the secrets are not read, so
  sessions refuse every call (`leyyo.caller.session.cookie-off`) instead of taking unsigned ids.
- A session a call loaded is only updated while the store still has it (`SessionStore.update`):
  a session another call ended meanwhile (a logout) is never made again (caller-t190, caller-t191).
- A call that changed nothing only moves the end of the session (`SessionStore.touch`), so it never
  brings back what another call changed or deleted meanwhile (caller-t455). A value changed in place
  (`(session.get('cart') as string[]).push(...)`) counts as a change (caller-t457). A custom store
  without `touch` gets the session it holds then with the new end, with a short race left between the
  read and the write (caller-t456); give it `touch(id, end)`, one atomic step. Of two calls that both
  change the session, the last one written wins.

  **Behaviour change (2026-12-24):** before, with `CALLER_SESSION_IS_ROLLING` every call wrote the
  values it had read at its start.

- An answer that sets or deletes the session cookie is never one a shared cache may keep: its
  `Cache-Control` becomes `private`, without `public` and `s-maxage` (`cookieJar.keepPrivate`,
  caller-t458). With `CALLER_SESSION_IS_ROLLING` that is every answer of a call with a session, so
  leave `@CallerSession()` off the routes a CDN should cache.

  **Behaviour change (2026-12-24):** before, an answer of `@CacheResponse({ isShared: true })` went out
  as `public` together with the session cookie.

- An ended session is also deleted from the store when a call meets it.
- The session id is `caller.sessionId` once a stored session is loaded, or a new one is given its
  first value (only then is it stored at the end of the call), or `regenerate()` gives a new id;
  none after `destroy()`. A new session nothing was written into has no id in `caller`, so
  `rateLimiter.consume(ctx, { by: 'session' })` after `@CallerSession()` counts a client that sends
  a random `sid` on every call by its IP, never by a fresh id (caller-301; caller-t229, caller-t313). Issue the CSRF token of
  a new session after its first value, so it is bound to it. `@CallerSession()` wraps the whole call
  (its checks too), so `@CallerCsrf()` binds its token to the session and refuses a token bound to
  none while the call carries a session (caller-214; caller-t385). `@CallerSessionId()`
  (`pipeline.use(registry.get(CallerSessionId))`) writes the id of the session cookie before the
  checks where the session itself is not loaded, so `@RateLimit({ by: 'session' })` counts it. It writes only the id of a session the store has and
  that has not ended: a client sending a random `sid` on every call gets no field, so the limiter
  counts it by its IP instead of a fresh counter per id; the same for a signed id of a session
  that ended or was destroyed. `@CallerSessionId()` reads the store for it, and
  `@CallerSession()` takes that read in the same call instead of reading again. A session id
  of a token (`@leyyo/security-jwt`, its `sid`) always wins: neither middleware replaces it (caller-t194).
- `regenerate()` and `destroy()` tell `sessionChanges` of `@leyyo/caller` after `caller.sessionId`
  moved. `@leyyo/caller-csrf` listens: in an HTTP call it renews the CSRF token for the new id (or
  unbound after `destroy()`), in its cookie and `csrfContext.token`, so a sign-in needs no
  `csrfGuard.renew(ctx)`. A listener that throws fails the call: with `@leyyo/caller-csrf` loaded
  (and `CALLER_CSRF` not `off`) but neither `CALLER_COOKIE_SECRETS` nor `@leyyo/protect`,
  `regenerate()` and `destroy()` fail with `leyyo.caller.cookie.no-secret`.

| Key                                | Default     | What                                                                                         |
| ---------------------------------- | ----------- | -------------------------------------------------------------------------------------------- |
| `CALLER_SESSION`                   | on          | `off`: no session is read or written                                                         |
| `CALLER_SESSION_COOKIE_NAME`       | `sid`       | the cookie of the session id; `__Host-sid` while the cookies are `Secure` without a `Domain` |
| `CALLER_SESSION_TTL_MS`            | `86400000`  | how long a session lives without a call                                                      |
| `CALLER_SESSION_IS_ROLLING`        | `true`      | every call moves the end forward                                                             |
| `CALLER_SESSION_MAX_LIFETIME_MS`   | `604800000` | the longest a session lives from its creation; `0`: no limit                                 |
| `CALLER_SESSION_SWEEP_INTERVAL_MS` | `60000`     | how often ended sessions are deleted; `0`: never                                             |
| `CALLER_SESSION_SWEEP_TIMEOUT_MS`  | `30000`     | how long one sweep may take before it is given up                                            |
| `CALLER_SESSION_SWEEP_BATCH`       | `1000`      | the most ended sessions one sweep deletes (database)                                         |
| `CALLER_SESSION_MAX_RECORDS`       | `100000`    | the most sessions the default memory store keeps                                             |
| `CALLER_SESSION_MEMORY_REASON`     | none        | why a memory store runs outside development and test                                         |
