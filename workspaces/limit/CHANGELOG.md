# Changelog

## 2.0.32 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.31 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.30 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.29 (2026-12-26)

limit: a limit by IP without @CallerIp is a developer error, not no limit (caller-t483)

## 2.0.26 (2026-12-16)

Rate limit: the inner flag named useRedisPackage, as rate-limiter-flexible calls it

## 2.0.25 (2026-12-16)

Rate limit: library: 'ioredis' | 'node-redis' | 'upstash' instead of isNodeRedis and isUpstash

## 2.0.24 (2026-12-16)

Rate limit counters in Upstash Redis over REST: useRedis({ client, isUpstash }) (cache-6)

## 2.0.23 (2026-12-11)

caller: FiscalWide and FiscalPeriod, the TimeZone lookup (leyyo.caller.TimeZone); the since record of limit
