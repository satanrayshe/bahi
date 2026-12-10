import 'server-only';
import { UpstreamError } from './cg';

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isAddress = (s: string | null): s is string => !!s && B58.test(s);

const hits = new Map<string, { n: number; at: number }>();
const LIMIT = 240; // requests per minute per address, per server instance

/** Reject calls from other sites and slow down anyone hammering the proxy. */
export function guard(req: Request): Response | null {
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (origin && host) {
    try { if (new URL(origin).host !== host) return json({ error: 'This API only serves its own app.' }, 403, 0); } catch { return json({ error: 'Bad origin.' }, 403, 0); }
  }
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.at > 60000) hits.set(ip, { n: 1, at: now });
  else if (++h.n > LIMIT) return json({ error: 'Too many requests. Try again in a minute.' }, 429, 0);
  if (hits.size > 5000) hits.clear();
  return null;
}

/** JSON response. `sMaxAge` seconds on the CDN; 0 means do not cache. */
export function json(body: unknown, status = 200, sMaxAge = 0): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': sMaxAge > 0 && status === 200
        ? `public, max-age=0, s-maxage=${sMaxAge}, stale-while-revalidate=${Math.min(sMaxAge, 600)}`
        : 'no-store',
    },
  });
}

export function fail(e: unknown): Response {
  if (e instanceof UpstreamError) return json({ error: e.message }, e.status, 0);
  return json({ error: 'Something went wrong on the server.' }, 500, 0);
}

export async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}
