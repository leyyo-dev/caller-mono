# Todo

## Later

- [1][low] Join `ws` calls in the middleware: they join only `http` calls today; `ws` comes with
  the WebSocket server.
- [2][low] Read `Forwarded` (RFC 7239) in `@leyyo/caller-ip`, which reads `X-Forwarded-For` only.
- [3][nth] Add a check middleware that refuses a call (a `forbidden` origin, an outdated app) when
  several services need the same one; until then it is up to the services.
- [4][low] Support `@Authenticate` in `ws` and `event` calls, with their transports; it works only
  in HTTP calls today.
