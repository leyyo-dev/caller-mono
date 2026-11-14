import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-origin', () => import('@leyyo/caller-origin'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
