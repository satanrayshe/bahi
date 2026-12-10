import { json } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export function GET() {
  return json({ ok: true, coingeckoKey: Boolean(process.env.COINGECKO_API_KEY) });
}
