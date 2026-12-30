# Changelog

## 2.0.22 (2026-12-30)

caller: the device id a front end keeps and sends (Device-Id), also in the Caller header of the gateway

## 2.0.21 (2026-12-30)

caller: caller.tenantId, the tenant of the verified identity, read by the response cache and the idempotency keys; callerWriter.identify (caller-507)

## 2.0.20 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.19 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.18 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.17 (2026-12-27)

caller-ip: CALLER_IP_GEO off by default, so an app that needs only the address does not hold 104 MiB of geo data (nvl-1061, caller-t491)

## 2.0.16 (2026-12-11)

caller-mono: raise the floors the publish asked for

## 2.0.15 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types
