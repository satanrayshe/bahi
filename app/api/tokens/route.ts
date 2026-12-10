import { cg } from '@/lib/server/cg';
import { fail, guard, isAddress, json } from '@/lib/server/http';
import type { TokenInfo } from '@/lib/types';

export const dynamic = 'force-dynamic';

type Multi = { data?: { attributes: { address: string; symbol: string; name: string; image_url: string | null; price_usd: string | null; coingecko_coin_id: string | null } }[] };

/** Names, logos and live USD prices for up to 50 Solana tokens, from CoinGecko's onchain token data. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const mints = (new URL(req.url).searchParams.get('mints') || '').split(',').filter(Boolean);
  if (!mints.length || mints.length > 50 || !mints.every(isAddress)) return json({ error: 'Bad request.' }, 400);
  try {
    const r = await cg<Multi>(`/onchain/networks/solana/tokens/multi/${[...mints].sort().join(',')}`, 60);
    const tokens: TokenInfo[] = (r.data ?? []).map(({ attributes: a }) => ({
      mint: a.address, symbol: a.symbol, name: a.name,
      image: a.image_url && a.image_url.startsWith('https://') ? a.image_url : null,
      priceUsd: a.price_usd == null ? null : Number(a.price_usd), coingeckoId: a.coingecko_coin_id,
    }));
    return json({ tokens }, 200, 60);
  } catch (e) {
    return fail(e);
  }
}
