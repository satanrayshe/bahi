import nacl from 'tweetnacl';
import { decode58, encode58 } from './base58';
import { isoDay } from './format';
import type { Period, Summary } from './tax';
import type { Disposal, TokenInfo } from './types';

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const r2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** The gains table as CSV. For a rupee report the columns follow the layout of Schedule VDA, one row per transfer. */
export function gainsCsv(rows: Disposal[], tokens: Map<string, TokenInfo>, currency: string): string {
  const cur = currency.toUpperCase();
  const head = currency === 'inr'
    ? ['Sl. No.', 'Date of acquisition', 'Date of transfer', 'Head under which income to be taxed', `Cost of acquisition (${cur})`, `Consideration received (${cur})`, `Income from transfer of VDA (${cur}; nil if loss)`, `Gain or loss (${cur})`, 'Asset', 'Quantity', 'Token address', 'Basis of figures', 'Transaction']
    : ['No.', 'Date acquired', 'Date disposed', `Cost (${cur})`, `Proceeds (${cur})`, `Gain or loss (${cur})`, 'Asset', 'Quantity', 'Token address', 'Basis of figures', 'Transaction'];
  const lines = [head.map(cell).join(',')];
  rows.forEach((d, i) => {
    const basis = [
      d.source === 'opening' ? 'Held before available history: cost estimated at market price' : d.source === 'received' ? 'Received by transfer: cost taken as market value when received' : 'Bought in a swap: cost is the market value paid',
      d.via === 'sale' ? 'Marked by the holder as a sale, payment or gift: valued at market price' : 'Swap: valued at market value at the time',
    ].join('; ');
    const common = [tokens.get(d.mint)?.symbol ?? '', d.qty, d.mint, basis, d.tx];
    const row = currency === 'inr'
      ? [i + 1, isoDay(d.acquiredTs, currency), isoDay(d.disposedTs, currency), '', r2(d.costLocal), r2(d.proceedsLocal), r2(Math.max(0, d.gainLocal)), r2(d.gainLocal), ...common]
      : [i + 1, isoDay(d.acquiredTs, currency), isoDay(d.disposedTs, currency), r2(d.costLocal), r2(d.proceedsLocal), r2(d.gainLocal), ...common];
    lines.push(row.map(cell).join(','));
  });
  return lines.join('\r\n') + '\r\n';
}

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The plain-text statement a wallet signs. It pins the report to the wallet and to the exact CSV. */
export function statementText(o: { address: string; period: Period; currency: string; summary: Summary; csvHash: string; issued: string }): string {
  return [
    'Bahi statement',
    'I am the holder of this Solana wallet and this is my gains report.',
    `Wallet: ${o.address}`,
    `Period: ${o.period.label}`,
    `Currency: ${o.currency.toUpperCase()}`,
    `Rows: ${o.summary.rows}`,
    `Consideration: ${r2(o.summary.proceeds)}`,
    `Cost: ${r2(o.summary.cost)}`,
    `Net gain: ${r2(o.summary.net)}`,
    `Report SHA-256: ${o.csvHash}`,
    `Issued: ${o.issued}`,
    'Signing this message costs nothing and moves no funds.',
  ].join('\n');
}

export type SignedStatement = { type: 'bahi-statement'; version: 1; address: string; statement: string; signature: string };

export function makeSigned(address: string, statement: string, signature: Uint8Array): SignedStatement {
  return { type: 'bahi-statement', version: 1, address, statement, signature: encode58(signature) };
}

export type Verdict = { ok: boolean; reason: string; fields: Record<string, string> };

/** Check a signed statement: the signature must be the wallet's, over exactly this text. */
export function verifySigned(input: unknown): Verdict {
  const s = input as Partial<SignedStatement> | null;
  if (!s || s.type !== 'bahi-statement' || typeof s.statement !== 'string' || typeof s.signature !== 'string' || typeof s.address !== 'string') {
    return { ok: false, reason: 'This is not a Bahi statement file.', fields: {} };
  }
  const fields: Record<string, string> = {};
  for (const line of s.statement.split('\n')) {
    const i = line.indexOf(': ');
    if (i > 0) fields[line.slice(0, i)] = line.slice(i + 2);
  }
  const key = decode58(s.address), sig = decode58(s.signature);
  if (!key || key.length !== 32 || !sig || sig.length !== 64) return { ok: false, reason: 'The address or signature is malformed.', fields };
  if (fields['Wallet'] !== s.address) return { ok: false, reason: 'The statement names a different wallet.', fields };
  const ok = nacl.sign.detached.verify(new TextEncoder().encode(s.statement), sig, key);
  return { ok, reason: ok ? 'Signed by this wallet. The text has not been changed since.' : 'The signature does not match. The file was edited or signed by another wallet.', fields };
}

/** Build the CSV, have the wallet sign a statement over it, and hand both files to the user. */
export async function signAndDownload(o: {
  address: string; period: Period; currency: string; rows: Disposal[]; tokens: Map<string, TokenInfo>; summary: Summary;
  signMessage: (m: Uint8Array) => Promise<Uint8Array>; fileBase: string;
}): Promise<void> {
  const csv = gainsCsv(o.rows, o.tokens, o.currency);
  const statement = statementText({ address: o.address, period: o.period, currency: o.currency, summary: o.summary, csvHash: await sha256Hex(csv), issued: new Date().toISOString() });
  const signature = await o.signMessage(new TextEncoder().encode(statement));
  download(`${o.fileBase}.csv`, csv, 'text/csv;charset=utf-8');
  download(`${o.fileBase}-signed.json`, JSON.stringify(makeSigned(o.address, statement, signature), null, 2), 'application/json');
}

export const signError = (e: unknown) =>
  e instanceof Error && /reject|denied|cancel/i.test(e.message) ? 'You cancelled the signature.' : 'The wallet could not sign. Nothing was changed.';
