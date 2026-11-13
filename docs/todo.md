# Todo

## Later

- [2][low] Read `Forwarded` (RFC 7239) in `@leyyo/caller-ip`, which reads `X-Forwarded-For` only.
- [3][nth] Add a check middleware that refuses a call (a `forbidden` origin, an outdated app) when
  several services need the same one; until then it is up to the services.
