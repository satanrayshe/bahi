import { test } from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { decode58, encode58, isSolanaAddress } from '../lib/base58';
import { gainsCsv, makeSigned, statementText, verifySigned } from '../lib/export';
import { ALL_TIME, summarise } from '../lib/tax';

test('base58 round trip and address check', () => {
  const bytes = new Uint8Array(32).map((_, i) => (i * 37) % 256);
  bytes[0] = 0;
  const s = encode58(bytes);
  assert.deepEqual(decode58(s), bytes);
  assert.equal(isSolanaAddress('So11111111111111111111111111111111111111112'), true);
  assert.equal(isSolanaAddress('11111111111111111111111111111111'), true);
  assert.equal(isSolanaAddress('0x9642b23ed1e01df1092b92641051881a322f5d4e'), false);
  assert.equal(isSolanaAddress('hello'), false);
});

test('a signed statement verifies, and any edit breaks it', () => {
  const kp = nacl.sign.keyPair();
  const address = encode58(kp.publicKey);
  const statement = statementText({ address, period: ALL_TIME, currency: 'inr', summary: summarise([], ALL_TIME), csvHash: 'ab'.repeat(32), issued: '2026-12-11T00:00:00.000Z' });
  const signed = makeSigned(address, statement, nacl.sign.detached(new TextEncoder().encode(statement), kp.secretKey));
  const good = verifySigned(JSON.parse(JSON.stringify(signed)));
  assert.equal(good.ok, true);
  assert.equal(good.fields['Wallet'], address);
  assert.equal(verifySigned({ ...signed, statement: statement.replace('Net gain: 0.00', 'Net gain: 9.00') }).ok, false);
  const other = encode58(nacl.sign.keyPair().publicKey);
  assert.equal(verifySigned({ ...signed, address: other }).ok, false);
  assert.equal(verifySigned({ hello: 1 }).ok, false);
});

test('the rupee CSV follows the Schedule VDA column order and shows nil for a loss', () => {
  const row = { id: 'a', mint: 'M', qty: 2, acquiredTs: 1790000000, source: 'buy' as const, disposedTs: 1795000000, tx: 'sig', via: 'swap' as const, costUsd: 2, costLocal: 200, proceedsUsd: 1, proceedsLocal: 150, gainLocal: -50, estimated: false };
  const [head, line] = gainsCsv([row], new Map(), 'inr').trim().split('\r\n');
  assert.ok(head.startsWith('Sl. No.,Date of acquisition,Date of transfer,Head under which income to be taxed,Cost of acquisition (INR),Consideration received (INR),'));
  const cells = line.split(',');
  assert.deepEqual(cells.slice(0, 8), ['1', '2026-09-21', '2026-11-18', '', '200.00', '150.00', '0.00', '-50.00']);
});
