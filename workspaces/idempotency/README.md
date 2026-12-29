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

░██       ░██                                               ░██
          ░██                                               ░██
░██ ░████████ ░███████ ░█████████████ ░████████  ░███████░████████░███████ ░████████  ░███████ ░██    ░██
░██░██    ░██░██    ░██░██   ░██   ░██░██    ░██░██    ░██  ░██  ░██    ░██░██    ░██░██    ░██░██    ░██
░██░██    ░██░█████████░██   ░██   ░██░██    ░██░██    ░██  ░██  ░█████████░██    ░██░██       ░██    ░██
░██░██   ░███░██       ░██   ░██   ░██░███   ░██░██    ░██  ░██  ░██       ░██    ░██░██    ░██░██   ░███
░██ ░█████░██ ░███████ ░██   ░██   ░██░██░█████  ░███████    ░████░███████ ░██    ░██ ░███████  ░█████░██
                                      ░██                                                             ░██
                                      ░██                                                       ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 idempotency
🟩 idempotency-key
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental, the API may still change.

# @leyyo/caller-idempotency

Idempotent routes by the `Idempotency-Key` header (IETF draft): the first call with a key runs and
its answer is kept; a repeat with the same request gets that answer again, one with another
request is refused with 422, one while the first still runs with 409. Transport-agnostic: it works
on every provider of `@leyyo/server` and the function platforms, through the call layer of
`@leyyo/core`, and on queue workers and broker listeners, so a redelivered job or message runs
once (see "Queues and brokers"; caller-t324, caller-t326).

```ts
import { pipeline } from '@leyyo/core';
import { LockRecords } from '@leyyo/lock-records';
import { idempotency, Idempotent } from '@leyyo/caller-idempotency';
import { IdempotencyRecords } from '@leyyo/caller-idempotency-records';

IdempotencyRecords.create().configure({ store: 'main' }).attach(); // where the answers are kept (see "Stores")
LockRecords.create().configure({ store: 'main' }).attach(); // the running calls are held with leases of @leyyo/lock
idempotency.useTenant(() => tenantContext.id); // optional: keys never meet across tenants

@Post('/payments')
@Idempotent({ required: true }) // or @Idempotent({ ttlMs: 3_600_000 })
@Input(PaymentInput)
@Output(PaymentDto)
pay(input: PaymentInput): Promise<PaymentDto> { ... }
```

## What a call gets

| Call                                                 | Answer                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| no key                                               | runs as usual; 400 `IdempotencyKeyMissingError` with `required: true`            |
| a key that is empty, too long or not printable ASCII | 400 `IdempotencyKeyInvalidError`                                                 |
| a new key                                            | runs; a success or a 4xx is kept, a 5xx frees the key (`keepServerErrors`: kept) |
| the key again, same body and route parameters        | the kept answer: status, kept headers, body (or the same 4xx error)              |
| the key again, another body or route parameters      | 422 `IdempotencyKeyReusedError`                                                  |
| the key again while the first call runs              | 409 `IdempotencyKeyRunningError`, `Retry-After`                                  |
| the key of a call whose pod died                     | taken over once the lease of the dead call ended, and run                        |
| the same with `keepServerErrors`                     | 409 `IdempotencyOutcomeUnknownError`, not run                                    |
| the key of a finished call whose answer was not kept | 409 `IdempotencyOutcomeUnknownError`, not run                                    |

A replay carries `Idempotent-Replayed: true`, the key header as it came and
`Cache-Status: leyyo-idempotency; hit` (RFC 9211).

