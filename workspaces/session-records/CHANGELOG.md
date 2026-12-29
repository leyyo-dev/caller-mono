# Changelog

## 2.0.17 (2026-12-29)

docs: the idempotency store, its scope and fingerprint, and the six test servers as the code has them

## 2.0.16 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.15 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.14 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.13 (2026-12-26)

Sign a user out everywhere with one call: every session, then the open connections

## 2.0.12 (2026-12-25)

caller: sessions, idempotency and limits hold under parallel calls and an unreachable store

## 2.0.11 (2026-12-24)

Drop the fallbacks for sessions and cookies stored before 2026-12-14

## 2.0.10 (2026-12-23)

tests: suites against real servers record their run with vitestKit.useRealRun (site-33)

## 2.0.9 (2026-12-16)

Session records through an optional cache-aside (caller-7)

## 2.0.8 (2026-12-14)

Refuse a foreign Origin without Fetch Metadata, hash session keys, evict anonymous sessions first (caller-200, caller-216, caller-217)

## 2.0.7 (2026-12-14)

Refuse Set-Cookie and Authorization in kept idempotent headers; name the secure session cookie __Host-sid; load the session around the whole call so CSRF tokens bind without @CallerSessionId

## 2.0.6 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types

## 2.0.5 (2026-12-07)

Docs: RECORD_TABLE_PREFIX, the new name of the record table prefix

## 2.0.4 (2026-12-07)

Move to @leyyo/record: record stores, drivers and RecordStoreHost replace the entity store names
