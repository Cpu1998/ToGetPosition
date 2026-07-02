// Unified fetching for local paths and http(s) URLs, plus a concurrency pool.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function isUrl(s) {
  return /^https?:\/\//i.test(s);
}

export async function fetchBytes(uri) {
  if (isUrl(uri)) {
    const res = await fetch(uri);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${uri}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  // readFile returns a Buffer (Uint8Array-compatible)
  return readFile(uri);
}

export async function fetchText(uri) {
  if (isUrl(uri)) {
    const res = await fetch(uri);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${uri}`);
    return res.text();
  }
  return readFile(uri, 'utf8');
}

// Resolve a (possibly relative) content URI against its base (tileset.json path/URL).
export function resolveUri(base, rel) {
  if (isUrl(rel)) return rel;
  if (isUrl(base)) return new URL(rel, base).href;
  if (path.isAbsolute(rel)) return rel;
  return path.join(path.dirname(base), rel);
}

// Bounded-concurrency map.
export async function pMap(items, concurrency, mapper) {
  const n = items.length;
  const results = new Array(n);
  let i = 0;
  const workers = new Array(Math.max(0, Math.min(concurrency, n))).fill(0).map(async () => {
    while (i < n) {
      const idx = i++;
      results[idx] = await mapper(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}
