/**
 * A small map that forgets its least recently used entry when it is full, for results that are
 * costly to compute and repeat often (parsed user agents, IP lookups).
 */
export class LruCache<K, V> {
  private readonly _entries = new Map<K, V>();
  private readonly _maxSize: number;

  /** Creates a cache of at most `maxSize` entries. */
  constructor(maxSize = 1000) {
    this._maxSize = maxSize;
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
      }
    }
    return value;
  }

  /** The number of entries. */
  get size(): number {
    return this._entries.size;
  }

  /** Forgets every entry. */
  clear(): void {
    this._entries.clear();
  }
}
