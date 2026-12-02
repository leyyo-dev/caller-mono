import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-session-records', () => import('@leyyo/caller-session-records'), [
  '@leyyo/core',
  '@leyyo/server',
  '@leyyo/caller',
  '@leyyo/caller-session',
  '@leyyo/entity',
  '@leyyo/entity-records',
]);
