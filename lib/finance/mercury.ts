// Mercury CSV import and matching. Pure — no database, no network.
//
// We never connect to the Mercury API and never store Mercury credentials:
// the admin exports a CSV from Mercury and uploads it.
//
// Matching: each student payment is paired with at most one incoming deposit
// (and each deposit with at most one payment) when
//   - the currencies agree and the amounts agree to the cent (a payment may
//     offer more than one candidate amount, e.g. gross and net of Stripe fees),
//   - the deposit landed on or after the day the student paid, within
//     MATCH_WINDOW_DAYS.
// Closest date wins; ties go to the older payment. Manual matches override.

import { roundTtd } from './money';

export const MATCH_WINDOW_DAYS = 10;

export type BankTxn = {
  hash: string;
  postedDate: string; // YYYY-MM-DD
  amount: number; // positive = money in
  currency: string; // 'USD' | 'TTD' | ...
  description: string;
  reference: string | null;
  status: string | null;
  raw: Record<string, string>;
};

// ---------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------

/** RFC 4180-ish: quotes, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else q = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function findCol(headers: string[], names: string[]): number {
  const norm = headers.map((h) => h.trim().toLowerCase());
  for (const n of names) {
    const i = norm.indexOf(n);
    if (i >= 0) return i;
  }
  for (const n of names) {
    const i = norm.findIndex((h) => h.startsWith(n));
    if (i >= 0) return i;
  }
  return -1;
}

/** "12/18/2026", "2026-12-18", "2026-12-18 14:03:00", "Dec 18, 2026" → YYYY-MM-DD */
export function parseBankDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  return null;
}

/** "$1,234.50", "-1234.5", "(12.00)" → number */
export function parseBankAmount(v: string): number | null {
  const s = v.trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  const n = Number(s.replace(/[()$,\s]|USD|TTD/gi, '').replace(/^-/, ''));
  if (!Number.isFinite(n)) return null;
  return roundTtd(neg ? -n : n);
}

/** Small stable hash so the same row imported twice is recognised. */
export function rowHash(parts: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = parts.join('\u0001');
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

const SKIP_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'declined', 'reversed']);

/**
 * Reads a Mercury CSV export. Columns are found by name (Mercury's export
 * uses "Date (UTC)", "Description", "Amount", "Status", "Reference",
 * "Original Currency", among others). Failed or cancelled rows are skipped.
 */
export function parseMercuryCsv(text: string): { txns: BankTxn[]; skipped: number; error?: string } {
  const rows = parseCsv(text);
  if (rows.length < 2) return { txns: [], skipped: 0, error: 'The file has no rows.' };
  const headers = rows[0];
  const iDate = findCol(headers, ['date (utc)', 'date', 'posted date', 'timestamp']);
  const iAmount = findCol(headers, ['amount']);
  if (iDate < 0 || iAmount < 0) {
    return { txns: [], skipped: 0, error: 'Could not find the Date and Amount columns. Upload the CSV exactly as Mercury exports it.' };
  }
  const iDesc = findCol(headers, ['description', 'bank description', 'counterparty']);
  const iRef = findCol(headers, ['reference', 'bank description', 'note']);
  const iStatus = findCol(headers, ['status']);
  const iCur = findCol(headers, ['original currency', 'currency']);

  const txns: BankTxn[] = [];
  let skipped = 0;
  const seen = new Map<string, number>();
  for (const r of rows.slice(1)) {
    const date = parseBankDate(r[iDate] ?? '');
    const amount = parseBankAmount(r[iAmount] ?? '');
    const status = iStatus >= 0 ? (r[iStatus] ?? '').trim() : null;
    if (!date || amount == null || (status && SKIP_STATUSES.has(status.toLowerCase()))) {
      skipped += 1;
      continue;
    }
    const description = iDesc >= 0 ? (r[iDesc] ?? '').trim() : '';
    const reference = iRef >= 0 && iRef !== iDesc ? (r[iRef] ?? '').trim() || null : null;
    const currency = (iCur >= 0 ? (r[iCur] ?? '').trim().toUpperCase() : '') || 'USD';
    const raw: Record<string, string> = {};
    headers.forEach((h, i) => (raw[h] = r[i] ?? ''));
    // Two identical rows on the same day are two real transactions.
    const base = rowHash([date, amount.toFixed(2), currency, description, reference ?? '']);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    txns.push({ hash: n === 1 ? base : `${base}-${n}`, postedDate: date, amount, currency, description, reference, status, raw });
  }
  return { txns, skipped };
}

// ---------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------

export type MatchPayment = {
  id: string;
  paidDate: string; // YYYY-MM-DD
  /** Amounts this payment could land as, by currency (e.g. USD gross and net). */
  candidates: { currency: string; amount: number }[];
};

export type MatchDeposit = { id: string; postedDate: string; amount: number; currency: string };

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

export function autoMatch(
  payments: MatchPayment[],
  deposits: MatchDeposit[],
  windowDays = MATCH_WINDOW_DAYS
): { paymentId: string; depositId: string }[] {
  const pairs: { p: MatchPayment; d: MatchDeposit; gap: number }[] = [];
  for (const p of payments) {
    for (const d of deposits) {
      if (d.amount <= 0) continue;
      const gap = daysBetween(p.paidDate, d.postedDate);
      if (gap < 0 || gap > windowDays) continue;
      const amountOk = p.candidates.some(
        (c) => c.currency.toUpperCase() === d.currency.toUpperCase() && Math.abs(roundTtd(c.amount) - roundTtd(d.amount)) < 0.005
      );
      if (amountOk) pairs.push({ p, d, gap });
    }
  }
  pairs.sort((a, b) => a.gap - b.gap || a.p.paidDate.localeCompare(b.p.paidDate) || a.p.id.localeCompare(b.p.id) || a.d.id.localeCompare(b.d.id));
  const usedP = new Set<string>();
  const usedD = new Set<string>();
  const out: { paymentId: string; depositId: string }[] = [];
  for (const { p, d } of pairs) {
    if (usedP.has(p.id) || usedD.has(d.id)) continue;
    usedP.add(p.id);
    usedD.add(d.id);
    out.push({ paymentId: p.id, depositId: d.id });
  }
  return out;
}
