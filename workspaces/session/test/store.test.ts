import { sessionStores } from '@leyyo/caller-session';
import { sessionStoreSuite } from '@leyyo/caller-testing/suite';

// The memory store on the shared suite; it measures with the clock of the pod, so time passes
// by a real wait.
sessionStoreSuite('memory', () => Promise.resolve({ store: sessionStores.memory() }), {
  ttlMs: 50,
});
