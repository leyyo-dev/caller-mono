import { Config, Field } from '@leyyo/core';

/** The user agent of the caller: `CALLER_AGENT=off` turns it off. */
@Config('leyyo.caller.CallerAgentConfig', { prefix: 'CALLER_AGENT', switchable: true })
export class CallerAgentConfig {
  /** The header read. */
  @Field('leyyo.core.PlainText') header = 'User-Agent';
}
