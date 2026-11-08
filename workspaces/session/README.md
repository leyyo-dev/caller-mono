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

# @leyyo/caller-session

Sessions of HTTP calls: the session id travels in a cookie (signed with the secrets of
`@leyyo/caller-cookie` when they are set), the values are kept in a store, and the middleware
writes a session after the handler only when it changed (or to move its end forward).

```ts
import { documents } from '@leyyo/document';
import { pipeline, registry } from '@leyyo/core';
import { CallerSession, sessions, sessionStores } from '@leyyo/caller-session';

pipeline.use(registry.get(CallerSession)); // every call; or @CallerSession() on a route
sessions.useStore(sessionStores.document(documents.get().collection('sessions')));

// In a handler (`ctx` is its HandlerContext):
const session = sessions.of(ctx);
session.set('cart', items);
session.get('cart');
session.regenerate(); // a new id after a sign-in
session.destroy(); // sign-out: the store forgets it, the cookie is deleted
```

- Stores: `sessionStores.memory()` (the default; tests and one instance) and
  `sessionStores.document(collection)`, a collection of `@leyyo/document` (or anything with its
  `get`, `upsert`, `remove`). Sessions are data that must survive, so they are kept in the
  database, never in a cache only.
- A call that keeps nothing in a new session gets no cookie; a failed call writes nothing.
- With `CALLER_COOKIE_SECRETS` the id is signed and an unsigned id is not taken; without them the
  random id (24 bytes) is trusted as it is.

| Key                          | Default    | What                                    |
| ---------------------------- | ---------- | --------------------------------------- |
| `CALLER_SESSION`             | on         | `off`: no session is read or written    |
| `CALLER_SESSION_COOKIE_NAME` | `sid`      | the cookie of the session id            |
| `CALLER_SESSION_TTL_MS`      | `86400000` | how long a session lives without a call |
| `CALLER_SESSION_IS_ROLLING`  | `true`     | every call moves the end forward        |
