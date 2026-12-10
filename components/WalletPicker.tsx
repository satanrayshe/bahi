'use client';
import { useEffect } from 'react';
import type { Wallet } from '@wallet-standard/base';

export function WalletPicker({ wallets, onPick, onClose, error }: { wallets: Wallet[]; onPick: (w: Wallet) => void; onClose: () => void; error: string | null }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="veil" onClick={onClose}>
      <div className="page dialog" role="dialog" aria-modal="true" aria-labelledby="wp-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="wp-title">Connect a wallet</h2>
        {wallets.length ? (
          <>
            <p>Bahi only reads your public address. It never asks to move funds.</p>
            <ul className="wl">
              {wallets.map((w) => (
                <li key={w.name}>
                  <button onClick={() => onPick(w)}>
                    {/* Wallet icons are data URIs supplied by the wallet itself. */}
                    {w.icon.startsWith('data:image/') ? <img src={w.icon} alt="" /> : null}
                    <span>{w.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>No Solana wallet was found in this browser. Open this page in a browser with Phantom, Solflare or Backpack, or go back and paste your wallet address instead. Pasting works just as well for reading a report.</p>
        )}
        {error ? <p className="err">{error}</p> : null}
        <button className="btn line small close" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
