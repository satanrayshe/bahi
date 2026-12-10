import { fail, guard, isAddress, json } from '@/lib/server/http';
import { UpstreamError } from '@/lib/server/cg';
import { SOL } from '@/lib/types';

export const dynamic = 'force-dynamic';

const RPCS = (process.env.SOLANA_RPC_URLS || 'https://api.mainnet-beta.solana.com,https://solana-rpc.publicnode.com')
  .split(',').map((s) => s.trim()).filter(Boolean);
const PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];

type Rpc = { id: number; result?: any; error?: { message: string } };

async function batch(url: string, address: string): Promise<Rpc[]> {
  const body = [
    { jsonrpc: '2.0', id: 0, method: 'getBalance', params: [address] },
    ...PROGRAMS.map((programId, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'getTokenAccountsByOwner', params: [address, { programId }, { encoding: 'jsonParsed' }] })),
  ];
  // One call per request rather than a JSON-RPC batch: some public endpoints refuse batches.
  return Promise.all(body.map(async (b) => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`rpc ${res.status}`);
    const j = (await res.json()) as Rpc;
    if (j.error || j.result === undefined) throw new Error('rpc error');
    return j;
  }));
}

/** Live balances read straight from Solana: native SOL plus every SPL and Token-2022 account the wallet owns. */
export async function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  const address = new URL(req.url).searchParams.get('address');
  if (!isAddress(address)) return json({ error: 'Bad request.' }, 400);
  try {
    for (const url of RPCS) {
      try {
        const [sol, ...tokens] = await batch(url, address);
        const balances: Record<string, number> = {};
        let slot = sol.result.context?.slot ?? 0;
        balances[SOL] = (sol.result.value ?? 0) / 1e9;
        for (const t of tokens) {
          for (const acc of t.result.value ?? []) {
            const info = acc.account?.data?.parsed?.info;
            const amt = Number(info?.tokenAmount?.uiAmountString ?? 0);
            if (info?.mint && amt > 0) balances[info.mint] = (balances[info.mint] ?? 0) + amt;
          }
        }
        return json({ address, slot, balances }, 200, 20);
      } catch { /* try the next endpoint */ }
    }
    throw new UpstreamError(502, 'Could not reach Solana.');
  } catch (e) {
    return fail(e);
  }
}
