import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-testing', () => import('@leyyo/caller-testing'), [
  '@leyyo/core',
  '@leyyo/caller-idempotency',
  '@leyyo/caller',
  '@leyyo/server',
]);
