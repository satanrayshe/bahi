import type { Disposal } from './types';

const IST_OFFSET = 5.5 * 3600;

export type Period = { key: string; label: string; from: number; to: number };

/** Indian tax year: 1 April to 31 March, on India Standard Time. `startYear` 2026 means 2026-27. */
export function indiaTaxYear(startYear: number): Period {
  const from = Date.UTC(startYear, 3, 1) / 1000 - IST_OFFSET;
  const to = Date.UTC(startYear + 1, 3, 1) / 1000 - IST_OFFSET;
  const label = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  return { key: `in-${startYear}`, label, from, to };
}

export function indiaTaxYearOf(ts: number): number {
  const d = new Date((ts + IST_OFFSET) * 1000);
  return d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}

export function calendarYear(year: number): Period {
  return { key: `cy-${year}`, label: String(year), from: Date.UTC(year, 0, 1) / 1000, to: Date.UTC(year + 1, 0, 1) / 1000 };
}

export const ALL_TIME: Period = { key: 'all', label: 'All history', from: 0, to: 4102444800 };

export type Summary = {
  rows: number;
  proceeds: number;
  cost: number;
  net: number; // gains minus losses
  gains: number; // sum of the rows that made a gain
  losses: number; // sum of the rows that made a loss, as a positive number
  estimatedRows: number;
};

export function summarise(disposals: Disposal[], p: Period): Summary {
  const s: Summary = { rows: 0, proceeds: 0, cost: 0, net: 0, gains: 0, losses: 0, estimatedRows: 0 };
  for (const d of disposals) {
    if (d.disposedTs < p.from || d.disposedTs >= p.to) continue;
    s.rows++;
    s.proceeds += d.proceedsLocal;
    s.cost += d.costLocal;
    s.net += d.gainLocal;
    if (d.gainLocal > 0) s.gains += d.gainLocal; else s.losses -= d.gainLocal;
    if (d.estimated) s.estimatedRows++;
  }
  return s;
}

/** Rates used by the India worksheet. Kept in one place so they are easy to check and change. */
export const INDIA = {
  rate: 0.3, // flat rate on income from the transfer of virtual digital assets
  cess: 0.04, // health and education cess, charged on the tax
  tds: 0.01, // tax deducted at source on the consideration for a transfer
};

export type IndiaEstimate = {
  taxable: number; // gains only: a loss on one transfer is not set off against a gain on another
  lossesIgnored: number;
  tax: number;
  cess: number;
  total: number;
  tdsOnConsideration: number;
};

export function indiaEstimate(s: Summary): IndiaEstimate {
  const tax = s.gains * INDIA.rate;
  const cess = tax * INDIA.cess;
  return {
    taxable: s.gains,
    lossesIgnored: s.losses,
    tax, cess, total: tax + cess,
    tdsOnConsideration: s.proceeds * INDIA.tds,
  };
}
