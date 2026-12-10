import { buildEvents, findOpenings, priceNeeds, runLedger } from './engine';
import {
  FX_BUCKET_SECONDS, SOL, WINDOW_SECONDS,
  type Holding, type LedgerEvent, type LedgerResult, type RawTrade, type RawTransfer, type TokenInfo, type WindowData,
} from './types';

export const WINDOWS = 9; // 270 days back, in 30-day windows

export type Progress = { label: string; done: number; total: number };

export type Loaded = {
  address: string;
  loadedAt: number;
  events: LedgerEvent[];
  trades: number;
  transfers: number;
  truncated: boolean;
  chain: Map<string, number> | null;
  slot: number | null;
  from: number; // start of the oldest window read
  firstTs: number | null;
};

export type HoldingView = Holding & {
  token: TokenInfo | undefined;
  priceLocal: number | null;
  valueLocal: number | null;
  unrealised: number | null;
};

export type Report = {
  loaded: Loaded;
  currency: string;
  fxNow: number;
  ledger: LedgerResult;
  tokens: Map<string, TokenInfo>;
  holdings: HoldingView[];
  unpricedHoldings: number;
  valueNow: number;
  unrealised: number;
  unpricedLookups: number;
};

async function get<T>(url: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url);
    if (res.ok) return (await res.json()) as T;
    if (attempt >= 2 || (res.status !== 429 && res.status < 500)) {
      const body = await res.json().catch(() => null) as { error?: string } | null;
      throw new Error(body?.error || `Request failed (${res.status})`);
    }
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
}

const month = (ts: number) => new Date(ts * 1000).toLocaleString('en-GB', { month: 'long', year: 'numeric' });

