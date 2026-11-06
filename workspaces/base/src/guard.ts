import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// context fields and config sections again.
packageGuard.register('@leyyo/caller', import.meta.url);
