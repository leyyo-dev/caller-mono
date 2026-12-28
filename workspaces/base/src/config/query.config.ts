import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * Header values sent in the query, for clients that cannot send headers (WebSocket upgrades,
 * links): `?--accept-language=tr` stands for `Accept-Language: tr`. `CALLER_QUERY=off` turns it
 * off; a header always wins over the query. `Origin` and `Referer` never come from the query.
 */
@Config(FQN, { prefix: 'CALLER_QUERY', switchable: true })
export class CallerQueryConfig {
  /** What a query key starts with to stand for a header. */
  @Field('leyyo.core.PlainText')
  prefix = '--';
}
