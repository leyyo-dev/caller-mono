import { Config, Field } from '@leyyo/core';

/**
 * The host the call comes from: `CALLER_ORIGIN=off` turns it off. Hosts are separated by `;`;
 * `*.leyyo.net` stands for every subdomain of `leyyo.net` and for `leyyo.net` itself.
 */
@Config('leyyo.caller.CallerOriginConfig', { prefix: 'CALLER_ORIGIN', switchable: true })
export class CallerOriginConfig {
  /** Hosts of our own: `known`. */
  @Field('List<text>') known: string[] = [];
  /** Hosts that must not call us: `forbidden`; wins over the other lists. */
  @Field('List<text>') forbidden: string[] = [];
  /** Hosts of developer machines: `dev`. */
  @Field('List<text>') dev: string[] = ['localhost', '127.0.0.1', '[::1]'];
  /** `@CallerOriginCheck()` refuses a call from a `forbidden` host; off: it lets every call pass. */
  @Field('boolean') shouldRefuse = false;
}
