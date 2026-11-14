import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-ip', () => import('@leyyo/caller-ip'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
