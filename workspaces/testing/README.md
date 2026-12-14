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

   ░██                        ░██   ░██
   ░██                        ░██
░████████░███████  ░███████░████████░██░████████  ░████████
   ░██  ░██    ░██░██         ░██   ░██░██    ░██░██    ░██
   ░██  ░█████████ ░███████   ░██   ░██░██    ░██░██    ░██
   ░██  ░██              ░██  ░██   ░██░██    ░██░██   ░███
    ░████░███████  ░███████    ░████░██░██    ░██ ░█████░██
                                                        ░██
                                                  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 testing
🟩 memory-store
🟩 experimental
🟩 node-only

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, the API may still change.

Runtime: Node.js only (test tooling).

# @leyyo/caller-testing

Test helpers of the caller middleware, a dev dependency of tests only: the shared store suites.
The memory stores live in their packages: `idempotency.attachMemory('main', { clock })` and
`memoryIdempotencyStore()` of `@leyyo/caller-idempotency`, `sessions.attachMemory()` and
`sessionStores.memory()` of `@leyyo/caller-session`.

- `idempotencyStoreSuite(name, open, { ttlMs })` under `@leyyo/caller-testing/suite`: the shared
  tests of an `IdempotencyStore`, on Vitest (a peer dependency of this package only, `mon.4.6`).
- `sessionStoreSuite(name, open, { ttlMs })` under `@leyyo/caller-testing/suite`: the shared tests
  of a `SessionStore` of `@leyyo/caller-session` (an optional peer, needed only for this suite);
  times come from the store's `now()` when it has one, else from the pod's clock.

```ts
import { idempotencyStoreSuite } from '@leyyo/caller-testing/suite';

idempotencyStoreSuite('my store', async () => ({ store: await freshStore() }));
```
