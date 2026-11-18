// Counts attempts per key (an address, an order id) in a fixed time window.
// Keeps memory bounded: old entries are dropped once there are many keys.
export function createRateLimiter({ limit, windowMs, clock = () => Date.now() }) {
  const hits = new Map(); // key -> { count, start }

  function prune(now) {
    for (const [key, h] of hits) if (now - h.start >= windowMs) hits.delete(key);
  }

  return {
    /** Records one attempt. Returns false once the key has used up its attempts for this window. */
    take(key) {
      const now = clock();
      let h = hits.get(key);
      if (!h || now - h.start >= windowMs) {
        h = { count: 0, start: now };
        hits.set(key, h);
        if (hits.size > 5000) prune(now);
      }
      h.count += 1;
      return h.count <= limit;
    },
  };
}
