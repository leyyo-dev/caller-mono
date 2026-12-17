import type { ResponseCacheStore } from './store.ts';

/** The answers of one process, for development, tests and a single pod. */
export interface MemoryResponseStore extends ResponseCacheStore {
  /** The number of answers kept now, expired ones included until they are read or pushed out. */
  readonly size: number;
  /** Forgets every answer. */
  clear(): void;
}

/** An answer of the memory store: its value and when it expires (epoch milliseconds). */
interface MemoryEntry {
  readonly value: string;
  readonly expiresAt: number;
}

class MemoryResponseStoreImpl implements MemoryResponseStore {
  private readonly _entries = new Map<string, MemoryEntry>();

  constructor(
    private readonly _maxEntries: number,
    private readonly _now: () => number,
  ) {}

  get size(): number {
    return this._entries.size;
  }

  get(key: string): Promise<string | undefined> {
    const entry = this._entries.get(key);
    if (entry === undefined) {
      return Promise.resolve(undefined);
    }
    if (entry.expiresAt <= this._now()) {
      this._entries.delete(key);
      return Promise.resolve(undefined);
    }
    return Promise.resolve(entry.value);
  }

  set(key: string, value: string, ttlSeconds: number): Promise<void> {
    // Written again: it moves to the end, the newest.
    this._entries.delete(key);
    this._entries.set(key, { value, expiresAt: this._now() + ttlSeconds * 1000 });
    while (this._entries.size > this._maxEntries) {
      const oldest = this._entries.keys().next();
      if (oldest.done === true) {
        break;
      }
      this._entries.delete(oldest.value);
    }
    return Promise.resolve();
  }

  clear(): void {
    this._entries.clear();
  }
}

/** Options of a memory store. */
export interface MemoryResponseStoreOptions {
  /** The answers kept at most; the oldest written goes first. 1000 by default. */
  readonly maxEntries?: number;
  /** The clock, in epoch milliseconds; `Date.now` by default (tests give their own). */
  readonly now?: () => number;
}

/**
 * A store in the memory of the process: each pod keeps its own answers, bounded by `maxEntries`.
 * A new store on every call.
 */
export function memoryResponseStore(options: MemoryResponseStoreOptions = {}): MemoryResponseStore {
  return new MemoryResponseStoreImpl(options.maxEntries ?? 1_000, options.now ?? Date.now);
}
