import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller-idempotency', () => import('@leyyo/caller-idempotency'), [
  '@leyyo/core',
  '@leyyo/common-http',
  '@leyyo/caller',
  '@leyyo/lock',
]);
