// The shared store suites of the caller packages are under `@leyyo/caller-testing/suite` (they
// need Vitest); the memory stores live in their packages (`memoryIdempotencyStore` of
// `@leyyo/caller-idempotency`, `sessionStores.memory()` of `@leyyo/caller-session`).
import './leyyo/guard.ts';
