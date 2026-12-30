import { auditSignal, DeveloperError, logger, MultipleError } from '@leyyo/core';
import { FQN } from './leyyo/namespace.ts';

/** Ends what a package keeps open for a user; answers how many it ended, when it knows. */
export type UserSignOutHandler = (userId: string) => Promise<number | undefined>;

/** Options of `userSignOut.onSignOut`. */
export interface UserSignOutOptions {
  /**
   * Runs after the handlers without it: for open connections, which are closed only once their
   * session is gone, so a client that connects again at once is refused.
   */
  readonly isLast?: boolean;
}

/** What a sign-out ended, by the name of its handler; a handler that does not count is left out. */
export type UserSignOutResult = Readonly<Record<string, number>>;

/**
 * Signs a user out everywhere with one call: every session of `@leyyo/caller-session`, then every
 * open WebSocket connection of `@leyyo/websocket`, on every pod. The packages register themselves;
 * an application adds what it keeps itself (refresh tokens, push devices). A token already handed
 * out (a JWT) stays valid until it expires, unless its provider asks for revocations.
 */
export interface UserSignOut {
  /** The names of the handlers, in the order they run. */
  readonly names: readonly string[];
  /**
   * Ends everything of the user. Every handler runs, also after one that failed; calling it again
   * is safe. To keep the device of the running call (after a password change), sign its session in
   * again afterwards: `await userSignOut.everywhere(id); sessions.signIn(ctx, { userId: id })`.
   * @throws {DeveloperError} `leyyo.caller.sign-out.no-user` for an empty id,
   * `leyyo.caller.sign-out.nothing-to-end` when no handler is registered.
   * @throws {MultipleError} with the errors of the handlers that failed: something of the user may
   * still be open, so the caller tries again.
   */
  everywhere(userId: string): Promise<UserSignOutResult>;
  /**
   * Adds a handler; answers a function that removes it. One of a name replaces the one before.
   */
  onSignOut(name: string, handler: UserSignOutHandler, options?: UserSignOutOptions): () => void;
}

/** A handler as it is kept. */
interface Entry {
  readonly handler: UserSignOutHandler;
  readonly isLast: boolean;
}

const log = logger.named(FQN.of('UserSignOut'));

class UserSignOutImpl implements UserSignOut {
  private readonly _entries = new Map<string, Entry>();

  get names(): readonly string[] {
    return this._ordered().map(([name]) => name);
  }

  async everywhere(userId: string): Promise<UserSignOutResult> {
    if (typeof userId !== 'string' || userId.trim() === '') {
      throw new DeveloperError(
        'leyyo.caller.sign-out.no-user',
        'A sign-out everywhere needs the id of a user',
        {
          hint: 'An empty id would end nothing and look like a success.',
          fix: 'Pass the id the sessions and tokens carry (caller.userId): userSignOut.everywhere(user.id).',
        },
      );
    }
    const entries = this._ordered();
    if (entries.length === 0) {
      throw new DeveloperError(
        'leyyo.caller.sign-out.nothing-to-end',
        'Nothing is registered that a sign-out could end',
        {
          hint: 'The sessions and the WebSocket server register themselves when their packages are loaded; without them the call would end nothing and look like a success.',
          fix: "Use @leyyo/caller-session or @leyyo/websocket, or add what the application keeps: userSignOut.onSignOut('refresh-tokens', (userId) => tokens.removeOf(userId)).",
        },
      );
    }
    const ended: Record<string, number> = {};
    const errors: unknown[] = [];
    for (const [name, { handler }] of entries) {
      try {
        const count = await handler(userId);
        if (count !== undefined) {
          ended[name] = count;
        }
      } catch (e) {
        errors.push(e);
      }
    }
    const event = {
      action: 'user.sign-out-everywhere',
      kind: 'sign-out',
      records: [{ entity: 'user', id: userId }],
    } as const;
    if (errors.length > 0) {
      const error = MultipleError.of(errors);
      auditSignal.report({ ...event, error });
      throw error;
    }
    auditSignal.report(event);
    log.info('a user was signed out everywhere', { ended });
    return ended;
  }

  onSignOut(
    name: string,
    handler: UserSignOutHandler,
    options: UserSignOutOptions = {},
  ): () => void {
    const entry: Entry = { handler, isLast: options.isLast === true };
    this._entries.set(name, entry);
    return () => {
      if (this._entries.get(name) === entry) {
        this._entries.delete(name);
      }
    };
  }

  private _ordered(): (readonly [string, Entry])[] {
    const all = [...this._entries];
    return [...all.filter(([, i]) => !i.isLast), ...all.filter(([, i]) => i.isLast)];
  }
}

/** Signs a user out everywhere: `await userSignOut.everywhere(user.id)`. */
export const userSignOut: UserSignOut = new UserSignOutImpl();
