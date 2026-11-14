import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-language', () => import('@leyyo/caller-language'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
