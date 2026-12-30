import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** The user agent of the caller: `CALLER_AGENT=off` turns it off. */
@Config(FQN, { prefix: 'CALLER_AGENT', switchable: true })
export class CallerAgentConfig {
  /** The header read. */
  @Field('leyyo.core.PlainText')
  header = 'User-Agent';
  /** The header of the device id the caller's app sends (`caller.deviceId`); empty: none is read. */
  @Field('leyyo.core.PlainText')
  deviceHeader = 'Device-Id';
  /**
   * Reads the User-Agent Client Hints too (`Sec-CH-UA`, `Sec-CH-UA-Platform`,
   * `Sec-CH-UA-Mobile`): they win over what a reduced `User-Agent` says.
   * @see W3C User-Agent Client Hints
   */
  @Field('boolean')
  hasClientHints = true;
}
