import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// validators again.
packageGuard.register('@leyyo/caller-geo', import.meta.url);
