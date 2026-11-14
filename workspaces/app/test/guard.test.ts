import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-app', () => import('@leyyo/caller-app'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
