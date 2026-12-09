import type { FsEntry, FsReadResult } from '@/api/bridge';

export interface ParsedDiffLine {
  kind: 'hunk' | 'add' | 'del' | 'ctx' | 'meta';
  oldNo: string;
  newNo: string;
  text: string;
}

export class LruCache<V> {
  private readonly max: number;
  private readonly map = new Map<string, V>();

  constructor(max = 80) {
    this.max = max;
  }

  get(key: string): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Refresh recency in O(1)
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: string, val: V): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, val);
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
  }

  deleteByPrefix(prefix: string): void {
    const lower = prefix.toLowerCase();
    for (const k of Array.from(this.map.keys())) {
      if (k.toLowerCase().startsWith(lower)) this.map.delete(k);
    }
  }

  clear(): void {
    this.map.clear();
  }
}

export const fileContentCache = new LruCache<FsReadResult>(64);
export const dirListCache = new LruCache<FsEntry[]>(128);
export const diffTextCache = new LruCache<string>(96);
export const parsedDiffCache = new LruCache<ParsedDiffLine[]>(96);

export function normCacheRoot(root: string): string {
  return (root || '').trim().replace(/[\\/]+$/, '').toLowerCase();
}

export function invalidateProjectCaches(root: string): void {
  const prefix = `${normCacheRoot(root)}::`;
  fileContentCache.deleteByPrefix(prefix);
  dirListCache.deleteByPrefix(prefix);
  // Only invalidate working-tree diffs (prefix `${root}::working::`), immutable commit diffs stay cached!
  diffTextCache.deleteByPrefix(`${prefix}working::`);
  parsedDiffCache.deleteByPrefix(`${prefix}working::`);
}

// Debounced Hover Prefetcher — warms LRU cache on 70ms mouseover so click opens in 0ms
const pendingTimers = new Map<string, number>();
const inflightKeys = new Set<string>();

export function schedulePrefetch(key: string, loader: () => Promise<void>, delayMs = 70): void {
  if (inflightKeys.has(key) || pendingTimers.has(key)) return;
  const tid = window.setTimeout(() => {
    pendingTimers.delete(key);
    if (inflightKeys.has(key)) return;
    inflightKeys.add(key);
    void loader().finally(() => {
      inflightKeys.delete(key);
    });
  }, delayMs);
  pendingTimers.set(key, tid);
}

export function cancelPrefetch(key: string): void {
  const tid = pendingTimers.get(key);
  if (tid !== undefined) {
    window.clearTimeout(tid);
    pendingTimers.delete(key);
  }
}
