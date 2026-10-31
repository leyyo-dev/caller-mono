import { Config, Field } from '@leyyo/core';

/**
 * The language of the caller: `CALLER_LANGUAGE=off` turns it off, `CALLER_LANGUAGE_AVAILABLE`
 * lists the languages the application speaks (`en;tr`), `CALLER_LANGUAGE_REPLACE` maps a
 * requested tag to another one (`iw=he`).
 */
@Config('leyyo.caller.CallerLanguageConfig', { prefix: 'CALLER_LANGUAGE', switchable: true })
export class CallerLanguageConfig {
  /** The header read. */
  @Field('text') header = 'Accept-Language';
  /** The language when the caller asks for none the application speaks. */
  @Field('text') default = 'en';
  /** The languages the application speaks; empty: the caller's first choice is taken as it is. */
  @Field('List<text>') available: string[] = [];
  /** Requested tags replaced before matching, in lower case: `{ iw: 'he' }`. */
  @Field('Record<text, text>') replace: Record<string, string> = {};
}
