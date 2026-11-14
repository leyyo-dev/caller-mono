import { guardSuite } from '../../../test/support.ts';

guardSuite(2, '@leyyo/caller', () => import('@leyyo/caller'), ['@leyyo/core', '@leyyo/server']);
