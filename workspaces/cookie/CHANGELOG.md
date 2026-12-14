# Changelog

## 2.0.17 (2026-12-14)

Refuse Set-Cookie and Authorization in kept idempotent headers; name the secure session cookie __Host-sid; load the session around the whole call so CSRF tokens bind without @CallerSessionId

## 2.0.16 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types
