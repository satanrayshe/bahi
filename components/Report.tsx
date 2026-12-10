'use client';
import { useMemo, useState } from 'react';
import { day, money, qty, short } from '@/lib/format';
import { download, gainsCsv, signAndDownload, signError } from '@/lib/export';
import type { Report as ReportData } from '@/lib/report';
import { ALL_TIME, INDIA, calendarYear, indiaEstimate, indiaTaxYear, indiaTaxYearOf, summarise, type Period } from '@/lib/tax';
import type { Disposal, TokenInfo } from '@/lib/types';

const IMG_HOSTS = ['https://coin-images.coingecko.com/', 'https://assets.geckoterminal.com/', 'https://assets.coingecko.com/'];

function Token({ mint, tokens }: { mint: string; tokens: Map<string, TokenInfo> }) {
  const t = tokens.get(mint);
  const symbol = t?.symbol || short(mint, 3);
  const ok = t?.image && IMG_HOSTS.some((h) => t.image!.startsWith(h));
  return (
    <span className="tok">
      {ok ? <img src={t!.image!} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="ph" aria-hidden>{symbol.slice(0, 1).toUpperCase()}</span>}
      <span><b>{symbol}</b><small>{t?.name ?? short(mint)}</small></span>
    </span>
  );
}

function periodsFor(currency: string, now: number): Period[] {
  if (currency === 'inr') {
    const y = indiaTaxYearOf(now);
    const a = indiaTaxYear(y), b = indiaTaxYear(y - 1);
    return [{ ...a, label: `Tax year ${a.label}` }, { ...b, label: `FY ${b.label}` }, ALL_TIME];
  }
  const y = new Date(now * 1000).getFullYear();
  return [calendarYear(y), calendarYear(y - 1), ALL_TIME];
}

function Chart({ rows, currency }: { rows: Disposal[]; currency: string }) {
  const months = useMemo(() => {
    const m = new Map<string, { label: string; v: number; t: number }>();
    for (const d of rows) {
      const dt = new Date(d.disposedTs * 1000 + (currency === 'inr' ? 19800000 : 0));
      const key = `${dt.getUTCFullYear()}-${dt.getUTCMonth()}`;
      const cur = m.get(key) ?? { label: dt.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), v: 0, t: Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1) };
      cur.v += d.gainLocal;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => a.t - b.t);
  }, [rows, currency]);
  if (!months.length) return <p className="muted" style={{ fontSize: 14 }}>Nothing was sold or swapped in this period.</p>;
  const up = Math.max(0, ...months.map((x) => x.v)), down = Math.max(0, ...months.map((x) => -x.v));
  const span = up + down || 1;
  const zero = (up / span) * 100;
  return (
    <div className="chart" role="img" aria-label={`Gain or loss by month: ${months.map((x) => `${x.label} ${money(x.v, currency, { sign: true })}`).join(', ')}`}>
      {months.map((x) => (
        <div className="m" key={x.t} title={`${x.label}: ${money(x.v, currency, { sign: true })}`}>
          <div className="bars">
            <span className="zero" style={{ top: `${zero}%` }} />
            <i style={x.v >= 0
              ? { bottom: `${100 - zero}%`, height: `${(x.v / span) * 100}%`, background: 'var(--gain)' }
              : { top: `${zero}%`, height: `${(-x.v / span) * 100}%`, background: 'var(--loss)' }} />
          </div>
          <div className="lab">{x.label}</div>
        </div>
      ))}
    </div>
  );
}

type Props = {
  report: ReportData;
  sales: Set<string>;
  onToggleSale: (id: string) => void;
  connectedAddress: string | null;
  onConnect: () => void;
  signMessage: (m: Uint8Array) => Promise<Uint8Array>;
};

