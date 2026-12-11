"use strict";

// Map with a hard size cap. Insertion order doubles as recency: set() and
// get() move a key to the end, and the oldest key is evicted past maxSize.
// Used for per-user in-memory caches that would otherwise grow forever.
class BoundedMap extends Map {
  constructor(maxSize) {
    super();
    if (!Number.isInteger(maxSize) || maxSize < 1) throw new Error("maxSize must be a positive integer");
    this.maxSize = maxSize;
  }

  get(key) {
    if (!super.has(key)) return undefined;
    const value = super.get(key);
    super.delete(key);
    super.set(key, value);
    return value;
  }

  set(key, value) {
    if (super.has(key)) super.delete(key);
    super.set(key, value);
    while (this.size > this.maxSize) super.delete(this.keys().next().value);
    return this;
  }
}

module.exports = { BoundedMap };
