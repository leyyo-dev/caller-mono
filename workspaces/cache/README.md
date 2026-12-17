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
                             ░██
 ░███████  ░██████  ░███████ ░████████  ░███████
░██    ░██      ░██░██    ░██░██    ░██░██    ░██
░██        ░███████░██       ░██    ░██░█████████
░██    ░██░██   ░██░██    ░██░██    ░██░██
 ░███████  ░█████░██░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 caller
🟩 middleware
🟩 cache
🟩 response-cache
🟩 etag
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

A response cache of GET routes (cache-7), what `CacheInterceptor`, `@CacheKey` and `@CacheTTL` do
in NestJS: the answer of a route is kept and a later call of the same scope gets it without the
handler. Every answer carries an `ETag`, so a client that sends it back in `If-None-Match` gets a
304 without a body, and `Cache-Control` says how long it may use the answer.

```ts
import { CacheResponse, responseCache } from '@leyyo/caller-cache';
import { cache } from '@leyyo/cache';

// Every pod shares the answers through a connection of @leyyo/cache; without it each pod keeps
// its own in memory.
responseCache.use(cache.get('main'));
responseCache.useTenant(() => tenantContext.id);

@Controller({ path: '/products' })
export class ProductController {
  @Get('/:id')
  @CacheResponse()
  one(input: ProductIdDto): Promise<ProductDto> { ... }

  @Get('/featured')
  @CacheResponse({ isShared: true, ttlMs: 300_000, maxAgeSeconds: 60 })
  featured(): Promise<ProductDto[]> { ... }
}
```

## The scope of an answer

An answer is kept under SHA-256 of:

- the tenant (`responseCache.useTenant`), so two tenants never share one;
- the caller: its user, else its client, else its session, unless the route is `isShared` (then
  one entry serves every caller and the answer says `public`);
- the route (its class and method), its parameters and its query (keys sorted, so their order
  never counts);
- the values of `Accept`, `Accept-Language` and the headers of the `vary` option; the answer names
  them in `Vary`.

## What is kept

Only a 200 of a GET that set no cookie: an error, a stream, a status the handler set itself and
an answer with `Set-Cookie` run every time. The answer is kept with the answer codec of
`@leyyo/caller`: the result, its media type and the headers of `CALLER_CACHE_KEPT_HEADERS`
(`Set-Cookie` and `Authorization` are refused). Fields marked `@Pii` or `@Secret` are sealed with
`@leyyo/protect` (purpose `leyyo.caller.cache`), so the store never holds personal data in clear;
without a loaded key ring such an answer is sent but not kept
(`leyyo.caller.answer.no-protection` logged).

Concurrent calls of one scope run the handler once per pod: the others wait for its answer.

## The headers of an answer

| Header          | Value                                                                                  |
| --------------- | -------------------------------------------------------------------------------------- |
| `ETag`          | a weak tag of the kept answer: `W/"..."`                                               |
| `Cache-Control` | `private, no-cache` by default; `public` when shared; `max-age=N` with `maxAgeSeconds` |
| `Vary`          | `Accept, Accept-Language` and the headers of `vary`                                    |
| `Cache-Status`  | `leyyo; hit` from the store, `leyyo; fwd=miss; stored` when it was kept (RFC 9211)     |
| `Age`           | the seconds since the answer was kept, on a hit                                        |

`max-age` is 0 by default: the client asks every time, with the ETag, and gets a 304 while the
answer did not change. A request with `Cache-Control: no-cache` runs the handler and keeps its
answer again; one with `no-store` runs it and keeps nothing.

## The store

`responseCache.use(store)` takes any `ResponseCacheStore` (`get(key)`, `set(key, value,
ttlSeconds)`); a connection of `@leyyo/cache` fits as it is, so every pod shares the answers.
Without one, each pod keeps them in memory (`memoryResponseStore`, at most `maxEntries`, the
oldest written goes first). A store that fails is logged and the call runs: the cache never
refuses a call. There is no eviction by route; `ttlMs` bounds how old an answer can be, so a
route is cached only when an answer that old is acceptable.

## Settings

| Setting                        | Default | Meaning                                                   |
| ------------------------------ | ------- | --------------------------------------------------------- |
| `CALLER_CACHE`                 | on      | `off` turns the middleware off: every call runs           |
| `CALLER_CACHE_TTL_MS`          | `60000` | how long an answer is kept; `ttlMs` of a route wins       |
| `CALLER_CACHE_MAX_AGE_SECONDS` | `0`     | `max-age` for the client; `maxAgeSeconds` of a route wins |
| `CALLER_CACHE_MAX_ENTRIES`     | `1000`  | the answers the memory store keeps                        |
| `CALLER_CACHE_CACHE_NAME`      | `leyyo` | the cache's name in `Cache-Status`                        |
| `CALLER_CACHE_KEPT_HEADERS`    | none    | headers kept with the answer                              |

Developer errors: `leyyo.caller.cache.invalid-header`, `kept-header-refused`, `invalid-number`.
