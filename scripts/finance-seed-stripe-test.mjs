#!/usr/bin/env node
// Finance (new) test data — Stripe TEST mode and a NON-production database only.
//
//   node scripts/finance-seed-stripe-test.mjs            (dry run: says what it would do)
//   node scripts/finance-seed-stripe-test.mjs --yes      (does it)
//
// Creates, so every Finance (new) page has something to show:
//   - 2 tutors (one paid in TTD, one paid in USD) and 3 students. New accounts
//     only, with @example.com addresses (no email is ever delivered), marked
//     is_dev_account so they count as "team and test" everywhere.
//   - test bank details for both tutors (the USD tutor confirms USD).
//   - in Stripe TEST mode: one monthly TTD price per class, carrying
//     base_amount_ttd, and subscriptions paid with Stripe's test card;
//     one more with Stripe's "always declines" test card, so a failed
//     invoice shows on the Payments page.
// Then click "Sync with Stripe" on Finance (new) → Subscriptions.
//
// It refuses to run with a live Stripe key or against the production database.
// It never touches an existing user and never sends email or charges a real card.
// Migrations 314–317 must be applied first (it writes fin_tutor_settings).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';

const PRODUCTION_REF = 'nfkrfciozjxrodkusrhh';

function loadEnv(path) {
  try {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i < 0) continue;
      const k = t.slice(0, i).trim();
      let v = t.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch {
    /* no file */
  }
}
loadEnv(resolve(process.cwd(), '.env.local'));

const doIt = process.argv.includes('--yes');
const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

function stop(msg) {
  console.error(`\nRefusing to run: ${msg}\n`);
  process.exit(1);
}
if (!stripeKey.startsWith('sk_test_') && !stripeKey.startsWith('rk_test_')) {
  stop('STRIPE_SECRET_KEY is not a Stripe TEST key (sk_test_…). This script never runs against live Stripe.');
}
if (!supaUrl || !serviceKey) stop('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed.');
if (supaUrl.includes(PRODUCTION_REF)) stop('NEXT_PUBLIC_SUPABASE_URL points at the PRODUCTION project.');

