import 'server-only';

const BASE = process.env.COINGECKO_API_BASE || 'https://pro-api.coingecko.com/api/v3';

export class UpstreamError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Entry = { at: number; ttl: number; value: unknown };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const MAX = 600;

/** GET a CoinGecko path with the server-side key. Results are kept in memory for `ttl` seconds. */
export async function cg<T>(path: string, ttl: number): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new UpstreamError(503, 'COINGECKO_API_KEY is not set on the server.');
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < hit.ttl * 1000) return hit.value as T;
  const running = inflight.get(path);
  if (running) return running as Promise<T>;
  const p = (async () => {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(BASE + path, {
        headers: { 'x-cg-pro-api-key': key, accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      }).catch(() => null);
      if (res && res.ok) {
        const value = (await res.json()) as T;
        if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
        cache.set(path, { at: Date.now(), ttl, value });
        return value;
      }
      lastStatus = res ? res.status : 504;
      if (res && res.status !== 429 && res.status < 500) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
    throw new UpstreamError(lastStatus === 429 ? 429 : lastStatus === 404 ? 404 : 502, `CoinGecko request failed (${lastStatus}).`);
  })();
  inflight.set(path, p);
  try { return await p; } finally { inflight.delete(path); }
}
