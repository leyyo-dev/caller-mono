# Changelog

## 2.0.27 (2026-12-30)

caller: the device id a front end keeps and sends (Device-Id), also in the Caller header of the gateway

## 2.0.26 (2026-12-30)

caller: caller.tenantId, the tenant of the verified identity, read by the response cache and the idempotency keys; callerWriter.identify (caller-507)

## 2.0.25 (2026-12-30)

caller: sign-ins, sign-outs and userSignOut.everywhere told to auditSignal (security-395)

## 2.0.24 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.23 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.22 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.21 (2026-12-26)

Sign a user out everywhere with one call: every session, then the open connections

## 2.0.20 (2026-12-25)

caller: sessions, idempotency and limits hold under parallel calls and an unreachable store

## 2.0.19 (2026-12-17)

Commit the shared answer codec; raise the @leyyo/caller floor

## 2.0.18 (2026-12-17)

Shared answer codec, @leyyo/caller-cache, forwardedTls

## 2.0.17 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types
