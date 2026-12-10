import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEvents, findOpenings, runLedger } from '../lib/engine';
import { indiaEstimate, indiaTaxYear, indiaTaxYearOf, summarise } from '../lib/tax';
import { NATIVE, SOL, USDC, type RawTrade, type RawTransfer } from '../lib/types';

const X = 'TokenX1111111111111111111111111111111111111';
const Y = 'TokenY1111111111111111111111111111111111111';
let n = 0;
const trade = (ts: number, tx: string, fm: string, fa: number, pf: number, tm: string, ta: number, pt: number): RawTrade =>
  ({ id: `solana_${ts}_${tx}_${n++}_${ts}`, ts, tx, fm, tm, fa, ta, pf, pt, vol: fa * pf });
const xfer = (ts: number, tx: string, dir: 'in' | 'out', mint: string, amt: number): RawTransfer =>
  ({ id: `solana_${ts}_${tx}_${n++}_-1_${dir}`, ts, tx, dir, mint, amt, other: 'Other' });
const run = (trades: RawTrade[], transfers: RawTransfer[], o: { fx?: (t: number) => number; price?: number | null; sales?: string[]; chain?: Map<string, number> } = {}) => {
  const events = buildEvents(trades, transfers);
  const { openings, unexplained } = findOpenings(events, o.chain ?? null);
  const price = o.price === undefined ? 10 : o.price;
  return runLedger(events, {
    openings: openings.map((x) => ({ mint: x.mint, qty: x.qty, ts: x.ts, usd: price == null ? null : price * x.qty })),
    unexplained, priceAt: () => price, fx: o.fx ?? (() => 1), sales: new Set(o.sales ?? []),
  });
};

test('buy then sell: gain is proceeds minus cost, first in first out', () => {
  const r = run([
    trade(100, 'a', USDC, 100, 1, X, 10, 10),
    trade(200, 'b', USDC, 300, 1, X, 10, 30),
    trade(300, 'c', X, 15, 40, USDC, 600, 1),
  ], []);
  const x = r.disposals.filter((d) => d.mint === X);
  assert.equal(x.length, 2);
  assert.equal(x[0].qty, 10); assert.equal(x[0].costLocal, 100); assert.equal(x[0].proceedsLocal, 400);
  assert.equal(x[1].qty, 5); assert.equal(x[1].costLocal, 150); assert.equal(x[1].proceedsLocal, 200);
  const h = r.holdings.find((d) => d.mint === X)!;
  assert.equal(h.qty, 5); assert.equal(h.costLocal, 150);
});

test('cost and proceeds are converted at the rate on their own day', () => {
  const r = run([
    trade(100, 'a', USDC, 100, 1, X, 10, 10),
    trade(300, 'c', X, 10, 10, USDC, 100, 1),
  ], [], { fx: (t) => (t < 200 ? 80 : 90) });
  const d = r.disposals.find((x) => x.mint === X)!;
  assert.equal(d.costLocal, 8000); assert.equal(d.proceedsLocal, 9000); assert.equal(d.gainLocal, 1000);
});

test('a routed swap in one transaction is one swap, not two', () => {
  const events = buildEvents([
    trade(100, 'r', SOL, 1, 100, USDC, 100, 1),
    trade(100, 'r', USDC, 100, 1, X, 50, 2),
  ], []);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].outs.map((l) => [l.mint, l.qty, l.usd]), [[SOL, 1, 100]]);
  assert.deepEqual(events[0].ins.map((l) => [l.mint, l.qty, l.usd]), [[X, 50, 100]]);
});

test('native SOL and wrapped SOL are one asset', () => {
  const r = run([trade(200, 'b', SOL, 1, 100, X, 10, 10)], [xfer(100, 'a', 'in', NATIVE, 1)], { price: 90 });
  const d = r.disposals[0];
  assert.equal(d.mint, SOL); assert.equal(d.costLocal, 90); assert.equal(d.proceedsLocal, 100); assert.equal(d.source, 'received');
});

