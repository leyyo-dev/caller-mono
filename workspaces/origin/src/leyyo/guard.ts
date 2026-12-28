import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it defines its
// error, middleware and config section again. The URL finds its texts (src/assets/i18n).
packageGuard.register('@leyyo/caller-origin', import.meta.url);
