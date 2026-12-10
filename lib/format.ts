export const CURRENCIES: { code: string; name: string; locale: string }[] = [
  { code: 'inr', name: 'Indian rupee', locale: 'en-IN' },
  { code: 'usd', name: 'US dollar', locale: 'en-US' },
  { code: 'eur', name: 'Euro', locale: 'en-IE' },
  { code: 'gbp', name: 'British pound', locale: 'en-GB' },
  { code: 'aed', name: 'UAE dirham', locale: 'en-AE' },
  { code: 'sgd', name: 'Singapore dollar', locale: 'en-SG' },
  { code: 'aud', name: 'Australian dollar', locale: 'en-AU' },
  { code: 'cad', name: 'Canadian dollar', locale: 'en-CA' },
  { code: 'jpy', name: 'Japanese yen', locale: 'ja-JP' },
  { code: 'ngn', name: 'Nigerian naira', locale: 'en-NG' },
  { code: 'php', name: 'Philippine peso', locale: 'en-PH' },
  { code: 'myr', name: 'Malaysian ringgit', locale: 'en-MY' },
  { code: 'idr', name: 'Indonesian rupiah', locale: 'id-ID' },
  { code: 'brl', name: 'Brazilian real', locale: 'pt-BR' },
  { code: 'try', name: 'Turkish lira', locale: 'tr-TR' },
  { code: 'zar', name: 'South African rand', locale: 'en-ZA' },
  { code: 'krw', name: 'South Korean won', locale: 'ko-KR' },
];

const localeOf = (code: string) => CURRENCIES.find((c) => c.code === code)?.locale ?? 'en-US';

/** Money in the report currency. Whole units once the amount is large, two decimals when small. */
export function money(v: number, code: string, opts: { sign?: boolean; exact?: boolean } = {}): string {
  const abs = Math.abs(v);
  const digits = opts.exact || abs < 1000 ? 2 : 0;
  const s = new Intl.NumberFormat(localeOf(code), {
    style: 'currency', currency: code.toUpperCase(), minimumFractionDigits: digits, maximumFractionDigits: digits,
  }).format(abs);
  const neg = v < 0 && abs >= 0.005;
  return (neg ? '−' : opts.sign && abs >= 0.005 ? '+' : '') + s;
}

export function qty(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  const max = abs >= 1000 ? 0 : abs >= 1 ? 3 : 6;
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: max }).format(v);
}

export const short = (a: string, n = 4) => (a.length > 2 * n + 1 ? `${a.slice(0, n)}…${a.slice(-n)}` : a);

/** Dates are shown on India time for a rupee report (the tax year runs on it), otherwise in the reader's own zone. */
export function day(ts: number, code: string): string {
  if (!ts) return 'Before history';
  return new Date(ts * 1000).toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: code === 'inr' ? 'Asia/Kolkata' : undefined,
  });
}

export function isoDay(ts: number, code: string): string {
  if (!ts) return '';
  const d = new Date(ts * 1000 + (code === 'inr' ? 5.5 * 3600 * 1000 : 0));
  return code === 'inr' ? d.toISOString().slice(0, 10) : new Date(ts * 1000).toLocaleDateString('en-CA');
}
