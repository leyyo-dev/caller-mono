// The fakes of the caller packages, without Vitest, so a script or an application's test kit can
// take them; the shared store suite, which needs Vitest, is under `@leyyo/caller-testing/suite`.
import './guard.ts';

export {
  memoryIdempotencyStore,
  type IdempotencyClock,
  type MemoryIdempotencyStore,
  type MemoryIdempotencyStoreOptions,
} from './memory-idempotency-store.ts';
