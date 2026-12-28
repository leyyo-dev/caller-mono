import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// middleware and config section again.
packageGuard.register('@leyyo/caller-idempotency', import.meta.url);
