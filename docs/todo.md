# Todo

## Later

- The caller's language does not reach the error texts yet: leyyo/server-mono answers errors
  without `localizeError`. It needs a "language of the call" in leyyo/core that
  `@leyyo/caller-language` writes and the server's error answer reads.
- The middleware join only `http` calls; `ws` comes with the WebSocket server.
- `@leyyo/caller-ip` reads `X-Forwarded-For` only, not `Forwarded` (RFC 7239).
- Refusing a call (a `forbidden` origin, an outdated app) is up to the services; a check
  middleware may come when several services need the same one.
- `@leyyo/caller-auth` sets only `@Authenticate`. The callbacks of `@ApiKey` (API keys) and
  `@LoadPermissions` (IAM) belong to the packages of those services.
- Getting a token of our own for outgoing calls (the `CLIENT_ID` / `CLIENT_SECRET` of the old
  `hdr-auth`) is the `tokenProvider` of `HttpClient` in leyyo/http-mono, not a middleware here.
- `@Authenticate` works only in HTTP calls; `ws` and `event` come with their transports.
