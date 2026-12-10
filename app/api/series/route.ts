import { cg, UpstreamError } from '@/lib/server/cg';
import { fail, guard, isAddress, json } from '@/lib/server/http';
import { WINDOW_SECONDS } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Ohlcv = { data?: { attributes?: { ohlcv_list?: number[][] } } };
type Chart = { prices?: [number, number][] };
type Multi = { data?: { attributes: { address: string; coingecko_coin_id: string | null } }[] };

/**
 * Hourly USD prices of one Solana token over one 30-day window, as [unixSeconds, price] pairs.
 * A token that is a listed coin uses CoinGecko's price history for that coin.
 * Any other token uses CoinGecko's hourly onchain OHLCV closes.
 */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const q = new URL(req.url).searchParams;
  const mint = q.get('mint');
  const w = Number(q.get('w'));
  const now = Math.floor(Date.now() / 1000);
  const current = Math.floor(now / WINDOW_SECONDS);
  if (!isAddress(mint) || !Number.isInteger(w) || w > current || w < current - 13) return json({ error: 'Bad request.' }, 400);
  const from = w * WINDOW_SECONDS;
  const live = w === current;
  const to = live ? now : from + WINDOW_SECONDS;
  const ttl = live ? 600 : 86400;
  try {
    let id: string | null = null;
    try {
      const meta = await cg<Multi>(`/onchain/networks/solana/tokens/multi/${mint}?for=ids`, 6 * 3600);
      id = meta.data?.[0]?.attributes.coingecko_coin_id ?? null;
    } catch { /* fall back to onchain candles */ }

    let points: [number, number][] = [];
    if (id) {
      try {
        // Start two days early so the first hours of the window have a price before them.
        const r = await cg<Chart>(`/coins/${encodeURIComponent(id)}/market_chart/range?vs_currency=usd&from=${from - 2 * 86400}&to=${to}`, ttl);
        points = (r.prices ?? []).filter((p) => p[1] > 0).map((p) => [Math.floor(p[0] / 1000), p[1]]);
      } catch (e) {
        if (!(e instanceof UpstreamError) || e.status === 429) throw e;
      }
    }
    if (!points.length) {
      try {
        const r = await cg<Ohlcv>(`/onchain/networks/solana/tokens/${mint}/ohlcv/hour?before_timestamp=${to}&limit=${24 * 32}&currency=usd`, ttl);
        points = (r.data?.attributes?.ohlcv_list ?? []).filter((c) => c[4] > 0).map((c) => [c[0], c[4]] as [number, number]).sort((a, b) => a[0] - b[0]);
      } catch (e) {
        if (!(e instanceof UpstreamError) || e.status === 429) throw e;
      }
    }
    return json({ mint, w, source: id ? 'coin' : 'onchain', points }, 200, live ? 600 : 30 * 86400);
  } catch (e) {
    return fail(e);
  }
}
