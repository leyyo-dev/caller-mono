import type { HandlerContext } from '@leyyo/core';

/** A change of the session of a call: a new id (`regenerate()`), or none (`destroy()`). */
export interface SessionChange {
  /** The session id the call has from now on; `undefined` after the session ended. */
  readonly sessionId: string | undefined;
}

/** A listener of session changes, called inside the call whose session changed. */
export type SessionChangeListener = (ctx: HandlerContext, change: SessionChange) => void;

/**
 * The changes of the session of a call, between packages that must not import each other:
 * `@leyyo/caller-session` tells them (`regenerate()`, `destroy()`), `@leyyo/caller-csrf` listens
 * and renews its token, so a sign-in needs no `csrfGuard.renew(ctx)` of its own.
 */
export interface SessionChanges {
  /**
   * Calls `listener` on every session change, after `caller.sessionId` was moved; answers a
   * function that removes it. A listener that throws fails the call that changed the session
   * (a developer error, e.g. a signed cookie without secrets, is never hidden).
   */
  onChange(listener: SessionChangeListener): () => void;
  /**
   * Tells the listeners that the session of the call of `ctx` changed. Only
   * `@leyyo/caller-session` calls it.
   */
  notify(ctx: HandlerContext, change: SessionChange): void;
}

class SessionChangesImpl implements SessionChanges {
  private readonly _listeners = new Set<SessionChangeListener>();

  onChange(listener: SessionChangeListener): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  notify(ctx: HandlerContext, change: SessionChange): void {
    for (const listener of [...this._listeners]) {
      listener(ctx, change);
    }
  }
}

/** The session changes of calls: `sessionChanges.onChange((ctx, change) => ...)`. */
export const sessionChanges: SessionChanges = new SessionChangesImpl();
