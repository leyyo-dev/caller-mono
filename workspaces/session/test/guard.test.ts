import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-session', () => import('@leyyo/caller-session'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
