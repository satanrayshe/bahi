import { cg } from '@/lib/server/cg';
import { fail, guard, isAddress, json } from '@/lib/server/http';
import { NATIVE, WINDOW_SECONDS, type RawTrade, type RawTransfer, type WindowData } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_PAGES = 4; // 300 rows a page
const MIN_SOL = 0.01; // smaller native transfers are fees, tips and account rent

type Page<A> = { data: { id: string; attributes: A }[]; meta?: { next_cursor?: string | null } };
type TradeAttr = {
  block_timestamp: string; tx_hash: string; from_token_address: string; to_token_address: string;
  from_token_amount: string; to_token_amount: string; price_from_in_usd: string; price_to_in_usd: string; volume_in_usd: string;
};
type TransferAttr = {
  block_timestamp: string; tx_hash: string; direction: 'in' | 'out'; token_address: string;
  amount: string | null; amount_raw: string; decimals: number | null; from_address: string; to_address: string;
};

const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16);
const sec = (s: string) => Math.floor(Date.parse(s) / 1000);

async function pages<A>(path: string, ttl: number): Promise<{ rows: { id: string; attributes: A }[]; truncated: boolean }> {
  const rows: { id: string; attributes: A }[] = [];
  let cursor: string | null | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page: Page<A> = await cg<Page<A>>(path + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''), ttl);
    rows.push(...(page.data ?? []));
    cursor = page.meta?.next_cursor;
    if (!cursor) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

/** One 30-day window of a wallet's trades and plain transfers, from CoinGecko's wallet endpoints. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const q = new URL(req.url).searchParams;
  const address = q.get('address');
  const w = Number(q.get('w'));
  const now = Math.floor(Date.now() / 1000);
  const current = Math.floor(now / WINDOW_SECONDS);
  if (!isAddress(address) || !Number.isInteger(w) || w > current || w < current - 13) return json({ error: 'Bad request.' }, 400);

  const from = w * WINDOW_SECONDS;
  const live = w === current;
  const to = live ? Math.floor((now - 90) / 60) * 60 : from + WINDOW_SECONDS;
  const ttl = live ? 90 : 6 * 3600;
  const range = `from=${iso(from)}&to=${iso(to)}&per_page=300`;
  const base = `/onchain/networks/solana/wallets/${address}`;
  try {
    const [tr, tf] = await Promise.all([
      pages<TradeAttr>(`${base}/trades?${range}`, ttl),
      pages<TransferAttr>(`${base}/transfers?${range}`, ttl),
    ]);
    const trades: RawTrade[] = tr.rows.map(({ id, attributes: a }) => ({
      id, ts: sec(a.block_timestamp), tx: a.tx_hash,
      fm: a.from_token_address, tm: a.to_token_address,
      fa: Number(a.from_token_amount), ta: Number(a.to_token_amount),
      pf: Number(a.price_from_in_usd) || 0, pt: Number(a.price_to_in_usd) || 0, vol: Number(a.volume_in_usd) || 0,
    }));
    const inTrade = new Set(trades.map((t) => t.tx));
    const transfers: RawTransfer[] = [];
    for (const { id, attributes: a } of tf.rows) {
      if (inTrade.has(a.tx_hash) || a.from_address === a.to_address) continue;
      const amt = a.amount != null ? Number(a.amount) : a.decimals != null ? Number(a.amount_raw) / 10 ** a.decimals : NaN;
      if (!(amt > 0)) continue;
      if (a.token_address === NATIVE && amt < MIN_SOL) continue;
      transfers.push({
        id, ts: sec(a.block_timestamp), tx: a.tx_hash, dir: a.direction, mint: a.token_address, amt,
        other: a.direction === 'in' ? a.from_address : a.to_address,
      });
    }
    const body: WindowData = { w, from, to, trades, transfers, truncated: tr.truncated || tf.truncated };
    return json(body, 200, live ? 90 : 7 * 86400);
  } catch (e) {
    return fail(e);
  }
}
