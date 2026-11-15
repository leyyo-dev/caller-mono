import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-gateway', () => import('@leyyo/caller-gateway'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