/** Read the wallet: every 30-day window from CoinGecko, and live balances from Solana. */
export async function loadWallet(address: string, onProgress: (p: Progress) => void): Promise<Loaded> {
  const now = Math.floor(Date.now() / 1000);
  const current = Math.floor(now / WINDOW_SECONDS);
  const ws = Array.from({ length: WINDOWS }, (_, i) => current - i);
  const total = ws.length + 1;
  let done = 0;
  onProgress({ label: 'Opening the ledger', done, total });

  const chainP = get<{ slot: number; balances: Record<string, number> }>(`/api/balances?address=${address}`)
    .then((r) => ({ slot: r.slot, map: new Map(Object.entries(r.balances)) }))
    .catch(() => null)
    .finally(() => onProgress({ label: 'Read live balances from Solana', done: ++done, total }));

  const windows: WindowData[] = [];
  let i = 0;
  const worker = async () => {
    while (i < ws.length) {
      const w = ws[i++];
      const data = await get<WindowData>(`/api/ledger?address=${address}&w=${w}`);
      windows.push(data);
      onProgress({ label: `Read ${month(data.from + WINDOW_SECONDS / 2)}`, done: ++done, total });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  const chain = await chainP;

  const trades: RawTrade[] = windows.flatMap((x) => x.trades);
  const transfers: RawTransfer[] = windows.flatMap((x) => x.transfers);
  const events = buildEvents(trades, transfers);
  const truncated = windows.some((x) => x.truncated);
  return {
    address, loadedAt: now, events,
    trades: events.filter((e) => e.kind === 'swap').length,
    transfers: events.filter((e) => e.kind !== 'swap').length,
    truncated,
    // A capped history cannot be reconciled with the chain, so do not try.
    chain: truncated ? null : chain?.map ?? null,
    slot: chain?.slot ?? null,
    from: Math.min(...ws) * WINDOW_SECONDS,
    firstTs: events.length ? events[0].ts : null,
  };
}

// ---- exchange rates ----
const fxCache = new Map<string, Promise<[number, number][]>>();
function fxBucket(vs: string, b: number) {
  const k = `${vs}:${b}`;
  let p = fxCache.get(k);
  if (!p) {
    p = get<{ rates: [number, number][] }>(`/api/fx?vs=${vs}&b=${b}`).then((r) => r.rates);
    p.catch(() => fxCache.delete(k));
    fxCache.set(k, p);
  }
  return p;
}

/** A function giving the currency's rate per US dollar at any time between `from` and now. */
export async function loadFx(vs: string, from: number): Promise<{ at: (ts: number) => number; now: number }> {
  if (vs === 'usd') return { at: () => 1, now: 1 };
  const nowB = Math.floor(Date.now() / 1000 / FX_BUCKET_SECONDS);
  const fromB = Math.max(Math.floor(from / FX_BUCKET_SECONDS), nowB - 6);
  const parts = await Promise.all(Array.from({ length: nowB - fromB + 1 }, (_, i) => fxBucket(vs, fromB + i)));
  const rates = parts.flat().sort((a, b) => a[0] - b[0]);
  if (!rates.length) throw new Error('No exchange rates for that currency.');
  const at = (ts: number) => {
    let lo = 0, hi = rates.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (rates[mid][0] <= ts) lo = mid; else hi = mid - 1; }
    return rates[lo][1];
  };
  return { at, now: rates[rates.length - 1][1] };
}

// ---- historical token prices ----
type Series = [number, number][];
const seriesCache = new Map<string, Series>();
const windowOf = (ts: number) => Math.floor(ts / WINDOW_SECONDS);
const MAX_SERIES = 150;

/** Load hourly price series for every (token, 30-day window) the ledger needs. Returns how many were skipped. */
async function loadPrices(needs: { mint: string; ts: number }[]): Promise<number> {
  const count = new Map<string, number>();
  for (const n of needs) {
    const k = `${n.mint}:${windowOf(n.ts)}`;
    if (!seriesCache.has(k)) count.set(k, (count.get(k) ?? 0) + 1);
  }
  // Busiest series first, so a cap only ever drops the rarely used ones.
  const missing = [...count.entries()].sort((x, y) => y[1] - x[1]).map((x) => x[0]);
  const ask = missing.slice(0, MAX_SERIES);
  let i = 0;
  const worker = async () => {
    while (i < ask.length) {
      const k = ask[i++];
      const [mint, w] = k.split(':');
      try {
        const r = await get<{ points: Series }>(`/api/series?mint=${mint}&w=${w}`);
        seriesCache.set(k, r.points);
      } catch { /* leave unpriced: the rows are flagged as estimates */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return missing.length - ask.length;
}

/** USD price of a token at a time: the last hourly point at or before it, or the first one soon after. */
function priceAt(mint: string, ts: number): number | null {
  const s = seriesCache.get(`${mint}:${windowOf(ts)}`);
  if (!s || !s.length) return null;
  let lo = 0, hi = s.length - 1;
  if (s[0][0] > ts) return s[0][0] - ts <= 86400 ? s[0][1] : null;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s[mid][0] <= ts) lo = mid; else hi = mid - 1; }
  if (ts - s[lo][0] <= 7 * 86400) return s[lo][1];
  return null;
}

// ---- token names and live prices ----
const tokenCache = new Map<string, TokenInfo>();
async function loadTokens(mints: string[]): Promise<void> {
  const ask = mints.filter((m) => !tokenCache.has(m)).slice(0, 200);
  const chunks: string[][] = [];
  for (let i = 0; i < ask.length; i += 50) chunks.push(ask.slice(i, i + 50));
  await Promise.all(chunks.map(async (c) => {
    try {
      const r = await get<{ tokens: TokenInfo[] }>(`/api/tokens?mints=${c.join(',')}`);
      for (const t of r.tokens) tokenCache.set(t.mint, t);
    } catch { /* names are a nicety: fall back to short addresses */ }
  }));
}

/** Build the report for a currency. Cheap to call again when the user marks a transfer as a sale. */
export async function buildReport(loaded: Loaded, currency: string, sales: Set<string>): Promise<Report> {
  const { events, chain } = loaded;
  const { openings, unexplained } = findOpenings(events, chain);
  const needs = [
    ...openings.map((o) => ({ mint: o.mint, ts: o.ts })),
    ...openings.filter((o) => o.seen != null).map((o) => ({ mint: o.mint, ts: o.seen as number })),
    ...priceNeeds(events),
  ];
  const mints = new Set<string>([SOL]);
  for (const e of events) for (const l of [...e.ins, ...e.outs]) mints.add(l.mint);
  for (const o of openings) mints.add(o.mint);

  // Tokens the wallet still holds come first, so their live prices always load.
  const held = chain ? [...chain.keys()] : [];
  const order = [...new Set([...held, ...mints])];
  const [fx, skipped] = await Promise.all([
    loadFx(currency, loaded.firstTs ?? loaded.loadedAt),
    loadPrices(needs),
    loadTokens(order),
  ]);

  const ledger = runLedger(events, {
    // An opening balance is costed at the price when the history starts. A token with no price that day
    // (often because it did not exist yet) falls back to its price when first seen, then to today's price.
    openings: openings.map((o) => {
      const p = priceAt(o.mint, o.ts) ?? (o.seen != null ? priceAt(o.mint, o.seen) : null) ?? tokenCache.get(o.mint)?.priceUsd ?? null;
      return { mint: o.mint, qty: o.qty, ts: o.ts, usd: p == null ? null : p * o.qty };
    }),
    unexplained, priceAt, fx: fx.at, sales,
  });

  let valueNow = 0, unrealised = 0, unpricedHoldings = 0;
  const holdings: HoldingView[] = [];
  for (const h of ledger.holdings) {
    const token = tokenCache.get(h.mint);
    const priceLocal = token?.priceUsd != null ? token.priceUsd * fx.now : null;
    const valueLocal = priceLocal == null ? null : priceLocal * h.qty;
    if (valueLocal == null) { unpricedHoldings++; continue; }
    const u = valueLocal - h.costLocal;
    valueNow += valueLocal; unrealised += u;
    holdings.push({ ...h, token, priceLocal, valueLocal, unrealised: u });
  }
  holdings.sort((a, b) => (b.valueLocal ?? 0) - (a.valueLocal ?? 0));
  return {
    loaded, currency, fxNow: fx.now, ledger, tokens: new Map(tokenCache), holdings,
    unpricedHoldings, valueNow, unrealised, unpricedLookups: skipped,
  };
}
