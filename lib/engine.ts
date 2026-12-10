import {
  ANCHORS, NATIVE, SOL,
  type Disposal, type Holding, type LedgerEvent, type LedgerResult, type Leg, type Lot,
  type Movement, type OpeningLot, type RawTrade, type RawTransfer,
} from './types';

export const norm = (mint: string) => (mint === NATIVE ? SOL : mint);
const EPS = 1e-9;
const tiny = (qty: number, ref: number) => Math.abs(qty) <= Math.max(EPS, Math.abs(ref) * 1e-7);

function blockOf(id: string): number {
  const n = Number(id.split('_')[1]);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Turn raw trades and transfers into ledger events.
 * Trades that share a transaction (a routed swap: SOL -> USDC -> X) are netted into one swap,
 * so the pass-through token does not show up as a buy and a sale.
 */
export function buildEvents(trades: RawTrade[], transfers: RawTransfer[]): LedgerEvent[] {
  const events: LedgerEvent[] = [];
  const byTx = new Map<string, RawTrade[]>();
  const seen = new Set<string>();
  for (const t of trades) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (!(t.fa > 0) || !(t.ta > 0)) continue;
    const list = byTx.get(t.tx);
    if (list) list.push(t); else byTx.set(t.tx, [t]);
  }

  const single = (t: RawTrade, n: number): LedgerEvent => {
    const fm = norm(t.fm), tm = norm(t.tm);
    const outUsd = t.fa * t.pf, inUsd = t.ta * t.pt;
    let v = t.vol > 0 ? t.vol : (outUsd + inUsd) / 2;
    if (ANCHORS.has(fm) && outUsd > 0) v = outUsd;
    else if (ANCHORS.has(tm) && inUsd > 0) v = inUsd;
    return {
      id: `${t.id}#${n}`, ts: t.ts, tx: t.tx, block: blockOf(t.id), kind: 'swap',
      outs: [{ mint: fm, qty: t.fa, usd: v }], ins: [{ mint: tm, qty: t.ta, usd: v }],
    };
  };

  for (const [tx, list] of byTx) {
    if (list.length === 1) { events.push(single(list[0], 0)); continue; }
    const net = new Map<string, number>();
    const gross = new Map<string, number>();
    const price = new Map<string, number>();
    for (const t of list) {
      const fm = norm(t.fm), tm = norm(t.tm);
      net.set(fm, (net.get(fm) ?? 0) - t.fa);
      net.set(tm, (net.get(tm) ?? 0) + t.ta);
      gross.set(fm, (gross.get(fm) ?? 0) + t.fa);
      gross.set(tm, (gross.get(tm) ?? 0) + t.ta);
      if (t.pf > 0) price.set(fm, t.pf);
      if (t.pt > 0) price.set(tm, t.pt);
    }
    const outs: Leg[] = [], ins: Leg[] = [];
    for (const [mint, d] of net) {
      // A pass-through leg nets to (almost) nothing: allow 0.5% for routing dust.
      if (Math.abs(d) <= (gross.get(mint) ?? 0) * 0.005) continue;
      const usd = Math.abs(d) * (price.get(mint) ?? 0);
      (d < 0 ? outs : ins).push({ mint, qty: Math.abs(d), usd });
    }
    if (!outs.length || !ins.length) {
      list.sort((a, b) => a.id.localeCompare(b.id)).forEach((t, n) => events.push(single(t, n)));
      continue;
    }
    const sum = (l: Leg[]) => l.reduce((s, x) => s + (x.usd ?? 0), 0);
    const outSum = sum(outs), inSum = sum(ins);
    let v = (outSum + inSum) / 2;
    if (outs.every((l) => ANCHORS.has(l.mint)) && outSum > 0) v = outSum;
    else if (ins.every((l) => ANCHORS.has(l.mint)) && inSum > 0) v = inSum;
    else if (!(outSum > 0)) v = inSum;
    else if (!(inSum > 0)) v = outSum;
    const scale = (l: Leg[], s: number) => l.map((x) => ({ ...x, usd: s > 0 ? ((x.usd ?? 0) / s) * v : v / l.length }));
    const first = list[0];
    events.push({
      id: `${first.id}#net`, ts: first.ts, tx, block: blockOf(first.id), kind: 'swap',
      outs: scale(outs, outSum), ins: scale(ins, inSum),
    });
  }

  // Plain transfers, grouped by transaction. A token that comes in and goes straight out nets to nothing.
  // A transaction that sends one token and receives another is an exchange the trade data did not label
  // (a lending deposit, a wrap, a trade on a venue CoinGecko does not track): it is kept as an unpriced swap.
  const seenT = new Set<string>();
  const txGroups = new Map<string, RawTransfer[]>();
  for (const t of transfers) {
    if (seenT.has(t.id) || byTx.has(t.tx) || !(t.amt > 0)) continue;
    seenT.add(t.id);
    const g = txGroups.get(t.tx);
    if (g) g.push(t); else txGroups.set(t.tx, [t]);
  }
  for (const [tx, list] of txGroups) {
    const net = new Map<string, { d: number; gross: number; first: RawTransfer }>();
    for (const t of list) {
      const mint = norm(t.mint);
      const cur = net.get(mint) ?? { d: 0, gross: 0, first: t };
      cur.d += t.dir === 'in' ? t.amt : -t.amt;
      cur.gross += t.amt;
      net.set(mint, cur);
    }
    const outs: (Leg & { first: RawTransfer })[] = [], ins: (Leg & { first: RawTransfer })[] = [];
    for (const [mint, v] of net) {
      if (Math.abs(v.d) <= v.gross * 0.005) continue;
      (v.d < 0 ? outs : ins).push({ mint, qty: Math.abs(v.d), usd: null, first: v.first });
    }
    const first = list[0];
    if (outs.length && ins.length) {
      events.push({
        id: `${first.id}#x`, ts: first.ts, tx, block: blockOf(first.id), kind: 'swap',
        outs: outs.map(({ mint, qty }) => ({ mint, qty, usd: null })), ins: ins.map(({ mint, qty }) => ({ mint, qty, usd: null })),
      });
      continue;
    }
    for (const l of [...outs, ...ins]) {
      const dir = outs.includes(l) ? 'out' : 'in';
      const leg: Leg = { mint: l.mint, qty: l.qty, usd: null };
      events.push({
        id: `${l.first.id}#${dir}`, ts: first.ts, tx, block: blockOf(first.id), kind: dir,
        outs: dir === 'out' ? [leg] : [], ins: dir === 'in' ? [leg] : [], other: l.first.other,
      });
    }
  }

  const rank = { in: 0, swap: 1, out: 2 } as const;
  events.sort((a, b) => a.ts - b.ts || a.block - b.block || rank[a.kind] - rank[b.kind] || a.id.localeCompare(b.id));
  return events;
}