Only what the handler answers is kept. An input that fails its checks (422
`leyyo.core.ValidationError`, a 400 of the body) is refused before `@Idempotent` runs, so it is not
kept: the same invalid body answers the same error again without `Idempotent-Replayed`, and a
corrected body under the same key runs. A 5xx frees the key, so a retry after a failure that came
after a side effect runs it again; keep such work behind an outbox or make it idempotent itself.
Where that is not possible, `@Idempotent({ keepServerErrors: true })` keeps the 5xx too: a repeat
gets the same error with `Idempotent-Replayed: true` and the handler is not run again, so the
caller looks the outcome up instead of charging twice (caller-t406). A stream is never kept.
A call that ended without a kept answer (its pod died, or the store was away when it finished) is
not run again on such a route either: its work may be done, so a repeat gets 409
`IdempotencyOutcomeUnknownError` until the key expires (`ttlMs`), and waiting does not help
(caller-t444). The same when its answer cannot be stored (personal data without `@leyyo/protect`, a
value that is no JSON): the first call gets its answer, a repeat 409, not a second run (caller-t460).
And the same when the handler stopped with the abort reason of `ctx.signal` because its lease was
lost: that `LockLostError` is never kept as an answer, and without `keepServerErrors` it frees the key
(caller-t465; before 2026-12-24 every repeat got it until the key expired). When the store fails while
the key is taken, the handler did not run, so its record is taken back
(caller-t466), only its own: when the lease ended meanwhile the record may be another call's
(caller-t464). The lease is renewed from the moment the key is taken, and a call that lost it before
its handler ran is answered with 409 and does not run (caller-t471, caller-t472).

The answer of a finished call is written again for up to a second when the store fails, while the
key is still held, so a short outage does not make the repeat run the work again (caller-t442).

**Behaviour change (2026-12-24):** before, the answer was written once, and a repeat of a call that
ended without one always ran the handler again, with `keepServerErrors` too.

- **Scope.** A key belongs to the tenant (when `useTenant` is set), the caller (`caller.userId`,
  else `caller.clientId`, else `caller.sessionId`, of `@leyyo/caller`; never the IP) and the route
  (caller-t255, caller-t348, caller-t404). A caller with none of them shares the keys of the route
  with every other such caller. The store keeps only a SHA-256 of
  the scope and the key.
- **The request** is told apart by a SHA-256 of its body and route parameters, object keys sorted,
  so the order of the fields never counts (caller-t248). Uploaded files are part of it: each with
  its name, type, size and a SHA-256 of its bytes, so a repeat with another file is a 422, not the
  first answer (caller-t405); a keyed upload is therefore read once more, as a stream. They are read from
  `HTTP_REQUEST` of `@leyyo/common-http`, and the answer is captured through its `HTTP_RESPONSE`,
  so the package depends on the HTTP contract, not on `@leyyo/server`.
- **The key** may be sent as the draft writes it, a quoted sf-string (`Idempotency-Key: "8e03"`),
  or bare; both are the same key. It is read from the header only, never from the query
  (caller-t347).
