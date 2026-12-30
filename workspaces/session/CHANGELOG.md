# Changelog

## 2.0.35 (2026-12-30)

caller: sign-ins, sign-outs and userSignOut.everywhere told to auditSignal (security-395)

## 2.0.34 (2026-12-28)

missing texts; leyyo build and leyyo extract in place of the build chain and leyyo gen (cli-1087)

## 2.0.33 (2026-12-28)

Idempotent runs in the handlers of queue and delayed jobs again; the country and currency rules stand in caller-geo, UnitId names the unit of a caller (common-2286); leyyo extract in the hints (cli-1087)

## 2.0.32 (2026-12-28)

the leyyo files stand in src/leyyo/ and names are FQN.of (fil.2); the system files are the ones every repository shares (tol.3.1); every lint rule of leyyo is on

## 2.0.31 (2026-12-26)

Sign a user out everywhere with one call: every session, then the open connections

## 2.0.30 (2026-12-25)

caller: sessions, idempotency and limits hold under parallel calls and an unreachable store

## 2.0.29 (2026-12-23)

the memory reason: a blank option no longer hides the variable, and the first use checks a store that no start checked (prd.12)

## 2.0.28 (2026-12-14)

Add sessions.signIn and warn about a sign-in that keeps the brought session id (caller-213)

## 2.0.27 (2026-12-14)

Refuse a foreign Origin without Fetch Metadata, hash session keys, evict anonymous sessions first (caller-200, caller-216, caller-217)

## 2.0.26 (2026-12-14)

Refuse Set-Cookie and Authorization in kept idempotent headers; name the secure session cookie __Host-sid; load the session around the whole call so CSRF tokens bind without @CallerSessionId

## 2.0.25 (2026-12-11)

use backgroundWork's { isPending } instead of deferring the run by hand (common-1567)

## 2.0.24 (2026-12-11)

memory refusal: the fix leads with the one-line reason for a single-pod application, the shared store second (common-1872)

## 2.0.23 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types

## 2.0.22 (2026-12-07)

Move to @leyyo/record: record stores, drivers and RecordStoreHost replace the entity store names
