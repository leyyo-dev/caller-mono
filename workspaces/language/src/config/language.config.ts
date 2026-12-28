import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The language and the time zone of the caller: `CALLER_LANGUAGE=off` turns it off,
 * `CALLER_LANGUAGE_HEADER` names the header of the language, `CALLER_LANGUAGE_TIME_ZONE_HEADER`
 * the header of the time zone. The languages accepted and the default are the language policy's and
 * `callLanguage.setDefault` of leyyo/core.
 */
@Config(FQN, { prefix: 'CALLER_LANGUAGE', switchable: true })
export class CallerLanguageConfig {
  /** The header read. */
  @Field('leyyo.core.PlainText')
  header = 'Accept-Language';
  /**
   * Reads the caller's time zone from `timeZoneHeader` into `caller.timeZone`: an IANA name
   * (`Europe/Istanbul`), checked against the time zones the runtime knows; anything else is
   * ignored. `false` reads no time zone.
   * @see IANA Time Zone Database
   */
  @Field('boolean')
  hasTimeZone = true;
  /** The header of the caller's time zone. */
  @Field('leyyo.core.PlainText')
  timeZoneHeader = 'Timezone';
}
