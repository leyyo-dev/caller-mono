# Changelog

## 2.0.20 (2026-12-11)

idempotency: the start resolves the lock store too, so a refused memory lock stops the start; stores by name (idempotency.attach / attachMemory, CALLER_IDEMPOTENCY_MEMORY_REASON) replace idempotency.use and the no-store error; csrf test without a chance match

## 2.0.19 (2026-12-11)

caller: trimmed and bounded baggage, callerWriter, -wide value types