/** Every (mint, time) whose USD price the ledger needs from outside: plain transfers in and out. */
export function priceNeeds(events: LedgerEvent[]): { mint: string; ts: number }[] {
  const out: { mint: string; ts: number }[] = [];
  for (const e of events) {
    for (const l of [...e.ins, ...e.outs]) if (e.kind !== 'swap' || l.usd == null) out.push({ mint: l.mint, ts: e.ts });
  }
  return out;
}

/**
 * Work out what the wallet must have held before the first event we can see.
 * A sale of more than the ledger holds means the rest was bought earlier, and a chain balance
 * above the ledger's means the same. Both become an "opening" lot.
 */
export function findOpenings(
  events: LedgerEvent[],
  chain: Map<string, number> | null,
): { openings: { mint: string; qty: number; ts: number; seen: number | null }[]; unexplained: { mint: string; qty: number }[] } {
  const bal = new Map<string, number>();
  const low = new Map<string, number>();
  const firstTs = new Map<string, number>();
  const gross = new Map<string, number>();
  for (const e of events) {
    for (const l of [...e.ins, ...e.outs]) gross.set(l.mint, (gross.get(l.mint) ?? 0) + l.qty);
    for (const l of e.ins) {
      bal.set(l.mint, (bal.get(l.mint) ?? 0) + l.qty);
      if (!firstTs.has(l.mint)) firstTs.set(l.mint, e.ts);
    }
    for (const l of e.outs) {
      const b = (bal.get(l.mint) ?? 0) - l.qty;
      bal.set(l.mint, b);
      if (b < (low.get(l.mint) ?? 0)) low.set(l.mint, b);
      if (!firstTs.has(l.mint)) firstTs.set(l.mint, e.ts);
    }
  }
  const t0 = events.length ? events[0].ts : Math.floor(Date.now() / 1000);
  const openings: { mint: string; qty: number; ts: number; seen: number | null }[] = [];
  const unexplained: { mint: string; qty: number }[] = [];
  const mints = new Set([...bal.keys(), ...(chain ? chain.keys() : [])]);
  for (const mint of mints) {
    // Ignore differences that are only floating-point dust against the volume that moved.
    const dust = Math.max(EPS, (gross.get(mint) ?? 0) * 1e-6);
    const deficit = -(low.get(mint) ?? 0);
    let opening = deficit > dust ? deficit : 0;
    const end = (bal.get(mint) ?? 0) + opening;
    if (chain) {
      const real = chain.get(mint) ?? 0;
      const diff = real - end;
      const ref = Math.max(real, end);
      if (diff > ref * 0.002 && diff > dust) opening += diff;
      else if (diff < -ref * 0.002 && -diff > dust) unexplained.push({ mint, qty: -diff });
    }
    if (opening > dust) openings.push({ mint, qty: opening, ts: t0, seen: firstTs.get(mint) ?? null });
  }
  return { openings, unexplained };
}

