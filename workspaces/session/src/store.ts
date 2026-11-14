import { NotFoundError } from '@leyyo/core';

/** A session as a store keeps it: its values and when it ends (milliseconds since the epoch). */
export interface SessionRecord {
  readonly data: Readonly<Record<string, unknown>>;
  readonly expiresAt: number;
}

/** Where sessions are kept; the middleware reads one per call and writes it when it changed. */
export interface SessionStore {
  /** The session of `id`; `undefined` when there is none. An ended one may be answered too. */
  get(id: string): Promise<SessionRecord | undefined>;
  /** Writes the session of `id`, replacing what was there. */
  set(id: string, record: SessionRecord): Promise<void>;
  /**
   * Writes the session of `id` only when the store still has it; answers whether it did. A
   * session another call destroyed is never made again.
   */
  update(id: string, record: SessionRecord): Promise<boolean>;
  /** Forgets the session of `id`. */
  destroy(id: string): Promise<void>;
}

/**
 * The part of a document collection of `@leyyo/document` the store uses
 * (`documents.get().collection('sessions')`), so this package needs no document package.
 */
export interface SessionCollection {
  get(key: string): Promise<{ readonly value: unknown } | undefined>;
  upsert(key: string, value: Record<string, unknown>): Promise<unknown>;
  /** Replaces a document; throws `NotFoundError` of `@leyyo/core` when there is none. */
  replace(key: string, value: Record<string, unknown>): Promise<unknown>;
  remove(key: string): Promise<void>;
}

/** Makes the stores the middleware keeps sessions in. */
export interface SessionStores {
  /** Sessions in the memory of the process: tests and a single instance on a developer machine. */
  memory(): SessionStore;
  /**
   * Sessions in a document collection of the database (the leyyo rule: data that must survive is
   * written to the database, never to a cache only): `sessionStores.document(collection)`.
   */
  document(collection: SessionCollection): SessionStore;
}

class MemorySessionStore implements SessionStore {
  private readonly _records = new Map<string, SessionRecord>();

  get(id: string): Promise<SessionRecord | undefined> {
    return Promise.resolve(this._records.get(id));
  }

  set(id: string, record: SessionRecord): Promise<void> {
    this._records.set(id, record);
    return Promise.resolve();
  }

  update(id: string, record: SessionRecord): Promise<boolean> {
    if (!this._records.has(id)) {
      return Promise.resolve(false);
    }
    this._records.set(id, record);
    return Promise.resolve(true);
  }

  destroy(id: string): Promise<void> {
    this._records.delete(id);
    return Promise.resolve();
  }
}

class DocumentSessionStore implements SessionStore {
  constructor(private readonly _collection: SessionCollection) {}

  async get(id: string): Promise<SessionRecord | undefined> {
    const found = await this._collection.get(id);
    const value = found?.value as { data?: unknown; expiresAt?: unknown } | undefined;
    if (value === undefined || typeof value.expiresAt !== 'number') {
      return undefined;
    }
    const data = typeof value.data === 'object' && value.data !== null ? value.data : {};
    return { data: data as Record<string, unknown>, expiresAt: value.expiresAt };
  }

  async set(id: string, record: SessionRecord): Promise<void> {
    await this._collection.upsert(id, { data: record.data, expiresAt: record.expiresAt });
  }

  async update(id: string, record: SessionRecord): Promise<boolean> {
    try {
      await this._collection.replace(id, { data: record.data, expiresAt: record.expiresAt });
      return true;
    } catch (e) {
      // DocumentMissingError of @leyyo/document is a NotFoundError: the session is gone.
      if (e instanceof NotFoundError) {
        return false;
      }
      throw e;
    }
  }

  async destroy(id: string): Promise<void> {
    await this._collection.remove(id);
  }
}

class SessionStoresImpl implements SessionStores {
  memory(): SessionStore {
    return new MemorySessionStore();
  }

  document(collection: SessionCollection): SessionStore {
    return new DocumentSessionStore(collection);
  }
}

/** The stores of sessions: `sessionStores.memory()`, `sessionStores.document(collection)`. */
export const sessionStores: SessionStores = new SessionStoresImpl();
