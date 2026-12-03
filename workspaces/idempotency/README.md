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
import { locks } from '@leyyo/lock';
import { idempotency, Idempotent } from '@leyyo/caller-idempotency';

idempotency.use(store); // where the answers are kept (see "Stores")
locks.use(lockStore); // the running calls are held with leases of @leyyo/lock
idempotency.useTenant(() => tenantContext.id); // optional: keys never meet across tenants

@Post('/payments')
@Idempotent({ required: true }) // or @Idempotent({ ttlMs: 3_600_000 })
@Input(PaymentInput)
@Output(PaymentDto)
pay(input: PaymentInput): Promise<PaymentDto> { ... }
```

## What a call gets

| Call                                                 | Answer                                                                |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| no key                                               | runs as usual; 400 `IdempotencyKeyMissingError` with `required: true` |
| a key that is empty, too long or not printable ASCII | 400 `IdempotencyKeyInvalidError`                                      |
| a new key                                            | runs; a success or a 4xx is kept, a 5xx frees the key                 |
| the key again, same body and route parameters        | the kept answer: status, kept headers, body (or the same 4xx error)   |
| the key again, another body or route parameters      | 422 `IdempotencyKeyReusedError`                                       |
| the key again while the first call runs              | 409 `IdempotencyKeyRunningError`, `Retry-After`                       |
| the key of a call whose pod died                     | taken over once the lease of the dead call ended, and run             |

A replay carries `Idempotent-Replayed: true`, the key header as it came and
`Cache-Status: leyyo-idempotency; hit` (RFC 9211).

Only what the handler answers is kept. An input that fails its checks (422
`leyyo.core.ValidationError`, a 400 of the body) is refused before `@Idempotent` runs, so it is not
kept: the same invalid body answers the same error again without `Idempotent-Replayed`, and a
corrected body under the same key runs. A 5xx frees the key, so a retry after a failure that came
after a side effect runs it again; keep such work behind an outbox or make it idempotent itself.

- **Scope.** A key belongs to the tenant (when `useTenant` is set), the caller (`caller.userId`,
  else `caller.clientId`, of `@leyyo/caller`; never the IP) and the route (caller-t255, caller-t348). A caller without an
  identity shares the keys of the route with every other one. The store keeps only a SHA-256 of
  the scope and the key.
- **The request** is told apart by a SHA-256 of its body and route parameters, object keys sorted,
  so the order of the fields never counts (caller-t248). Uploaded files are not part of it. They are read from
  `HTTP_REQUEST` of `@leyyo/common-http`, and the answer is captured through its `HTTP_RESPONSE`,
  so the package depends on the HTTP contract, not on `@leyyo/server`.
- **The key** may be sent as the draft writes it, a quoted sf-string (`Idempotency-Key: "8e03"`),
  or bare; both are the same key. It is read from the header only, never from the query
  (caller-t347).
- **The kept answer**: the status the handler set (none: the route's default again), its media
  type, the headers of `CALLER_IDEMPOTENCY_KEPT_HEADERS` (not `Set-Cookie` by default; see
  `limits.md`) and the body; a 4xx keeps the error's name, params and status, and is answered in the language of the repeat.
  Streams are not kept: the key is freed.
- **Personal data.** Fields of the answer marked `@Pii` or `@Secret` are encrypted with
  `@leyyo/protect` before they reach the store, and decrypted on the replay. Set up
  `@leyyo/protect` for routes whose answers hold them; without a loaded key ring such an answer is
  sent but not kept (logged as `leyyo.caller.idempotency.no-protection`), so a repeat runs again.
- **Running calls** are held by a lease of `@leyyo/lock` (`CALLER_IDEMPOTENCY_LEASE_MS`), renewed
  while the handler runs. A handler that runs longer than a lease whose renewals failed loses the
  key to the next call; its own answer is then not written over the newer one.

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

// An interface, with no class: the format type of @leyyo/rule-types, read from its record (leyyo gen)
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

The store comes from the application: `idempotency.use(store)`, an `IdempotencyStore` (`now`,
`get`, `insert` if absent, `update` and `remove` by revision, each record with its time to live).
Answers are data that must survive, so the store is durable, never a cache only; there is no
Redis store. The durable store is `recordsIdempotencyStore()` of
`@leyyo/caller-idempotency-records`, on the system records of `@leyyo/entity-records` (any entity
store). In tests: `memoryIdempotencyStore()` of `@leyyo/caller-testing`, whose `idempotencyStoreSuite` (under
`@leyyo/caller-testing/suite`) also checks a store of your own.

The start checks the setup (`IdempotencyHost`, an `@OnVerify` hook that joins when the package is
imported): `@Idempotent` on a class with no store attached stops the start with
`leyyo.caller.idempotency.no-store`, and the memory store in production (`DEPLOY_ENV`, by
`deployment.environment`) is logged as a warning, since it is lost on a restart and not shared by
the pods.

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

`idempotency.settings.configure({ ... })` sets them in code, over the environment. A header or
cache name that is not a token of RFC 9110, or a number below 1, fails the config load.

## Errors

| Error                        | Status | When                                              |
| ---------------------------- | ------ | ------------------------------------------------- |
| `IdempotencyKeyMissingError` | 400    | a `required` route got no key                     |
| `IdempotencyKeyInvalidError` | 400    | the key is empty, too long or not printable ASCII |
| `IdempotencyKeyReusedError`  | 422    | the key was used with another request             |
| `IdempotencyKeyRunningError` | 409    | the first call with the key still runs            |

Developer errors: `leyyo.caller.idempotency.no-store`, `store-set`, `no-protection`,
`invalid-header`, `invalid-number`; and those of `@leyyo/lock` without a lock store.
