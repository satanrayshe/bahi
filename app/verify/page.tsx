'use client';
import { useState } from 'react';
import { sha256Hex, verifySigned, type Verdict } from '@/lib/export';

export default function Verify() {
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [csvNote, setCsvNote] = useState<{ ok: boolean; text: string } | null>(null);

  const onStatement = async (f: File | undefined) => {
    setCsvNote(null);
    if (!f) return;
    try { setVerdict(verifySigned(JSON.parse(await f.text()))); }
    catch { setVerdict({ ok: false, reason: 'That file could not be read as a Bahi statement.', fields: {} }); }
  };
  const onCsv = async (f: File | undefined) => {
    if (!f || !verdict) return;
    const hash = await sha256Hex(await f.text());
    const ok = hash === verdict.fields['Report SHA-256'];
    setCsvNote({ ok, text: ok ? 'This CSV is the one that was signed.' : 'This CSV is not the one that was signed. It was changed, or it is a different export.' });
  };

  return (
    <>
      <div className="cover"><div className="wrap bar"><a className="brand" href="/"><span className="hi" aria-hidden>बही</span><span className="en">Bahi</span></a></div></div>
      <main className="wrap" style={{ paddingTop: 40, paddingBottom: 64 }}>
        <div style={{ maxWidth: 720 }}>
        <h1 style={{ fontSize: 36 }}>Check a signed report</h1>
        <p className="muted" style={{ marginTop: 10 }}>A wallet holder can sign their Bahi report. Choose the signed statement here to confirm which wallet signed it and that nothing was edited. The check runs in your browser.</p>
        <div className="page ruled" style={{ marginTop: 22, paddingTop: 20, paddingRight: 20, paddingBottom: 20 }}>
          <label htmlFor="st" style={{ fontWeight: 600 }}>1. Signed statement (.json)</label>
          <div style={{ marginTop: 8 }}><input id="st" type="file" accept="application/json,.json" onChange={(e) => void onStatement(e.target.files?.[0])} data-testid="statement-file" /></div>
          {verdict ? (
            <div style={{ marginTop: 16 }}>
              <p className={verdict.ok ? 'gain' : 'loss'} style={{ fontWeight: 600 }} data-testid="verdict">{verdict.ok ? 'Valid.' : 'Not valid.'} {verdict.reason}</p>
              {Object.keys(verdict.fields).length ? (
                <div style={{ marginTop: 10 }}>
                  {Object.entries(verdict.fields).map(([k, v]) => <div className="line" key={k}><span>{k}</span><span className="num" style={{ overflowWrap: 'anywhere', textAlign: 'right' }}>{v}</span></div>)}
                </div>
              ) : null}
            </div>
          ) : null}
          {verdict?.ok ? (
            <div style={{ marginTop: 20 }}>
              <label htmlFor="csv" style={{ fontWeight: 600 }}>2. The CSV that came with it (optional)</label>
              <div style={{ marginTop: 8 }}><input id="csv" type="file" accept=".csv,text/csv" onChange={(e) => void onCsv(e.target.files?.[0])} data-testid="csv-file" /></div>
              {csvNote ? <p className={csvNote.ok ? 'gain' : 'loss'} style={{ marginTop: 10, fontWeight: 600 }} data-testid="csv-verdict">{csvNote.text}</p> : null}
            </div>
          ) : null}
        </div>
        <p className="muted" style={{ marginTop: 16, fontSize: 14 }}>A valid signature shows who produced the report. It does not show that the figures are right for your tax return.</p>
        </div>
      </main>
    </>
  );
}
