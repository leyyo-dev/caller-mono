import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// errors and config section again.
packageGuard.register('@leyyo/caller-auth', import.meta.url);
