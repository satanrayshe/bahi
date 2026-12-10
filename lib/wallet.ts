'use client';
import { useCallback, useEffect, useState } from 'react';
import { getWallets } from '@wallet-standard/app';
import type { Wallet, WalletAccount } from '@wallet-standard/base';

type ConnectFeature = { connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }> };
type DisconnectFeature = { disconnect: () => Promise<void> };
type SignMessageFeature = { signMessage: (...inputs: { account: WalletAccount; message: Uint8Array }[]) => Promise<readonly { signature: Uint8Array }[]> };

const isSolana = (w: Wallet) => w.chains.some((c) => c.startsWith('solana:')) && 'standard:connect' in w.features;

export type Connected = { wallet: Wallet; account: WalletAccount };

/** Solana wallets found in the browser through the Wallet Standard (Phantom, Solflare, Backpack and others). */
export function useSolanaWallets() {
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [connected, setConnected] = useState<Connected | null>(null);

  useEffect(() => {
    const api = getWallets();
    const refresh = () => setWallets(api.get().filter(isSolana));
    refresh();
    const off1 = api.on('register', refresh);
    const off2 = api.on('unregister', refresh);
    return () => { off1(); off2(); };
  }, []);

  const connect = useCallback(async (wallet: Wallet) => {
    const { accounts } = await (wallet.features['standard:connect'] as ConnectFeature).connect();
    const account = accounts[0] ?? wallet.accounts[0];
    if (!account) throw new Error('The wallet did not share an account.');
    setConnected({ wallet, account });
    return account.address;
  }, []);

  const disconnect = useCallback(async () => {
    const f = connected?.wallet.features['standard:disconnect'] as DisconnectFeature | undefined;
    setConnected(null);
    try { await f?.disconnect(); } catch { /* already gone */ }
  }, [connected]);

  const signMessage = useCallback(async (message: Uint8Array) => {
    if (!connected) throw new Error('Connect a wallet first.');
    const f = connected.wallet.features['solana:signMessage'] as SignMessageFeature | undefined;
    if (!f) throw new Error('This wallet cannot sign messages.');
    const [out] = await f.signMessage({ account: connected.account, message });
    return out.signature;
  }, [connected]);

  return { wallets, connected, connect, disconnect, signMessage };
}