export function Report({ report, sales, onToggleSale, connectedAddress, onConnect, signMessage }: Props) {
  const { currency, ledger, tokens, loaded } = report;
  const periods = useMemo(() => periodsFor(currency, loaded.loadedAt), [currency, loaded.loadedAt]);
  const [periodKey, setPeriodKey] = useState(periods[0].key);
  const period = periods.find((p) => p.key === periodKey) ?? periods[0];
  const [showAll, setShowAll] = useState(false);
  const [showAllMoves, setShowAllMoves] = useState(false);
  const [signState, setSignState] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});

  const rows = useMemo(
    () => ledger.disposals.filter((d) => d.disposedTs >= period.from && d.disposedTs < period.to).sort((a, b) => b.disposedTs - a.disposedTs),
    [ledger, period],
  );
  const sum = useMemo(() => summarise(ledger.disposals, period), [ledger, period]);
  const india = currency === 'inr' && period.key !== 'all' ? indiaEstimate(sum) : null;
  const m = (v: number, o?: { sign?: boolean }) => money(v, currency, o);
  const cls = (v: number) => (v > 0.005 ? 'gain' : v < -0.005 ? 'loss' : '');
  const moves = useMemo(() => [...ledger.movements].sort((a, b) => b.ts - a.ts), [ledger]);
  // Worthless leftovers and spam tokens also sit in a wallet from before: only count openings that carry a cost.
  const openingCount = ledger.openings.filter((o) => (o.usd ?? 0) >= 1).length;
  const isOwner = connectedAddress === loaded.address;
  const fileBase = `bahi-${loaded.address.slice(0, 4)}-${loaded.address.slice(-4)}-${period.key}`;

  const exportCsv = () => download(`${fileBase}.csv`, gainsCsv([...rows].reverse(), tokens, currency), 'text/csv;charset=utf-8');

  const sign = async () => {
    setSignState({ busy: true });
    try {
      await signAndDownload({ address: loaded.address, period, currency, rows: [...rows].reverse(), tokens, summary: sum, signMessage, fileBase });
      setSignState({ done: true });
    } catch (e) {
      setSignState({ error: signError(e) });
    }
  };

  return (
    <main className="report wrap">
      <div className="top">
        <div>
          <p className="who" title={loaded.address}>Wallet {short(loaded.address, 5)}</p>
          <h1>{period.key === 'all' ? 'Everything on record' : period.label}</h1>
        </div>
        <div className="seg no-print" role="group" aria-label="Period">
          {periods.map((p) => (
            <button key={p.key} aria-pressed={p.key === period.key} onClick={() => { setPeriodKey(p.key); setShowAll(false); }}>{p.label}</button>
          ))}
        </div>
      </div>

      <section className="page ruled" style={{ marginTop: 18 }}>
        <div className="figs">
          <div className="fig">
            <div className="k">Made or lost on closed trades</div>
            <div className={`v ${cls(sum.net)}`} data-testid="realised">{m(sum.net, { sign: true })}</div>
            <div className="s">{sum.rows ? `${sum.rows} ${sum.rows === 1 ? 'row' : 'rows'}: ${m(sum.gains)} of gains, ${m(sum.losses)} of losses` : 'No sales in this period'}</div>
          </div>
          <div className="fig">
            <div className="k">On paper, still held</div>
            <div className={`v ${cls(report.unrealised)}`} data-testid="unrealised">{m(report.unrealised, { sign: true })}</div>
            <div className="s">against what it cost you</div>
          </div>
          <div className="fig">
            <div className="k">Wallet value now</div>
            <div className="v" data-testid="value">{m(report.valueNow)}</div>
            <div className="s">{report.holdings.length} {report.holdings.length === 1 ? 'asset' : 'assets'} with a market price</div>
          </div>
        </div>
        <p className="says">
          Every figure is in {currency.toUpperCase()} at the exchange rate of the hour it happened, not today&rsquo;s rate.
          {' '}<span className="muted">Prices, trades and rates: <a href="https://www.coingecko.com/en/api?utm_source=bahi&utm_medium=referral" target="_blank" rel="noreferrer">CoinGecko API</a>. Balances: Solana.</span>
        </p>
      </section>

      {loaded.truncated ? (
        <p className="note"><b>This wallet is very busy.</b> Some months had more activity than Bahi reads in one go, so older rows in those months are missing and the totals are incomplete.</p>
      ) : null}
      {openingCount ? (
        <p className="note">
          <b>{openingCount} {openingCount === 1 ? 'asset was' : 'assets were'} already in the wallet before the history begins</b>{loaded.firstTs ? ` (${day(loaded.firstTs, currency)})` : ''}.
          {' '}Their cost is taken as the market price on that day, and rows that rest on it are marked <span className="chip" style={{ marginLeft: 0 }}>est.</span> If you know what you paid, use that figure instead when you file.
        </p>
      ) : null}

      <section className="sec">
        <header>
          <h2>Month by month</h2>
          <p>Gain or loss on sales, by the month you sold.</p>
        </header>
        <div className="page" style={{ padding: '14px 18px 12px' }}>
          <Chart rows={rows} currency={currency} />
        </div>
      </section>

      {india ? (
        <section className="sec" id="india">
          <header>
            <h2>India tax worksheet</h2>
            <p>{period.label}, {day(period.from, 'inr')} to {day(period.to - 1, 'inr')}. An estimate, not tax advice.</p>
          </header>
          {sum.net < 0 && india.total > 0 ? (
            <p className="note" style={{ marginBottom: 12 }} data-testid="lost-but-taxed"><b>You lost money overall, and tax is still due.</b> The sales that made a gain are taxed on their own. The sales that lost {m(india.lossesIgnored)} do not reduce them.</p>
          ) : null}
          <div className="page ruled sheet">
            <div className="calc">
              <div className="line"><span>Consideration received<small>market value of what you got for each sale or swap</small></span><span className="num">{m(sum.proceeds)}</span></div>
              <div className="line"><span>Cost of acquisition<small>first bought, first sold</small></span><span className="num">{m(sum.cost)}</span></div>
              <div className="line"><span>Gains on transfers that made a gain<small>this is the taxable income</small></span><span className="num" data-testid="taxable">{m(india.taxable)}</span></div>
              <div className="line"><span>Losses on transfers that made a loss<small>entered as nil: not set off, not carried forward</small></span><span className="num">{m(india.lossesIgnored)}</span></div>
              <div className="line"><span>Tax at {INDIA.rate * 100}% of gains</span><span className="num">{m(india.tax)}</span></div>
              <div className="line"><span>Health and education cess at {INDIA.cess * 100}%</span><span className="num">{m(india.cess)}</span></div>
              <div className="line total"><span>Estimated tax<small style={{ fontWeight: 400 }}>before any surcharge</small></span><span className="num" data-testid="tax">{m(india.total)}</span></div>
              <div className="line" style={{ marginTop: 10, borderBottom: 0 }}><span>{INDIA.tds * 100}% TDS on consideration, for reference<small>Bahi cannot see whether TDS was deducted on your trades. On a DEX it usually is not.</small></span><span className="num">{m(india.tdsOnConsideration)}</span></div>
            </div>
            <div className="why">
              <b style={{ color: 'var(--ink)' }}>How this is worked out</b>
              <ul>
                <li>Gains on transfers of virtual digital assets are taxed at a flat 30%, plus applicable surcharge and 4% cess.</li>
                <li>Only the cost of acquisition is deducted. Network fees and other expenses are not.</li>
                <li>A loss on one transfer is not set off against a gain on another, or against other income, and is not carried forward.</li>
                <li>A swap counts as a transfer. It is valued at the market value of what you received at that moment. No official method is prescribed, so this is the method Bahi uses.</li>
                <li>Cost uses first in, first out. The law does not prescribe a method.</li>
                <li>Income up to 31 Mar 2026 is reported under the Income-tax Act, 1961 (AY 2026-27). From 1 Apr 2026 the Income-tax Act, 2025 applies (Tax Year 2026-27).</li>
                <li>The export follows the layout of Schedule VDA in the AY 2026-27 return, one row per transfer. Forms for Tax Year 2026-27 are not yet notified.</li>
              </ul>
              <p style={{ marginTop: 10 }}>Check the result with a chartered accountant before you file.</p>
            </div>
          </div>
        </section>
      ) : null}

      <section className="sec" id="gains">
        <header>
          <h2>Sales and swaps</h2>
          <p>{rows.length} {rows.length === 1 ? 'row' : 'rows'}. One row for each lot you gave up.</p>
          <div className="act no-print">
            <button className="btn small" onClick={exportCsv} disabled={!rows.length} data-testid="export">{currency === 'inr' ? 'Export Schedule VDA rows (CSV)' : 'Export CSV'}</button>
            <button className="btn line small" onClick={() => window.print()}>Print or save PDF</button>
          </div>
        </header>
        {rows.length ? (
          <div className="page scroll">
            <table className="tbl">
              <thead><tr><th>Asset</th><th className="r hide-s">Quantity</th><th className="hide-s">Bought</th><th>Sold</th><th className="r hide-s">Cost</th><th className="r hide-s">Received</th><th className="r">Gain or loss</th></tr></thead>
              <tbody>
                {(showAll ? rows : rows.slice(0, 12)).map((d) => (
                  <tr key={d.id}>
                    <td><Token mint={d.mint} tokens={tokens} /></td>
                    <td className="r num hide-s">{qty(d.qty)}</td>
                    <td className="hide-s">{d.source === 'opening' ? `Before ${day(d.acquiredTs || loaded.firstTs || 0, currency)}` : day(d.acquiredTs, currency)}</td>
                    <td>{day(d.disposedTs, currency)}</td>
                    <td className="r num hide-s">{m(d.costLocal)}</td>
                    <td className="r num hide-s">{m(d.proceedsLocal)}</td>
                    <td className={`r num ${cls(d.gainLocal)}`}>{m(d.gainLocal, { sign: true })}{d.estimated ? <span className="chip" title="Rests on an estimated cost or value">est.</span> : null}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td>Total</td><td className="hide-s" /><td className="hide-s" /><td /><td className="r num hide-s">{m(sum.cost)}</td><td className="r num hide-s">{m(sum.proceeds)}</td><td className={`r num ${cls(sum.net)}`}>{m(sum.net, { sign: true })}</td></tr></tfoot>
            </table>
          </div>
        ) : <div className="page" style={{ padding: 18 }}><p className="muted">No sales or swaps in this period.</p></div>}
        {rows.length > 12 && !showAll ? <button className="btn line small more no-print" onClick={() => setShowAll(true)}>Show all {rows.length} rows</button> : null}

        <div className="no-print" style={{ marginTop: 16 }}>
          {isOwner ? (
            <>
              <button className="btn small" onClick={sign} disabled={signState.busy} data-testid="sign">{signState.busy ? 'Waiting for your wallet' : 'Sign this report with your wallet'}</button>
              <p className="signed muted">Signing is free and moves nothing. It proves the report belongs to the holder of this wallet, so an accountant can <a href="/verify">check it</a>.</p>
            </>
          ) : (
            <p className="signed muted">Is this your wallet? <button className="link" onClick={onConnect}>Connect it</button> to sign the report, so anyone you send it to can <a href="/verify">check</a> that it is yours and unedited.</p>
          )}
          {signState.done ? <p className="signed gain" data-testid="signed-ok">Signed. The CSV and its signed statement are in your downloads.</p> : null}
          {signState.error ? <p className="err">{signState.error}</p> : null}
        </div>
      </section>

      <section className="sec" id="holdings">
        <header><h2>What you hold</h2><p>Live balances from Solana, priced now.</p></header>
        {report.holdings.length ? (
          <div className="page scroll">
            <table className="tbl">
              <thead><tr><th>Asset</th><th className="r">Quantity</th><th className="r hide-s">Cost</th><th className="r">Value now</th><th className="r">On paper</th></tr></thead>
              <tbody>
                {report.holdings.map((h) => (
                  <tr key={h.mint}>
                    <td><Token mint={h.mint} tokens={tokens} /></td>
                    <td className="r num">{qty(h.qty)}</td>
                    <td className="r num hide-s">{m(h.costLocal)}{h.estimated ? <span className="chip">est.</span> : null}</td>
                    <td className="r num">{m(h.valueLocal ?? 0)}</td>
                    <td className={`r num ${cls(h.unrealised ?? 0)}`}>{m(h.unrealised ?? 0, { sign: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div className="page" style={{ padding: 18 }}><p className="muted">Nothing with a market price is in the wallet right now.</p></div>}
        {report.unpricedHoldings ? <p className="muted" style={{ fontSize: 14, marginTop: 8 }}>{report.unpricedHoldings} more {report.unpricedHoldings === 1 ? 'token has' : 'tokens have'} no market price and {report.unpricedHoldings === 1 ? 'is' : 'are'} left out.</p> : null}
      </section>

      {moves.length ? (
        <section className="sec" id="moves">
          <header>
            <h2>Money in and out</h2>
            <p>Plain transfers. Moving coins between your own wallets is not a sale, so these are not counted unless you say so.</p>
          </header>
          <div className="page scroll">
            <table className="tbl">
              <thead><tr><th>Asset</th><th>Date</th><th className="r">Quantity</th><th className="r hide-s">Value then</th><th>What was it?</th></tr></thead>
              <tbody>
                {(showAllMoves ? moves : moves.slice(0, 8)).map((x) => (
                  <tr key={x.id}>
                    <td><Token mint={x.mint} tokens={tokens} /></td>
                    <td>{day(x.ts, currency)}</td>
                    <td className="r num">{x.dir === 'in' ? '+' : '−'}{qty(x.qty)}</td>
                    <td className="r num hide-s">{x.local == null ? 'no price' : m(x.local)}</td>
                    <td>
                      {x.dir === 'in' ? <span className="muted">Received. Cost taken as its value then.</span> : (
                        <label className="check">
                          <input type="checkbox" checked={sales.has(x.id)} onChange={() => onToggleSale(x.id)} disabled={x.usd == null} />
                          <span>{x.usd == null ? 'No price to value it' : 'Count as a sale, payment or gift'}</span>
                        </label>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {moves.length > 8 && !showAllMoves ? <button className="btn line small more no-print" onClick={() => setShowAllMoves(true)}>Show all {moves.length} transfers</button> : null}
        </section>
      ) : null}

      <section className="sec">
        <header><h2>What Bahi read</h2></header>
        <p className="muted" style={{ fontSize: 14.5, maxWidth: '75ch' }}>
          {loaded.trades} {loaded.trades === 1 ? 'swap' : 'swaps'} and {loaded.transfers} {loaded.transfers === 1 ? 'transfer' : 'transfers'} since {day(loaded.from, currency)}, from CoinGecko&rsquo;s wallet data for Solana.
          {loaded.firstTs ? ` The first one on record is from ${day(loaded.firstTs, currency)}.` : ''}
          {loaded.chain ? ` Balances were checked against Solana at slot ${loaded.slot?.toLocaleString('en-US')}.` : ' Live balances could not be reconciled, so holdings come from the trade history alone.'}
          {ledger.unexplained.length ? ` ${ledger.unexplained.length} ${ledger.unexplained.length === 1 ? 'balance is' : 'balances are'} lower on chain than the history explains (network fees, account rent, or activity outside trades and transfers); the report follows the chain.` : ''}
          {' '}Native SOL movements under 0.01 SOL are treated as fees and left out.
          {sum.rows ? <> <span data-testid="est" data-est={`${sum.estimatedRows}/${sum.rows}`}>{sum.estimatedRows} of the {sum.rows} rows in this period rest on an estimated cost or value.</span></> : null}
        </p>
      </section>
    </main>
  );
}
