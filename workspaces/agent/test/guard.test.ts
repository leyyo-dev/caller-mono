import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-agent', () => import('@leyyo/caller-agent'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
]);