- **The kept answer**: the status the handler set (none: the route's default again), its media
  type, the headers of `CALLER_IDEMPOTENCY_KEPT_HEADERS` (never `Set-Cookie` or `Authorization`:
  a list that names one fails the config load, and they are not kept even so; caller-t382,
  caller-t383) and the body; a 4xx keeps the error's name, params and status, and is answered in the language of the repeat.
  Streams are not kept: the key is freed.
- **Personal data.** Fields of the answer marked `@Pii` or `@Secret` are encrypted with
  `@leyyo/protect` before they reach the store, and decrypted on the replay. Set up
  `@leyyo/protect` for routes whose answers hold them; without a loaded key ring such an answer is
  sent but not kept (logged as `leyyo.caller.answer.no-protection`), and a repeat gets 409
  `IdempotencyOutcomeUnknownError` until the key expires.

  **Behaviour change (2026-12-25):** before, a finished call whose answer could not be stored freed
  its key on a route without `keepServerErrors`, so a repeat did the work a second time (a second
  order). Now the key stays taken, and the repeat is refused and not run (caller-t257). A stream
  still frees its key: when it is answered its work has not ended.

  **Behaviour change (2026-12-24):** the personal fields are found by the declared answer type of
  the route (`@Output`, else the return type recorded by `leyyo extract`) as well as by the class of each
  value, so a plain object, a row or parsed JSON is sealed like a DTO instance, at any depth. Before,
  only DTO instances were sealed and a plain object was kept in clear. Next to personal data a key
  the type does not declare is sealed too. A value without the form of a declared type that has
  personal data is sent, not kept (`leyyo.caller.answer.unmapped` logged).
  Records written before the change stay as they are until they expire (`CALLER_IDEMPOTENCY_TTL_MS`).

- **Running calls** are held by a lease of `@leyyo/lock` (`CALLER_IDEMPOTENCY_LEASE_MS`), renewed
  while the handler runs. A handler that runs longer than a lease whose renewals failed loses the
  key to the next call; its own answer is then not written over the newer one. The lost lease
  aborts `ctx.signal` with a `LockLostError` (caller-t461): pass it on (`fetch(url, { signal:
ctx.signal })`, a query) or check it before a step that must not run twice, since JavaScript cannot
  stop the handler itself.

  **Behaviour change (2026-12-24):** before, nothing told the handler; code that already follows
  `ctx.signal` now stops when the key is lost.

## Queues and brokers

`@Idempotent()` also works on an `@OnJob` method of `@leyyo/queue` and an `@OnEvent` method of
`@leyyo/broker` (the `event` context). The key is the `Idempotency-Key` header of the job or the
message (its headers are the caller's request, `CALL_REQUEST` of `@leyyo/core`); without one, a
field of the input of the format `leyyo.caller.IdempotencyKey`, for producers that write the key
into the data:

```ts
import { Field } from '@leyyo/core';
import '@leyyo/caller-idempotency'; // defines the format

class SendReceipt {
  @Field('leyyo.caller.IdempotencyKey')
  requestId!: string; // printable ASCII
  @Field('leyyo.core.PlainText')
  orderId!: string;
}

@Worker()
class ReceiptWorker {
  @OnJob('orders.send-receipt')
  @Idempotent()
  @Input(SendReceipt)
  send(data: SendReceipt): Promise<void> { ... }
}

await queue.add('orders.send-receipt', { data, headers: { 'idempotency-key': 'r-1' } });
```

The field carries the key in any of three forms, one mark that `@Idempotent` reads (the validator
of the format on the field's own value):

```ts
class SendReceipt {
  @Field('leyyo.caller.IdempotencyKey')
  requestId!: string; // the format type
}
class SendReceipt {
  @Field('string')
  @IdempotencyKey()
  requestId!: string; // the validator on a field of another type
}

// An interface, with no class: the format type of @leyyo/rule-types, read from its record (leyyo extract)
import type { IdempotencyKey } from '@leyyo/rule-types';
export interface SendReceipt {
  requestId: IdempotencyKey;
  orderId: PlainText;
}
```

The interface form needs a `@leyyo/rule-types` that has `IdempotencyKey`; the input of a handler
without `@Input` is read from its recorded signature, as the core does.

- A redelivered job or message with the key runs its handler once; the repeat gets the first
  result (a success, or the same 4xx error) and the handler is not called again.
- The request is told apart by a SHA-256 of the data of the job or the message; the key with other
  data fails with `IdempotencyKeyReusedError`, a repeat while the first still runs with
  `IdempotencyKeyRunningError`, which the queue or the broker tries again later. A 5xx frees the
  key, so the next delivery runs.
- The scope is the same: the tenant, the caller's user or client when the message carries them,
  the handler and the key.
- The header wins over the field. A field value that is not printable ASCII fails the input
  (`ValidationError`); one longer than `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH` is
  `IdempotencyKeyInvalidError`, as for the header. A field key is never echoed as a header (caller-t349).
- A queue passes the headers of its jobs into `CALL_REQUEST` from `@leyyo/queue` 2.0.59; with an
  older one only the field of the key format is read on a queue.

## Stores

The application attaches the store `main`, the one `@Idempotent` uses, with a setup
(`docs/stores.md` of leyyo/common-mono): `IdempotencyRecords.create().configure({ store: 'main' }).attach()`
of `@leyyo/caller-idempotency-records`, on the system records of `@leyyo/record` (any record
store). `idempotency.attach(name, store)` takes an `IdempotencyStore` of your own (`now`, `get`,
`insert` if absent, `update` and `remove` by revision, each record with its time to live);
`idempotency.get(name?)` answers an attached store, `idempotency.names` lists them. Answers are
data that must survive, so the store is durable, never a cache only; there is no Redis store. A
name attached twice is `leyyo.caller.idempotency.name-taken`.

**Memory.** `idempotency.attachMemory(name?, { clock?, maxRecords?, memory? })` keeps the keys in
the process (`memoryIdempotencyStore()` makes one without attaching it, e.g. for
`idempotencyStoreSuite` of `@leyyo/caller-testing/suite`, which also checks a store of your own).
Without an attached `main`, a memory one is made when it is first needed. It is lost on a restart
and not shared by the pods, so in `development` and `test` it runs with a developer warning
(`leyyo.caller.idempotency.memory`), elsewhere (`DEPLOY_ENV`, by `deployment.environment`) only
with a reason: `attachMemory('main', { memory: { reason } })` or
`CALLER_IDEMPOTENCY_MEMORY_REASON`; without one it is `leyyo.caller.idempotency.memory-refused`.

One reason is enough for an application that runs one pod: when no lock store is attached, the
reason of the keys covers the locks of the running calls too (caller-t502). They get a memory store
of their own, `caller-idempotency`, never the `main` of `@leyyo/lock`, so another lock of the
application (`locks.withLock(...)`) still needs a store or a reason of its own. An attached `main`
lock store is always used (caller-t504), and keys in a durable store never cover the locks: with
locks in memory two pods would run the same key at once.

The start checks the setup (`IdempotencyHost`, an `@OnVerify` hook that joins when the package is
imported): when `@Idempotent` is used it calls `idempotency.verify()`, which makes the memory
`main` where none is attached and checks every memory store, and resolves the lock store the calls
hold their keys with: a refused memory store stops the start instead of the first call with a key.
Without a reason that is one error, `leyyo.caller.idempotency.memory-refused`, whose fix names the
one reason and both shared stores (caller-t373, caller-t503); with durable keys and no lock store
it is `leyyo.lock.memory-refused` (attach one, or give `LOCK_MEMORY_REASON`, caller-t381). A process that never runs the start (no lifecycle, `idempotency.handle` called
directly) is checked at its first call with a key instead: a refused memory store fails that call
and keeps nothing (caller-t430). Either way a store is checked and logged once.

## Config

| Key                                      | Default                                                                 | What                                             |
| ---------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------ |
| `CALLER_IDEMPOTENCY`                     | on                                                                      | `off`: every call runs, nothing is kept          |
| `CALLER_IDEMPOTENCY_TTL_MS`              | `86400000`                                                              | how long the answer of a key is kept (24 h)      |
| `CALLER_IDEMPOTENCY_LEASE_MS`            | `30000`                                                                 | the lease of a running call, renewed every third |
| `CALLER_IDEMPOTENCY_RETRY_AFTER_SECONDS` | `1`                                                                     | `Retry-After` of the 409                         |
| `CALLER_IDEMPOTENCY_HEADER`              | `Idempotency-Key`                                                       | the header of the key                            |
| `CALLER_IDEMPOTENCY_MAX_KEY_LENGTH`      | `255`                                                                   | the longest key                                  |
| `CALLER_IDEMPOTENCY_KEPT_HEADERS`        | `Location;Content-Location;ETag;Last-Modified;Link;Content-Disposition` | the headers of the handler kept with the answer  |
| `CALLER_IDEMPOTENCY_CACHE_NAME`          | `leyyo-idempotency`                                                     | the cache name in `Cache-Status`                 |
| `CALLER_IDEMPOTENCY_MEMORY_REASON`       | none                                                                    | why a memory store runs outside dev and test     |

`idempotency.settings.configure({ ... })` sets them in code, over the environment. A header or
cache name that is not a token of RFC 9110, or a number below 1, fails the config load.

## Errors

| Error                        | Status | When                                              |
| ---------------------------- | ------ | ------------------------------------------------- |
| `IdempotencyKeyMissingError` | 400    | a `required` route got no key                     |
| `IdempotencyKeyInvalidError` | 400    | the key is empty, too long or not printable ASCII |
| `IdempotencyKeyReusedError`  | 422    | the key was used with another request             |
| `IdempotencyKeyRunningError` | 409    | the first call with the key still runs            |

Developer errors: `leyyo.caller.idempotency.memory-refused`, `name-taken`, `invalid-name`,
`unknown`, `invalid-header`, `invalid-number`; `leyyo.caller.answer.no-protection` of the answer
codec of `@leyyo/caller`; and those of `@leyyo/lock`.
