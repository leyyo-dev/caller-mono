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

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, the API may still change.

# @leyyo/caller-testing

Test helpers of the caller middleware, a dev dependency of tests only.

```ts
import { idempotency } from '@leyyo/caller-idempotency';
import { memoryIdempotencyStore } from '@leyyo/caller-testing';

const store = memoryIdempotencyStore({ clock }); // clock: { now(): number }, Date.now by default
idempotency.use(store);
store.keys(); // the live records
store.peek(key); // a record as it is stored
```

- `memoryIdempotencyStore`: the store of `@leyyo/caller-idempotency` in the memory of the process,
  at most `maxRecords` (10,000) records, values copied in and out as a database would. Never for a
  service: the pods would each keep their own keys.
- `idempotencyStoreSuite(name, open, { ttlMs })` under `@leyyo/caller-testing/suite`: the shared
  tests of an `IdempotencyStore`, on Vitest (a peer dependency of this package only, `mon.4.6`).
- `sessionStoreSuite(name, open, { ttlMs })` under `@leyyo/caller-testing/suite`: the shared tests
  of a `SessionStore` of `@leyyo/caller-session` (an optional peer, needed only for this suite);
  times come from the store's `now()` when it has one, else from the pod's clock.

```ts
import { idempotencyStoreSuite } from '@leyyo/caller-testing/suite';

idempotencyStoreSuite('my store', async () => ({ store: await freshStore() }));
```
