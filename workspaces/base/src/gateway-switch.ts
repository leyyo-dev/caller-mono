import type { HandlerContext } from '@leyyo/core';

/**
 * Whether the caller fields of a call come from the gateway's `Caller` header
 * (`@leyyo/caller-gateway`) instead of the caller's own headers. While it is on, the enrichers
 * that read those headers (`@leyyo/caller-language`, `-agent`, `-app`, `-origin`) do nothing, so
 * both ways never fill `caller` in the same call; `@leyyo/caller-ip` still writes the address.
 */
export interface CallerGatewaySwitch {
  /** Whether the gateway fills `caller` in the call of `ctx`; `false` without the gateway package. */
  isOn(ctx: HandlerContext): boolean;
  /**
   * Sets the check `isOn` asks. Only `@leyyo/caller-gateway` calls it, when it loads; a later
   * call replaces the check.
   */
  useCheck(check: (ctx: HandlerContext) => boolean): void;
  /** Forgets the check. Only for tests. */
  $testReset(): void;
}

class CallerGatewaySwitchImpl implements CallerGatewaySwitch {
  private _check: ((ctx: HandlerContext) => boolean) | undefined;

  isOn(ctx: HandlerContext): boolean {
    return this._check?.(ctx) ?? false;
  }

  useCheck(check: (ctx: HandlerContext) => boolean): void {
    this._check = check;
  }

  $testReset(): void {
    this._check = undefined;
  }
}

/** The switch between the caller's headers and the gateway's `Caller` header. */
export const callerGatewaySwitch: CallerGatewaySwitch = new CallerGatewaySwitchImpl();