const stripe = new Stripe(stripeKey, { apiVersion: '2026-07-29.dahlia' });
const db = createClient(supaUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

const TUTORS = [
  { key: 'tutor-ttd', name: 'Finance Test Tutor (TTD)', currency: 'TTD', account: '100200300401' },
  { key: 'tutor-usd', name: 'Finance Test Tutor (USD)', currency: 'USD', account: '900800700602' },
];
const STUDENTS = [
  { key: 'student-1', name: 'Finance Test Student One' },
  { key: 'student-2', name: 'Finance Test Student Two' },
  { key: 'student-3', name: 'Finance Test Student Three' },
];
const CLASSES = [
  { tutor: 'tutor-ttd', student: 'student-1', name: 'Finance Test — CSEC Maths', base: 250, card: 'pm_card_visa' },
  { tutor: 'tutor-ttd', student: 'student-2', name: 'Finance Test — CSEC English', base: 180, card: 'pm_card_visa' },
  { tutor: 'tutor-usd', student: 'student-3', name: 'Finance Test — CAPE Physics', base: 400, card: 'pm_card_visa' },
  { tutor: 'tutor-usd', student: 'student-1', name: 'Finance Test — CAPE Chemistry', base: 300, card: 'pm_card_chargeCustomerFail' },
];

const email = (key) => `finance-test+${key}@example.com`;

console.log(`\nFinance (new) test data`);
console.log(`  Stripe:   TEST mode (${stripeKey.slice(0, 8)}…)`);
console.log(`  Database: ${new URL(supaUrl).host}`);
console.log(`  Mode:     ${doIt ? 'WRITING' : 'dry run (add --yes to write)'}\n`);

if (!doIt) {
  for (const t of TUTORS) console.log(`  would create tutor   ${email(t.key)}  paid in ${t.currency}`);
  for (const s of STUDENTS) console.log(`  would create student ${email(s.key)}`);
  for (const c of CLASSES) console.log(`  would subscribe ${c.student} to "${c.name}" TT$${c.base}/month${c.card.includes('Fail') ? ' (card declines)' : ''}`);
  console.log('');
  process.exit(0);
}

async function ensureUser(key, name, role) {
  const addr = email(key);
  // Only ever our own @example.com test accounts: find one by email or make it.
  const { data: found } = await db.from('profiles').select('id, email').eq('email', addr).maybeSingle();
  let id = found?.id;
  if (!id) {
    const { data, error } = await db.auth.admin.createUser({
      email: addr,
      password: randomBytes(18).toString('base64url'),
      email_confirm: true, // no confirmation email is sent
      user_metadata: { full_name: name, role },
    });
    if (error) throw new Error(`create ${addr}: ${error.message}`);
    id = data.user.id;
  }
  const { error: pErr } = await db
    .from('profiles')
    .upsert({ id, email: addr, full_name: name, role, is_dev_account: true }, { onConflict: 'id' });
  if (pErr) throw new Error(`profile ${addr}: ${pErr.message}`);
  return id;
}

const ids = {};
for (const t of TUTORS) {
  ids[t.key] = await ensureUser(t.key, t.name, 'tutor');
  const { error: bErr } = await db.from('tutor_payout_accounts').upsert(
    {
      tutor_id: ids[t.key],
      payout_name: t.name,
      payout_account_identifier: t.account,
      bank_name: 'Test Bank',
      payout_currency: t.currency,
    },
    { onConflict: 'tutor_id' }
  );
  if (bErr) console.warn(`  ! bank details for ${t.key}: ${bErr.message}`);
  const { error: sErr } = await db
    .from('fin_tutor_settings')
    .upsert({ tutor_id: ids[t.key], payout_currency: t.currency }, { onConflict: 'tutor_id' });
  if (sErr) console.warn(`  ! fin_tutor_settings for ${t.key} (apply migrations 314–317 first): ${sErr.message}`);
  console.log(`  tutor   ${email(t.key)} → ${ids[t.key]} (${t.currency})`);
}
for (const s of STUDENTS) {
  ids[s.key] = await ensureUser(s.key, s.name, 'student');
  console.log(`  student ${email(s.key)} → ${ids[s.key]}`);
}

for (const c of CLASSES) {
  const studentId = ids[c.student];
  const tutorId = ids[c.tutor];
  const customer = await stripe.customers.create({
    email: email(c.student),
    name: STUDENTS.find((s) => s.key === c.student).name,
    metadata: { student_id: studentId, finance_test: 'true' },
  });
  const pm = await stripe.paymentMethods.attach(c.card, { customer: customer.id });
  await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });

  // Student pays the class price plus a processing fee, like real checkout.
  const gross = Math.round(c.base * 1.0524 * 100);
  const price = await stripe.prices.create({
    currency: 'ttd',
    unit_amount: gross,
    recurring: { interval: 'month' },
    nickname: c.name,
    product_data: { name: c.name },
    metadata: { base_amount_ttd: String(c.base), gross_amount_ttd: (gross / 100).toFixed(2), finance_test: 'true' },
  });

  try {
    const sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price: price.id }],
      payment_behavior: c.card.includes('Fail') ? 'allow_incomplete' : 'error_if_incomplete',
      metadata: {
        kind: 'finance_test',
        student_id: studentId,
        tutor_id: tutorId,
        base_amount_ttd: String(c.base),
      },
    });
    console.log(`  subscription ${sub.id} "${c.name}" → ${sub.status}`);
  } catch (err) {
    console.log(`  subscription "${c.name}" → payment declined, as intended (${err.message})`);
  }
}

console.log(`
Done. Next:
  1. Finance (new) → Subscriptions → "Sync with Stripe".
  2. Wallets: the USD tutor is already set to USD. If Stripe settled these
     test charges in USD, their lines show a USD amount; otherwise they show
     "USD amount missing" (also a useful test of the Exceptions queue).
  3. The declined card gives a failed invoice on the Payments page.
`);
