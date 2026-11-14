import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-limit', () => import('@leyyo/caller-limit'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
