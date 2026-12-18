export function createBoundedFixedWindowRateLimiter({
  limit,
  windowMs,
  maxKeys,
  clock = Date.now
}) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer");
  if (!Number.isInteger(windowMs) || windowMs < 1) throw new RangeError("windowMs must be a positive integer");
  if (!Number.isInteger(maxKeys) || maxKeys < 1) throw new RangeError("maxKeys must be a positive integer");
  const buckets = new Map();

  return {
    allow(key, now = clock()) {
      if (typeof key !== "string" || key.length === 0) return false;
      let entry = buckets.get(key);
      if (entry && now >= entry.resetAt) {
        buckets.delete(key);
        entry = undefined;
      }

      if (!entry) {
        if (buckets.size >= maxKeys) {
          for (const [candidate, value] of buckets) {
            if (now >= value.resetAt) buckets.delete(candidate);
          }
          // Fail closed rather than growing memory when all slots are active.
          if (buckets.size >= maxKeys) return false;
        }
        entry = { count: 0, resetAt: now + windowMs };
        buckets.set(key, entry);
      }

      if (entry.count >= limit) return false;
      entry.count += 1;
      return true;
    },
    size() {
      return buckets.size;
    }
  };
}

export function createBoundedLruSet(maxEntries) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError("maxEntries must be a positive integer");
  }
  const entries = new Map();

  return {
    has(value) {
      if (!entries.has(value)) return false;
      // Refresh recency on a cache hit.
      entries.delete(value);
      entries.set(value, true);
      return true;
    },
    add(value) {
      if (entries.has(value)) entries.delete(value);
      entries.set(value, true);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      return this;
    },
    size() {
      return entries.size;
    }
  };
}
