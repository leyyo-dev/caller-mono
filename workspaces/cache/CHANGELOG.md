# Changelog

## 0.1.6 (2026-12-30)

caller: caller.tenantId, the tenant of the verified identity, read by the response cache and the idempotency keys; callerWriter.identify (caller-507)

## 0.1.5 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 0.1.4 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 0.1.3 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 0.1.2 (2026-12-25)

caller: sessions, idempotency and limits hold under parallel calls and an unreachable store

## 0.1.1 (2026-12-17)

Commit the shared answer codec; raise the @leyyo/caller floor

## 0.1.0 (2026-12-17)

A response cache of GET routes with ETag, 304 and Cache-Control (cache-7)
