import { guardSuite } from '../../../test/support.ts';

guardSuite(3, '@leyyo/caller-cache', () => import('@leyyo/caller-cache'), [
  '@leyyo/core',
  '@leyyo/caller',
]);
