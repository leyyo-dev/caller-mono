<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
                    ░██░██                     ░██░██               ░██   ░██
                    ░██░██                     ░██                        ░██
 ░███████  ░██████  ░██░██ ░███████ ░██░████   ░██░██░█████████████ ░██░████████
░██    ░██      ░██ ░██░██░██    ░██░███░██████░██░██░██   ░██   ░██░██   ░██
░██        ░███████ ░██░██░█████████░██        ░██░██░██   ░██   ░██░██   ░██
░██    ░██░██   ░██ ░██░██░██       ░██        ░██░██░██   ░██   ░██░██   ░██
 ░███████  ░█████░██░██░██ ░███████ ░██        ░██░██░██   ░██   ░██░██    ░████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

# @leyyo/caller-limit

Rate limiting of HTTP, GraphQL, WebSocket and gRPC calls: each caller (by IP, user, client,
session or a function of the call) may make so many calls in a window; the one over is refused
with 429 and `Retry-After` (outside HTTP the error carries `retryAfterSeconds`), and calls over
`delayAfter` are slowed down. Each WebSocket message is a call. It wraps `rate-limiter-flexible`; the counters are in memory, or
in Redis so every instance of the service counts together.

```ts
import { pipeline, registry } from '@leyyo/core';
import { CallerIp } from '@leyyo/caller-ip';
import { RateLimit, rateLimiter } from '@leyyo/caller-limit';

pipeline.use(registry.get(CallerIp)); // the IP the limits count by
pipeline.use(registry.get(RateLimit)); // every call, with CALLER_LIMIT_*

@Post('/login')
@RateLimit({ points: 5, windowMs: 60_000, by: 'ip' }) // a route's own counter
login(input: LoginDto): Promise<TokenDto> { ... }

rateLimiter.useRedis({ client: redis }); // ioredis; `isNodeRedis: true` for node-redis
```

- Every answer carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds);
  the refused one `Retry-After` too, and `TooManyRequestsError` has `{ retryAfterSeconds }`.
- `@RateLimit(...)` on a route counts in the route's own bucket (its class and method), with or
  without options; `bucket` lets routes share one. The limiter of every call
  (`pipeline.use(...)`) counts in `app`. A bucket keeps one counter per window (`windowMs`).
- Callers that cannot be told apart (no IP, no user: a login route with `by: 'user'`) are counted
  together as one caller, `anonymous`; they are never let through uncounted.
- An unknown `CALLER_LIMIT_BY` fails the config load (and `rateLimiter.settings.configure(...)`).
- When Redis fails, the counters of the instance take over until it is back.

| Key                         | Default | What                                                   |
| --------------------------- | ------- | ------------------------------------------------------ |
| `CALLER_LIMIT`              | on      | `off`: every call passes                               |
| `CALLER_LIMIT_POINTS`       | `100`   | calls a caller may make in a window                    |
| `CALLER_LIMIT_WINDOW_MS`    | `60000` | the window                                             |
| `CALLER_LIMIT_BY`           | `ip`    | `ip`, `user`, `client` or `session` (`RateLimitField`) |
| `CALLER_LIMIT_DELAY_AFTER`  | none    | calls after this many in a window are slowed down      |
| `CALLER_LIMIT_DELAY_MS`     | `100`   | each slowed call waits this much more                  |
| `CALLER_LIMIT_MAX_DELAY_MS` | `5000`  | the longest wait                                       |
| `CALLER_LIMIT_HAS_HEADERS`  | `true`  | the `RateLimit-*` headers                              |
