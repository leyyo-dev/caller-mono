# Changelog

## 2.0.23 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.22 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.21 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.20 (2026-12-25)

caller: sessions, idempotency and limits hold under parallel calls and an unreachable store

## 2.0.19 (2026-12-24)

Drop the fallbacks for sessions and cookies stored before 2026-12-14

## 2.0.18 (2026-12-14)

Sign s: cookies over name=value; read the old form behind a setting (caller-215)

## 2.0.17 (2026-12-14)

Refuse Set-Cookie and Authorization in kept idempotent headers; name the secure session cookie __Host-sid; load the session around the whole call so CSRF tokens bind without @CallerSessionId

## 2.0.16 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types
