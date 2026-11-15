/**
 * A small map that forgets its least recently used entry when it is full, for results that are
 * costly to compute and repeat often (parsed user agents, IP lookups). It never grows past
 * `maxSize`; the entries it forgets are counted in `evicted`.
 */
export class LruCache<K, V> {
  private readonly _entries = new Map<K, V>();
  private readonly _maxSize: number;
  private _evicted = 0;

  /** Creates a cache of at most `maxSize` entries (1,000 by default; at least one). */
  constructor(maxSize = 1000) {
    this._maxSize = Math.max(1, maxSize);
  }

  /** The value of `key`, computed with `compute` and kept when it is not there yet. */
  get(key: K, compute: (key: K) => V): V {
    if (this._entries.has(key)) {
      const value = this._entries.get(key) as V;
      this._entries.delete(key);
      this._entries.set(key, value);
      return value;
    }
    const value = compute(key);
    this._entries.set(key, value);
    if (this._entries.size > this._maxSize) {
      const oldest = this._entries.keys().next();
      if (oldest.done !== true) {
        this._entries.delete(oldest.value);
        this._evicted++;
      }
    }
    return value;
  }

  /** The number of entries. */
  get size(): number {
    return this._entries.size;
  }

  /** The entries forgotten because the cache was full, since it was made. */
  get evicted(): number {
    return this._evicted;
  }

  /** Forgets every entry. */
  clear(): void {
    this._entries.clear();
  }
}
