import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The calling app: `CALLER_APP=off` turns it off. The app sends `App: <name>/<version>`
 * (`App: sales-mobile/2.4.1`).
 */
@Config(FQN, { prefix: 'CALLER_APP', switchable: true })
export class CallerAppConfig {
  /** The header read. */
  @Field('leyyo.core.PlainText')
  header = 'App';
  /** Names of our own apps: `caller.isKnownApp` (`sales-mobile;sales-tablet`). */
  @Field('List<leyyo.core.PlainText>')
  known: string[] = [];
  /** The lowest version each app may have, semver: `sales-mobile=2.0.0`. */
  @Field('Record<leyyo.core.PlainText, leyyo.core.PlainText>')
  minimum: Record<string, string> = {};
  /** The answer header that tells an outdated app the version it needs; empty: none. */
  @Field('string')
  answerHeader = 'App-Expected-Version';
  /** `@CallerAppCheck()` refuses a call of an outdated app; off: it lets every call pass. */
  @Field('boolean')
  shouldRefuse = false;
}
