import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// error and middleware again.
packageGuard.register('@leyyo/caller-csrf', import.meta.url);
