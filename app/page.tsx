'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Wallet } from '@wallet-standard/base';
import { Report } from '@/components/Report';
import { WalletPicker } from '@/components/WalletPicker';
import { isSolanaAddress } from '@/lib/base58';
import { signAndDownload, signError } from '@/lib/export';
import { CURRENCIES, short } from '@/lib/format';
import { ALL_TIME, summarise } from '@/lib/tax';
import { buildReport, loadWallet, type Loaded, type Progress, type Report as ReportData } from '@/lib/report';
import { useSolanaWallets } from '@/lib/wallet';

// A public Solana wallet with a few months of ordinary trading, so anyone can try the app without their own address.
const SAMPLE = process.env.NEXT_PUBLIC_SAMPLE_WALLET || 'HKWsQL1VTaTyZjWFZrty2EPJiWzXekYRrjt8nbuqcnMV';

type View =
  | { name: 'home' }
  | { name: 'loading'; address: string }
  | { name: 'report'; report: ReportData }
  | { name: 'empty'; address: string };

export default function Home() {
  const [view, setView] = useState<View>({ name: 'home' });
  const [currency, setCurrency] = useState('inr');
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [sales, setSales] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const loadedRef = useRef<Loaded | null>(null);
  const runRef = useRef(0);
  const { wallets, connected, connect, disconnect, signMessage } = useSolanaWallets();

  const open = useCallback(async (address: string, cur: string) => {
    const run = ++runRef.current;
    setError(null); setProgress([]); setSales(new Set()); setNil({});
    setView({ name: 'loading', address });
    try {
      const loaded = await loadWallet(address, (p) => { if (run === runRef.current) setProgress((x) => [...x, p]); });
      if (run !== runRef.current) return;
      loadedRef.current = loaded;
      const hasBalance = loaded.chain && [...loaded.chain.values()].some((v) => v > 0);
      if (!loaded.events.length && !hasBalance) { setView({ name: 'empty', address }); return; }
      const report = await buildReport(loaded, cur, new Set());
      if (run !== runRef.current) return;
      setView({ name: 'report', report });
      const url = new URL(window.location.href);
      url.searchParams.set('wallet', address);
      window.history.replaceState(null, '', url);
    } catch (e) {
      if (run !== runRef.current) return;
      setView({ name: 'home' });
      setError(e instanceof Error ? e.message : 'Could not read that wallet. Try again.');
    }
  }, []);

  const rebuild = useCallback(async (cur: string, nextSales: Set<string>) => {
    const loaded = loadedRef.current;
    if (!loaded) return;
    const run = ++runRef.current;
    try {
      const report = await buildReport(loaded, cur, nextSales);
      if (run === runRef.current) setView({ name: 'report', report });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rebuild the report.');
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const cur = q.get('currency');
    const c = cur && CURRENCIES.some((x) => x.code === cur) ? cur : 'inr';
    setCurrency(c);
    const w = q.get('wallet');
    if (w && isSolanaAddress(w)) { setInput(w); void open(w, c); }
  }, [open]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const a = input.trim();
    if (!isSolanaAddress(a)) { setError('That does not look like a Solana wallet address. It is 32 to 44 letters and numbers.'); return; }
    void open(a, currency);
  };

  const changeCurrency = (c: string) => {
    setCurrency(c);
    if (view.name === 'report') void rebuild(c, sales);
  };

  const toggleSale = (id: string) => {
    const next = new Set(sales);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSales(next);
    void rebuild(currency, next);
  };

  const pick = async (w: Wallet) => {
    setPickError(null);
    try {
      const address = await connect(w);
      setPicker(false);
      const showing = view.name === 'report' ? view.report.loaded.address : null;
      if (showing !== address) { setInput(address); void open(address, currency); }
    } catch {
      setPickError('The wallet did not connect. Try again.');
    }
  };

  const home = () => {
    runRef.current++;
    loadedRef.current = null;
    setView({ name: 'home' }); setError(null);
    window.history.replaceState(null, '', window.location.pathname);
  };

  const [nil, setNil] = useState<{ busy?: boolean; done?: boolean; error?: string }>({});
  const signNil = async (address: string) => {
    setNil({ busy: true });
    try {
      await signAndDownload({ address, period: ALL_TIME, currency, rows: [], tokens: new Map(), summary: summarise([], ALL_TIME), signMessage, fileBase: `bahi-${address.slice(0, 4)}-${address.slice(-4)}-nil` });
      setNil({ done: true });
    } catch (e) { setNil({ error: signError(e) }); }
  };

  const last = progress[progress.length - 1];

  return (
    <>
      <div className="cover">
        <div className="wrap bar">
          <a className="brand" href="/" onClick={(e) => { e.preventDefault(); home(); }} aria-label="Bahi, home">
            <span className="hi" aria-hidden>बही</span><span className="en">Bahi</span>
          </a>
          <label className="sr" htmlFor="cur">Currency</label>
          <select id="cur" value={currency} onChange={(e) => changeCurrency(e.target.value)} data-testid="currency">
            {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code.toUpperCase()} · {c.name}</option>)}
          </select>
          {connected ? (
            <button className="ghost" onClick={() => void disconnect()} title="Disconnect" data-testid="connected">{short(connected.account.address)} · Disconnect</button>
          ) : (
            <button className="ghost" onClick={() => { setPickError(null); setPicker(true); }} data-testid="connect">Connect wallet</button>
          )}
        </div>
      </div>

      {view.name === 'home' ? (
        <main className="wrap">
          <div className="hero">
            <div>
              <h1>What did your wallet <em>really</em> make? In rupees.</h1>
              <p className="lede">Bahi reads a Solana wallet and prices every swap at the hour it happened, in your own currency. You get one honest number, the list behind it, and a worksheet for India&rsquo;s crypto tax that you can hand to your accountant.</p>
              <form className="page ruled ask" style={{ marginTop: 26 }} onSubmit={submit}>
                <label htmlFor="addr">Solana wallet address</label>
                <div className="field">
                  <input id="addr" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Paste an address" autoComplete="off" spellCheck={false} autoCapitalize="off" data-testid="address" />
                  <button className="btn" type="submit" data-testid="open">Open the books</button>
                </div>
                <div className="or">
                  <span>or</span>
                  <button type="button" className="btn line small" onClick={() => { setPickError(null); setPicker(true); }}>Connect wallet</button>
                  {SAMPLE ? <button type="button" className="link" onClick={() => { setInput(SAMPLE); void open(SAMPLE, currency); }} data-testid="sample">See a sample wallet</button> : null}
                </div>
                {error ? <p className="err" role="alert">{error}</p> : null}
              </form>
              <p className="muted" style={{ fontSize: 14, marginTop: 12 }}>Read-only. Nothing is stored. Reading a wallet never needs a signature.</p>
            </div>
            <ol className="steps" aria-label="How it works">
              <li><span><b>It reads the wallet.</b><span>Swaps and transfers come from CoinGecko&rsquo;s wallet data for Solana. Live balances come straight from the chain.</span></span></li>
              <li><span><b>It prices each one when it happened.</b><span>The value of every swap at that moment, turned into your currency at that hour&rsquo;s rate. Not today&rsquo;s price.</span></span></li>
              <li><span><b>It keeps the books.</b><span>First bought, first sold. What you made on sales, and what is still on paper.</span></span></li>
              <li><span><b>It fills the tax worksheet.</b><span>Gains, the flat 30% and cess, and a row-by-row export in the layout of Schedule VDA. An estimate to check, not advice.</span></span></li>
            </ol>
          </div>
          <div className="band" />
        </main>
      ) : null}

      {view.name === 'loading' ? (
        <main className="wrap">
          <div className="page ruled loading" aria-live="polite">
            <h2>Reading {short(view.address, 5)}</h2>
            <div className="track"><i style={{ width: `${last ? Math.max(4, Math.round((last.done / last.total) * 100)) : 4}%` }} /></div>
            <ul className="log">{progress.filter((p) => p.done > 0).map((p, i) => <li key={i}>{p.label}</li>)}</ul>
          </div>
        </main>
      ) : null}

      {view.name === 'empty' ? (
        <main className="wrap">
          <div className="page ruled empty" data-testid="empty">
            <h2>A clean page</h2>
            <p>Wallet {short(view.address, 5)} holds nothing and has no swaps or transfers on record since the history begins. There is nothing to report and nothing to pay tax on.</p>
            <p>Bought on an exchange? Coins that never left the exchange are not in this wallet, so they will not show up here.</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 16 }}>
              {connected?.account.address === view.address ? <button className="btn small" onClick={() => void signNil(view.address)} disabled={nil.busy} data-testid="sign">{nil.busy ? 'Waiting for your wallet' : 'Sign a nil statement'}</button> : null}
              <button className="btn line small" onClick={home}>Try another wallet</button>
            </div>
            {connected?.account.address === view.address ? <p style={{ fontSize: 14 }}>A nil statement says this wallet had nothing to report. Signing is free and moves nothing, and anyone can <a href="/verify">check it</a>.</p> : null}
            {nil.done ? <p className="gain" data-testid="signed-ok" style={{ fontSize: 14 }}>Signed. The statement is in your downloads.</p> : null}
            {nil.error ? <p className="err">{nil.error}</p> : null}
          </div>
        </main>
      ) : null}

      {view.name === 'report' ? (
        <>
          {error ? <p className="wrap err" role="alert">{error}</p> : null}
          <Report
            key={view.report.loaded.address + view.report.currency}
            report={view.report}
            sales={sales}
            onToggleSale={toggleSale}
            connectedAddress={connected?.account.address ?? null}
            onConnect={() => { setPickError(null); setPicker(true); }}
            signMessage={signMessage}
          />
        </>
      ) : null}

      <footer className="foot">
        <div className="wrap">
          <p>Prices, wallet trades and exchange rates from <a href="https://www.coingecko.com/en/api?utm_source=bahi&utm_medium=referral" target="_blank" rel="noreferrer">CoinGecko API</a>. Balances read from Solana.</p>
          <p>Bahi gives estimates, not tax, legal or investment advice. Check with a chartered accountant before you file.</p>
          <p className="hide-print">Your address is sent to CoinGecko and a Solana RPC to read public data. Bahi keeps no record of it. <a href="/verify">Check a signed report</a> · <a href="https://github.com/satanrayshe/bahi" target="_blank" rel="noreferrer">Source</a></p>
        </div>
      </footer>

      {picker ? <WalletPicker wallets={wallets} onPick={(w) => void pick(w)} onClose={() => setPicker(false)} error={pickError} /> : null}
    </>
  );
}
