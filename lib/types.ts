/** Wrapped SOL mint. Native SOL and wrapped SOL are treated as one asset under this key. */
export const SOL = 'So11111111111111111111111111111111111111112';
export const NATIVE = '11111111111111111111111111111111';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const ANCHORS = new Set([SOL, USDC, USDT]);

export const WINDOW_SECONDS = 30 * 86400;
export const FX_BUCKET_SECONDS = 80 * 86400;

/** A DEX trade of the wallet, as returned by CoinGecko's wallet trades endpoint (compacted). */
export type RawTrade = {
  id: string;
  ts: number; // unix seconds
  tx: string;
  fm: string; // mint given
  tm: string; // mint received
  fa: number; // amount given
  ta: number; // amount received
  pf: number; // USD price of the mint given, at the trade
  pt: number; // USD price of the mint received, at the trade
  vol: number; // trade volume in USD
};

/** A plain token transfer in or out of the wallet (not part of a trade). */
export type RawTransfer = {
  id: string;
  ts: number;
  tx: string;
  dir: 'in' | 'out';
  mint: string;
  amt: number;
  other: string; // counterparty address
};

export type WindowData = {
  w: number;
  from: number;
  to: number;
  trades: RawTrade[];
  transfers: RawTransfer[];
  truncated: boolean;
};

export type TokenInfo = {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number | null;
  coingeckoId: string | null;
};

export type Leg = { mint: string; qty: number; usd: number | null };

export type LedgerEvent = {
  id: string;
  ts: number;
  tx: string;
  block: number;
  kind: 'swap' | 'in' | 'out';
  outs: Leg[];
  ins: Leg[];
  other?: string;
};

export type LotSource = 'buy' | 'received' | 'opening';

export type Lot = {
  qty: number;
  costUsd: number;
  costLocal: number;
  ts: number;
  source: LotSource;
  unpriced: boolean;
};

/** One row of the gains table: a quantity of one asset, bought once and given up once. */
export type Disposal = {
  id: string;
  mint: string;
  qty: number;
  acquiredTs: number;
  source: LotSource;
  disposedTs: number;
  tx: string;
  via: 'swap' | 'sale';
  costUsd: number;
  costLocal: number;
  proceedsUsd: number;
  proceedsLocal: number;
  gainLocal: number;
  estimated: boolean; // cost or proceeds rests on an assumption (opening balance, received at market value, no price)
};

export type Movement = {
  id: string;
  ts: number;
  tx: string;
  dir: 'in' | 'out';
  mint: string;
  qty: number;
  usd: number | null;
  local: number | null;
  other: string;
  countedAsSale: boolean;
};

export type Holding = {
  mint: string;
  qty: number;
  costUsd: number;
  costLocal: number;
  estimated: boolean;
};

export type OpeningLot = { mint: string; qty: number; ts: number; usd: number | null };

export type LedgerResult = {
  disposals: Disposal[];
  movements: Movement[];
  holdings: Holding[];
  openings: OpeningLot[];
  /** Quantity that the chain says is gone but no trade or transfer explains (fees, rent, unsupported programs). */
  unexplained: { mint: string; qty: number }[];
};
