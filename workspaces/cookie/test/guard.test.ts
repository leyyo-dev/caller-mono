import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-cookie', () => import('@leyyo/caller-cookie'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
