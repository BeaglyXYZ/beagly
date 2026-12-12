export interface Limiter {
  take(key: string): boolean;
  lock(key: string): boolean;
  unlock(key: string): void;
}

export function createLimiter(o: { max: number; windowMs: number; now?: () => number }): Limiter {
  const now = o.now ?? Date.now;
  const hits = new Map<string, number[]>();
  const locks = new Set<string>();
  return {
    take(key) {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((x) => t - x < o.windowMs);
      if (recent.length >= o.max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 50_000)
        for (const [k, v] of hits) if (v.every((x) => t - x >= o.windowMs)) hits.delete(k);
      return true;
    },
    lock(key) {
      if (locks.has(key)) return false;
      locks.add(key);
      return true;
    },
    unlock(key) {
      locks.delete(key);
    },
  };
}
