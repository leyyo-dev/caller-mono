import { Config, Field } from '@leyyo/core';

/**
 * The language of the caller: `CALLER_LANGUAGE=off` turns it off, `CALLER_LANGUAGE_HEADER` names
 * the header read. The languages accepted and the default are the language policy's and
 * `callLanguage.setDefault` of leyyo/core.
 */
@Config('leyyo.caller.CallerLanguageConfig', { prefix: 'CALLER_LANGUAGE', switchable: true })
export class CallerLanguageConfig {
  /** The header read. */
  @Field('leyyo.core.PlainText') header = 'Accept-Language';
}
