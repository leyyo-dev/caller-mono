import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-csrf', () => import('@leyyo/caller-csrf'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
