# Changelog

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
