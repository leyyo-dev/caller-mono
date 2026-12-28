import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/**
 * The host the call comes from: `CALLER_ORIGIN=off` turns it off. Hosts are separated by `;`;
 * `*.leyyo.dev` stands for every subdomain of `leyyo.dev` and for `leyyo.dev` itself.
 */
@Config(FQN, { prefix: 'CALLER_ORIGIN', switchable: true })
export class CallerOriginConfig {
  /** Hosts of our own: `known`. */
  @Field('List<leyyo.core.PlainText>')
  known: string[] = [];
  /** Hosts that must not call us: `forbidden`; wins over the other lists. */
  @Field('List<leyyo.core.PlainText>')
  forbidden: string[] = [];
  /** Hosts of developer machines: `dev`. */
  @Field('List<leyyo.core.PlainText>')
  dev: string[] = ['localhost', '127.0.0.1', '[::1]'];
  /**
   * `@CallerOriginCheck()` refuses a call from a `forbidden` host, and an HTTP call that changes
   * something without a host (no `Origin` and no `Referer`, or `Origin: null`); off: it lets
   * every call pass.
   */
  @Field('boolean')
  shouldRefuse = false;
  /**
   * With `shouldRefuse`, refuses a call from any host that is not `known` (`UnknownOriginError`),
   * not only the `forbidden` ones: an allow-list. `dev` hosts pass only in `development` and
   * `test` (`DEPLOY_ENV`). A call without a host is left to `safeMethods` as before.
   */
  @Field('boolean')
  shouldAllowOnlyKnown = false;
  /** HTTP methods that change nothing: the check lets them pass without a host. */
  @Field('List<leyyo.core.PlainText>')
  safeMethods: string[] = ['GET', 'HEAD', 'OPTIONS'];
}