export type LedgerOptions = {
  openings: OpeningLot[];
  unexplained: { mint: string; qty: number }[];
  /** USD price of a mint at a time, or null when unknown. Used for plain transfers. */
  priceAt: (mint: string, ts: number) => number | null;
  /** Units of the report currency per US dollar at a time. */
  fx: (ts: number) => number;
  /** Ids of outgoing transfers the user says were a sale, a payment or a gift. */
  sales: Set<string>;
};

/** First-in, first-out ledger. Returns one gains row per lot consumed by each disposal. */
export function runLedger(events: LedgerEvent[], o: LedgerOptions): LedgerResult {
  const lots = new Map<string, Lot[]>();
  const disposals: Disposal[] = [];
  const movements: Movement[] = [];
  const push = (mint: string, lot: Lot) => {
    const l = lots.get(mint);
    if (l) l.push(lot); else lots.set(mint, [lot]);
  };

  for (const op of o.openings) {
    const usd = op.usd ?? 0;
    push(op.mint, { qty: op.qty, costUsd: usd, costLocal: usd * o.fx(op.ts), ts: op.ts, source: 'opening', unpriced: op.usd == null });
  }

  /** Take qty from the oldest lots. Returns the pieces taken. */
  const take = (mint: string, qty: number): Lot[] => {
    const l = lots.get(mint) ?? [];
    const taken: Lot[] = [];
    let need = qty;
    while (need > EPS && l.length) {
      const lot = l[0];
      if (lot.qty <= need * (1 + 1e-9)) {
        taken.push(lot);
        need -= lot.qty;
        l.shift();
      } else {
        const f = need / lot.qty;
        taken.push({ ...lot, qty: need, costUsd: lot.costUsd * f, costLocal: lot.costLocal * f });
        lot.qty -= need; lot.costUsd *= 1 - f; lot.costLocal *= 1 - f;
        need = 0;
      }
    }
    if (need > EPS && !tiny(need, qty)) {
      // Nothing left to match: treat the rest as bought at an unknown cost.
      taken.push({ qty: need, costUsd: 0, costLocal: 0, ts: 0, source: 'opening', unpriced: true });
    }
    return taken;
  };

  const dispose = (e: LedgerEvent, leg: Leg, usd: number | null, via: 'swap' | 'sale', rough = false) => {
    const rate = o.fx(e.ts);
    const pieces = take(leg.mint, leg.qty);
    pieces.forEach((p, i) => {
      const share = p.qty / leg.qty;
      const proceedsUsd = (usd ?? 0) * share;
      const proceedsLocal = proceedsUsd * rate;
      disposals.push({
        id: `${e.id}:${leg.mint}:${i}`, mint: leg.mint, qty: p.qty,
        acquiredTs: p.ts, source: p.source, disposedTs: e.ts, tx: e.tx, via,
        costUsd: p.costUsd, costLocal: p.costLocal, proceedsUsd, proceedsLocal,
        gainLocal: proceedsLocal - p.costLocal,
        // Flag a row when a figure is an assumption rather than a traded price: an opening balance,
        // a missing price, a transfer-only exchange, or a transfer the holder marked as a sale.
        estimated: rough || p.unpriced || p.source === 'opening' || usd == null || via === 'sale',
      });
    });
  };

  for (const e of events) {
    const rate = o.fx(e.ts);
    if (e.kind === 'swap' && e.outs.some((l) => l.usd == null)) {
      // An exchange seen only as transfers: value it from hourly prices, preferring the SOL or stablecoin side.
      const val = (l: Leg) => { const p = o.priceAt(l.mint, e.ts); return p == null ? null : p * l.qty; };
      const ov = e.outs.map(val), iv = e.ins.map(val);
      const full = (v: (number | null)[]) => v.every((x) => x != null);
      const sum = (v: (number | null)[]) => v.reduce<number>((a, x) => a + (x ?? 0), 0);
      const anchored = (l: Leg[]) => l.every((x) => ANCHORS.has(x.mint));
      const v = full(ov) && anchored(e.outs) ? sum(ov) : full(iv) && anchored(e.ins) ? sum(iv) : full(ov) ? sum(ov) : full(iv) ? sum(iv) : null;
      if (v == null) {
        // No price on either side: carry the cost over to what was received, with no gain or loss.
        let usd = 0, local = 0;
        for (const leg of e.outs) for (const p of take(leg.mint, leg.qty)) { usd += p.costUsd; local += p.costLocal; }
        for (const leg of e.ins) push(leg.mint, { qty: leg.qty, costUsd: usd / e.ins.length, costLocal: local / e.ins.length, ts: e.ts, source: 'received', unpriced: true });
      } else {
        const share = (vals: (number | null)[], i: number) => (full(vals) && sum(vals) > 0 ? (vals[i] as number) / sum(vals) : 1 / vals.length);
        e.outs.forEach((leg, i) => dispose(e, leg, v * share(ov, i), 'swap', true));
        e.ins.forEach((leg, i) => {
          const usd = v * share(iv, i);
          push(leg.mint, { qty: leg.qty, costUsd: usd, costLocal: usd * rate, ts: e.ts, source: 'buy', unpriced: false });
        });
      }
    } else if (e.kind === 'swap') {
      for (const leg of e.outs) dispose(e, leg, leg.usd, 'swap');
      for (const leg of e.ins) {
        const usd = leg.usd ?? 0;
        push(leg.mint, { qty: leg.qty, costUsd: usd, costLocal: usd * rate, ts: e.ts, source: 'buy', unpriced: false });
      }
    } else if (e.kind === 'in') {
      const leg = e.ins[0];
      const p = o.priceAt(leg.mint, e.ts);
      const usd = p == null ? null : p * leg.qty;
      push(leg.mint, { qty: leg.qty, costUsd: usd ?? 0, costLocal: (usd ?? 0) * rate, ts: e.ts, source: 'received', unpriced: usd == null });
      movements.push({ id: e.id, ts: e.ts, tx: e.tx, dir: 'in', mint: leg.mint, qty: leg.qty, usd, local: usd == null ? null : usd * rate, other: e.other ?? '', countedAsSale: false });
    } else {
      const leg = e.outs[0];
      const p = o.priceAt(leg.mint, e.ts);
      const usd = p == null ? null : p * leg.qty;
      const sale = o.sales.has(e.id);
      if (sale) dispose(e, leg, usd, 'sale'); else take(leg.mint, leg.qty);
      movements.push({ id: e.id, ts: e.ts, tx: e.tx, dir: 'out', mint: leg.mint, qty: leg.qty, usd, local: usd == null ? null : usd * rate, other: e.other ?? '', countedAsSale: sale });
    }
  }

  for (const u of o.unexplained) take(u.mint, u.qty);

  const holdings: Holding[] = [];
  for (const [mint, l] of lots) {
    const qty = l.reduce((s, x) => s + x.qty, 0);
    if (!(qty > EPS)) continue;
    holdings.push({
      mint, qty,
      costUsd: l.reduce((s, x) => s + x.costUsd, 0),
      costLocal: l.reduce((s, x) => s + x.costLocal, 0),
      estimated: l.some((x) => x.unpriced || x.source === 'opening'),
    });
  }
  return { disposals, movements, holdings, openings: o.openings, unexplained: o.unexplained };
}
