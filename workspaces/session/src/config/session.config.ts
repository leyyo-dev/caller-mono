import { Config, Field } from '@leyyo/core';

/**
 * Sessions of HTTP calls: `CALLER_SESSION=off` turns the middleware off (no session is read or
 * written). The cookie gets the defaults of `@leyyo/caller-cookie` (`Secure`, `HttpOnly`, ...).
 */
@Config('leyyo.caller.CallerSessionConfig', { prefix: 'CALLER_SESSION', switchable: true })
export class CallerSessionConfig {
  /** The name of the cookie that holds the session id. */
  @Field('text') cookieName = 'sid';
  /** How long a session lives without a call, in milliseconds; one day by default. */
  @Field('integer') ttlMs = 86_400_000;
  /** Every call moves the end of the session forward (`ttlMs` from the call). */
  @Field('boolean') isRolling = true;
}
