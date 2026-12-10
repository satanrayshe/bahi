import { cg } from '@/lib/server/cg';
import { fail, guard, json } from '@/lib/server/http';
import { FX_BUCKET_SECONDS } from '@/lib/types';

export const dynamic = 'force-dynamic';

const CURRENCIES = new Set(['inr', 'eur', 'gbp', 'aed', 'sgd', 'aud', 'cad', 'jpy', 'ngn', 'php', 'myr', 'idr', 'brl', 'try', 'zar', 'krw', 'chf', 'pkr', 'bdt', 'lkr', 'vnd', 'thb', 'mxn']);
type Chart = { prices: [number, number][] };

/**
 * Hourly exchange rate (currency units per US dollar) for one 80-day bucket.
 * Derived from CoinGecko's bitcoin price history in the currency and in dollars, hour by hour,
 * so every figure in a report is converted with CoinGecko's own rate for that hour.
 */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const q = new URL(req.url).searchParams;
  const vs = (q.get('vs') || '').toLowerCase();
  const b = Number(q.get('b'));
  const now = Math.floor(Date.now() / 1000);
  const current = Math.floor(now / FX_BUCKET_SECONDS);
  if (!CURRENCIES.has(vs) || !Number.isInteger(b) || b > current || b < current - 6) return json({ error: 'Bad request.' }, 400);
  const from = b * FX_BUCKET_SECONDS;
  const live = b === current;
  // Start a day early so the first hour of the bucket always has a rate before it.
  const range = `from=${from - 86400}&to=${live ? now : from + FX_BUCKET_SECONDS}`;
  const ttl = live ? 600 : 86400;
  try {
    const [local, usd] = await Promise.all([
      cg<Chart>(`/coins/bitcoin/market_chart/range?vs_currency=${vs}&${range}`, ttl),
      cg<Chart>(`/coins/bitcoin/market_chart/range?vs_currency=usd&${range}`, ttl),
    ]);
    const rates: [number, number][] = [];
    let j = 0;
    for (const [t, p] of local.prices) {
      while (j + 1 < usd.prices.length && Math.abs(usd.prices[j + 1][0] - t) <= Math.abs(usd.prices[j][0] - t)) j++;
      const u = usd.prices[j];
      if (u && u[1] > 0 && Math.abs(u[0] - t) < 2 * 3600 * 1000) rates.push([Math.floor(t / 1000), Number((p / u[1]).toFixed(6))]);
    }
    return json({ vs, b, rates }, 200, live ? 600 : 30 * 86400);
  } catch (e) {
    return fail(e);
  }
}
