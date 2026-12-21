'use client';

/**
 * Understanding your iTutor commission: the tutor-facing explainer, reached
 * from the commission tile on Wallet ("More info"). Text is the owner's
 * "Understanding your iTutor commission" doc. The rates marked "proposed" are
 * not final, and the page says so in the same words the doc does.
 *
 * The tutor's live rate (GET /api/tutor/wallet/commission, the same number
 * Wallet shows) sits at the top, so the page opens on their own answer.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react';
import { Card } from '@/components/ui';
import TutorV2Shell from './TutorV2Shell';

type Rate = { ratePercent: number; source: string };

const pct = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)}%`;

const SOURCES = [
  {
    who: 'Your own student, introductory period',
    how: 'Joins from your tracked iTutor link, or you add them by entry or CSV.',
    rate: '0%',
  },
  {
    who: 'Your own student, after the introductory period',
    how: 'The same students once the introductory period ends.',
    rate: '3.5% (proposed)',
  },
  {
    who: 'iTutor-sourced student',
    how: 'Finds your class through marketplace browsing, an iTutor campaign, or iTutor staff.',
    rate: '7% from the first payment',
  },
];

const EXAMPLES = [
  { what: 'Student from your link, introductory period', pays: 'TT$400.00', rate: '0%', commission: 'TT$0.00', left: 'TT$400.00' },
  { what: 'Same student after the introductory period', pays: 'TT$400.00', rate: '3.5% (proposed)', commission: 'TT$14.00', left: 'TT$386.00' },
  { what: 'Student who found you in the marketplace', pays: 'TT$400.00', rate: '7%', commission: 'TT$28.00', left: 'TT$372.00' },
  { what: 'Marketplace student, with a TT$100 coupon you fund', pays: 'TT$300.00', rate: '7%', commission: 'TT$21.00', left: 'TT$279.00' },
  { what: 'Marketplace student, TT$100 of TT$400 refunded', pays: 'TT$300.00 kept', rate: '7%', commission: 'TT$21.00 after TT$7.00 reversed', left: 'TT$279.00' },
];

const PENDING = [
  'The length of the 0% introductory period. Six months is the current proposal for the founding cohort.',
  'The rate after the introductory period. 3.5% is the current proposal.',
  'How long each cohort’s terms are protected.',
  'How much notice you get before a rate increases.',
  'Which existing tutor agreements stay as they are.',
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-ds-3">
      <h2 className="m-0 font-display text-[20px] font-extrabold leading-[26px] text-ink">{title}</h2>
      {children}
    </section>
  );
}

const P = ({ children }: { children: ReactNode }) => <p className="m-0 text-[15px] leading-[23px] text-ink">{children}</p>;

function Bullets({ items, ordered }: { items: ReactNode[]; ordered?: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className={`m-0 flex flex-col gap-ds-2 pl-[22px] text-[15px] leading-[23px] text-ink ${ordered ? 'list-decimal' : 'list-disc'}`}>
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </Tag>
  );
}

export default function TutorCommissionV2() {
  const [rate, setRate] = useState<Rate | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/tutor/wallet/commission', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j && typeof j.ratePercent === 'number') setRate({ ratePercent: j.ratePercent, source: j.source });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <TutorV2Shell title="Commission">
      <div className="flex flex-col gap-ds-5">
        <div className="flex flex-col gap-ds-3">
          <Link
            href="/tutor/wallet"
            className="ds-press -ml-ds-1 inline-flex min-h-[44px] items-center gap-[6px] self-start px-ds-1 font-body text-[15px] font-extrabold text-ink no-underline"
          >
            <ArrowLeft size={20} weight="bold" aria-hidden /> Wallet
          </Link>
          <h1 className="ds-page-title m-0">Understanding your iTutor commission</h1>
        </div>

        {rate ? (
          <Card tone="feature" eyebrow="Your rate right now" title={pct(rate.ratePercent)}>
            <p className="m-0 text-[14px] leading-[20px]">
              {rate.ratePercent === 0 ? 'iTutor keeps nothing from your payments today.' : 'iTutor’s share of each payment you receive.'}
            </p>
          </Card>
        ) : null}

        <Section title="The short version">
          <P>
            Commission is the percentage of each lesson or class payment that iTutor deducts from your earnings, and your rate depends mainly on
            who brought the student. Students you bring pay less commission than students iTutor finds for you. In Generation 1, the default
            commission shown in your tutor wallet is 0%.
          </P>
          <Bullets
            items={[
              'You are charged on each payment at the rate that is active when the payment is captured.',
              'Past payments are never recalculated when a rate changes.',
              'You are notified when your rate changes, and your wallet shows your current rate.',
              'Payment-processing fees are handled separately under iTutor’s payment policy.',
            ]}
          />
        </Section>

        <Section title="Rates by student source">
          <P>
            The rate on a payment depends on how that student came to your class. iTutor records the source for each student in each class, so
            one student can be your own student in one class and an iTutor-sourced student in another.
          </P>
          <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
            {SOURCES.map((s) => (
              <li key={s.who} className="flex flex-col gap-[2px] rounded-ds-card bw-hair border-border bg-surface-card px-ds-card py-ds-3">
                <span className="flex items-baseline justify-between gap-ds-3">
                  <span className="min-w-0 text-[15px] font-extrabold text-ink">{s.who}</span>
                  <span className="shrink-0 font-display text-[16px] font-extrabold tabular-nums text-ink">{s.rate}</span>
                </span>
                <span className="text-[13px] leading-[18px] text-ink-muted">{s.how}</span>
              </li>
            ))}
          </ul>
          <P>
            The 0% and 7% rates are confirmed in direction. The 3.5% rate and the length of the introductory period are still being confirmed
            (see “What is still being confirmed”).
          </P>
          <P>
            If iTutor cannot tell how a student arrived, an admin reviews the enrolment and a safe default applies until the source is
            confirmed. Future opt-in iTutor campaigns that market your class may carry their own terms. They would be optional and separate
            from your ordinary commission.
          </P>
        </Section>

        <Section title="What commission is calculated on">
          <P>Commission is charged on the class or lesson fee a student pays you, after discounts you fund and after refunds.</P>
          <div className="rounded-ds-card bw-hair border-border bg-surface-sunken px-ds-card py-ds-3 text-center font-display text-[16px] font-extrabold text-ink">
            Commission = Commissionable amount × Your rate
          </div>
          <Bullets
            items={[
              <>
                <strong>Included:</strong> the lesson or class-subscription fee collected through iTutor, after any coupon or scholarship you
                fund yourself and after refunds. One-time class fees and recurring monthly payments both count.
              </>,
              <>
                <strong>Not included:</strong> payment-processing fees paid by the student, taxes, tips, and unrelated charges.
              </>,
              <>
                <strong>Group classes:</strong> each student’s payment is charged at the rate for that student’s source, so one group class can
                include more than one rate.
              </>,
              <>
                <strong>Refunds:</strong> if a payment is refunded, the commission on it is reversed at the same rate that was originally
                charged.
              </>,
            ]}
          />
        </Section>

        <Section title="Worked examples">
          <P>The same TT$400 monthly class fee costs between TT$0 and TT$28 in commission, depending on who brought the student.</P>
          <ul className="m-0 flex list-none flex-col gap-ds-2 p-0">
            {EXAMPLES.map((e) => (
              <li key={e.what} className="flex flex-col gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card">
                <span className="text-[15px] font-extrabold leading-[20px] text-ink">{e.what}</span>
                <dl className="m-0 grid grid-cols-2 gap-x-ds-3 gap-y-ds-2 text-[13px]">
                  {[
                    ['Student pays', e.pays],
                    ['Rate', e.rate],
                    ['Commission', e.commission],
                    ['Left after commission', e.left],
                  ].map(([k, v]) => (
                    <div key={k} className="flex min-w-0 flex-col">
                      <dt className="text-ink-muted">{k}</dt>
                      <dd className="m-0 font-extrabold tabular-nums text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="m-0 text-[13px] leading-[18px] text-ink-muted">
            The TT$400 fee is an illustration. Payment-processing fees are handled separately and are not shown here.
          </p>
        </Section>

        <Section title="How to pay less commission">
          <P>
            Bringing your own students onto iTutor is the main way to lower the commission you pay, because students you bring are charged less
            than students iTutor finds for you.
          </P>
          <Bullets
            ordered
            items={[
              'Share your tracked iTutor registration link, or your class link, with students and parents. Anyone who joins from it is recorded as your own student.',
              'Move your existing students onto iTutor by adding them one by one or by CSV. They are also recorded as your own students.',
              'Keep payments on iTutor. Each payment is linked to the student’s source, which is how the lower rate is applied.',
            ]}
          />
          <Link href="/tutor/classes" className="ds-link self-start text-[15px] font-extrabold text-brand-edge">
            Open your classes to share a link
          </Link>
          <P>
            In some cases iTutor sets an individual rate for a tutor for a fixed period, for example under an agreement or a promotion. You are
            notified when this happens.
          </P>
          <P>
            Your Growth Score does not change your commission. It affects how visible your class is in the marketplace, and the support and
            campaigns you can access. iTutor plans to add benefits later that reward active, reliable tutors, such as loyalty discounts, but
            these are not part of your current rates.
          </P>
        </Section>

        <Section title="When your rate can change">
          <P>
            A payment is always charged at the rate that was active when it was captured, and iTutor never changes the commission on a payment
            that has already settled.
          </P>
          <Bullets
            items={[
              <>
                <strong>Notification:</strong> when iTutor updates the platform rate or your individual rate, you are alerted, and your tutor
                wallet shows the current rate.
              </>,
              <>
                <strong>Terms you accepted:</strong> you join under a named pricing cohort with a published schedule. New pricing for later
                tutors does not rewrite the terms you accepted.
              </>,
              <>
                <strong>Explanation:</strong> every payment records the student source, your pricing cohort, the terms version and the reason
                for the rate, so iTutor can explain any rate it charged.
              </>,
              <>
                <strong>Manual changes:</strong> any manual change to a student’s source or rate is logged with its history.
              </>,
            ]}
          />
        </Section>

        <Section title="What is still being confirmed">
          <P>Five points are not final, and this guide will be updated as each one is decided.</P>
          <Bullets items={PENDING} />
        </Section>

        <Section title="Where to see your rate and get help">
          <P>
            Your current commission rate appears in your tutor wallet, and rate changes arrive as notifications. If a payment looks wrong,
            contact iTutor support and quote the payment. Support can see the student source, pricing cohort and rate reason behind it.
          </P>
          <Link href="/tutor/wallet" className="ds-link self-start text-[15px] font-extrabold text-brand-edge">
            Back to your wallet
          </Link>
        </Section>
      </div>
    </TutorV2Shell>
  );
}
