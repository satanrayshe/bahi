import { cg, UpstreamError } from '@/lib/server/cg';
import { fail, guard, isAddress, json, pool } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Ohlcv = { data?: { attributes?: { ohlcv_list?: number[][] } } };
type Chart = { prices?: [number, number][] };
type Multi = { data?: { attributes: { address: string; coingecko_coin_id: string | null } }[] };

/**
 * USD price of Solana tokens at past moments: `q=mint:unixSeconds,mint:unixSeconds` (up to 20 pairs).
 * A token that is a listed coin uses CoinGecko's hourly price history for that coin.
 * Any other token uses CoinGecko's hourly onchain OHLCV, taking the close of the hour containing the moment.
 */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const raw = (new URL(req.url).searchParams.get('q') || '').split(',').filter(Boolean);
  if (!raw.length || raw.length > 20) return json({ error: 'Bad request.' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const pairs = raw.map((s) => { const [mint, t] = s.split(':'); return { mint, hour: Math.floor(Number(t) / 3600) * 3600 }; });
  if (pairs.some((p) => !isAddress(p.mint) || !Number.isFinite(p.hour) || p.hour > now || p.hour < now - 2 * 365 * 86400)) return json({ error: 'Bad request.' }, 400);
  try {
    const mints = [...new Set(pairs.map((p) => p.mint))].sort();
    const ids = new Map<string, string | null>();
    try {
      const meta = await cg<Multi>(`/onchain/networks/solana/tokens/multi/${mints.join(',')}?for=ids`, 6 * 3600);
      for (const d of meta.data ?? []) ids.set(d.attributes.address, d.attributes.coingecko_coin_id);
    } catch { /* fall back to onchain candles for all of them */ }

    const prices = await pool(pairs, 5, async ({ mint, hour }) => {
      try {
        const id = ids.get(mint);
        if (id) {
          const r = await cg<Chart>(`/coins/${encodeURIComponent(id)}/market_chart/range?vs_currency=usd&from=${hour - 3600}&to=${hour + 3600}`, 86400);
          const best = (r.prices ?? []).reduce<[number, number] | null>((b, p) => (!b || Math.abs(p[0] / 1000 - hour) < Math.abs(b[0] / 1000 - hour) ? p : b), null);
          if (best && best[1] > 0) return best[1];
        }
        const r = await cg<Ohlcv>(`/onchain/networks/solana/tokens/${mint}/ohlcv/hour?before_timestamp=${hour + 3600}&limit=1&currency=usd`, 86400);
        const c = r.data?.attributes?.ohlcv_list?.[0];
        // A candle more than a week older than the moment is too stale to call a price.
        return c && c[4] > 0 && hour - c[0] < 7 * 86400 ? c[4] : null;
      } catch (e) {
        if (e instanceof UpstreamError && (e.status === 404 || e.status === 502)) return null;
        throw e;
      }
    });
    const settled = pairs.every((p) => p.hour + 7200 < now);
    return json({ prices }, 200, settled ? 30 * 86400 : 300);
  } catch (e) {
    return fail(e);
  }
}
