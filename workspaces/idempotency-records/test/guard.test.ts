import { guardSuite } from '../../../test/support.ts';

guardSuite(
  2,
  '@leyyo/caller-idempotency-records',
  () => import('@leyyo/caller-idempotency-records'),
  ['@leyyo/core', '@leyyo/caller-idempotency', '@leyyo/entity', '@leyyo/entity-records'],
);