test('a transfer out is not a sale unless the user says so', () => {
  const trades = [trade(100, 'a', USDC, 100, 1, X, 10, 10)];
  const out = xfer(200, 'b', 'out', X, 4);
  const moved = run(trades, [out], { price: 25 });
  assert.equal(moved.disposals.filter((d) => d.mint === X).length, 0);
  assert.equal(moved.holdings.find((h) => h.mint === X)!.qty, 6);
  const sold = run(trades, [out], { price: 25, sales: [out.id + '#out'] });
  const d = sold.disposals.find((x) => x.mint === X)!;
  assert.equal(d.via, 'sale'); assert.equal(d.costLocal, 40); assert.equal(d.proceedsLocal, 100);
});

test('selling more than was bought creates an opening lot', () => {
  const r = run([trade(100, 'a', X, 10, 30, USDC, 300, 1)], [], { price: 10 });
  const d = r.disposals.find((x) => x.mint === X)!;
  assert.equal(d.source, 'opening'); assert.equal(d.costLocal, 100); assert.equal(d.gainLocal, 200); assert.equal(d.estimated, true);
});

test('chain balances add what was held before and drop what left unseen', () => {
  const r = run([trade(100, 'a', USDC, 100, 1, X, 10, 10)], [], { chain: new Map([[X, 7], [Y, 3], [USDC, 0]]) });
  assert.equal(r.holdings.find((h) => h.mint === X)!.qty, 7);
  assert.equal(r.holdings.find((h) => h.mint === Y)!.qty, 3);
  assert.deepEqual(r.unexplained.map((u) => [u.mint, u.qty]), [[X, 3]]);
});

test('India worksheet: losses are not set off against gains', () => {
  const r = run([
    trade(100, 'a', USDC, 200, 1, X, 10, 20),
    trade(110, 'b', USDC, 200, 1, Y, 10, 20),
    trade(200, 'c', X, 10, 50, USDC, 500, 1),
    trade(210, 'd', Y, 10, 5, USDC, 50, 1),
  ], [], { chain: undefined });
  const s = summarise(r.disposals.filter((d) => d.mint !== USDC), { key: 'all', label: '', from: 0, to: 1e12 });
  assert.equal(s.net, 150); assert.equal(s.gains, 300); assert.equal(s.losses, 150);
  const e = indiaEstimate(s);
  assert.equal(e.taxable, 300); assert.equal(e.tax, 90); assert.ok(Math.abs(e.cess - 3.6) < 1e-9); assert.ok(Math.abs(e.total - 93.6) < 1e-9);
  assert.ok(Math.abs(e.tdsOnConsideration - 5.5) < 1e-9);
});

test('Indian tax year runs 1 April to 31 March on India time', () => {
  const p = indiaTaxYear(2026);
  assert.equal(p.label, '2026-27');
  assert.equal(new Date(p.from * 1000).toISOString(), '2026-03-31T18:30:00.000Z');
  assert.equal(indiaTaxYearOf(Date.UTC(2026, 2, 31, 18, 29) / 1000), 2025);
  assert.equal(indiaTaxYearOf(Date.UTC(2026, 2, 31, 18, 30) / 1000), 2026);
});

test('a token that comes in and leaves in one transaction nets to nothing', () => {
  const events = buildEvents([], [xfer(100, 'p', 'in', X, 5), xfer(100, 'p', 'out', X, 5)]);
  assert.equal(events.length, 0);
});

test('transfers that swap one token for another in one transaction are valued from prices', () => {
  const r = run([trade(50, 'a', USDC, 100, 1, X, 10, 10)], [xfer(100, 'p', 'out', X, 10), xfer(100, 'p', 'in', Y, 4)], { price: 30 });
  const d = r.disposals.find((x) => x.mint === X)!;
  assert.equal(d.proceedsLocal, 300); assert.equal(d.costLocal, 100); assert.equal(d.estimated, true);
  assert.equal(r.holdings.find((h) => h.mint === Y)!.costLocal, 300);
  assert.equal(r.movements.length, 0);
});

test('an exchange with no price on either side carries the cost over', () => {
  const r = run([trade(50, 'a', USDC, 100, 1, X, 10, 10)], [xfer(100, 'p', 'out', X, 10), xfer(100, 'p', 'in', Y, 4)], { price: null });
  assert.equal(r.disposals.filter((x) => x.mint === X).length, 0);
  assert.equal(r.holdings.find((h) => h.mint === Y)!.costLocal, 100);
});
