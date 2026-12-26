'use client';

// "Pay my next payment with credits" on a monthly subscription (scenario A).
// Credits pay the WHOLE renewal or nothing; the server refuses, with how much
// more is needed, when the balance falls short. Shows nothing for someone with
// no credits. States:
//   * credits already set to pay it → the amount, the date, and Remove
//   * an older manually-billed subscription → why credits cannot be used on it
//   * a live Stripe subscription → the button
//   * anything else → the legacy variant explains in a line; the 'ds' variant
//     draws NOTHING (13 Dec: the same sentence repeated on every unfinished
//     card). New-UI billing says it once for the whole page instead.

import { useState } from 'react';
import { Gift, Loader2 } from 'lucide-react';
import { fmtCredits, invalidateCredits, useCredits } from '@/lib/credits/useCredits';
import { cn } from '@/lib/utils';

function fmtDate(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleDateString('en-TT', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Port_of_Spain' }) : 'your next payment';
}

export default function RenewalCreditsControl({
  enrollmentId,
  billingProvider,
  status,
  cancelling,
  variant = 'legacy',
}: {
  enrollmentId: string;
  billingProvider: string | null | undefined;
  status: string;
  cancelling: boolean;
  /** 'ds' draws it in the new design system (new-UI billing). Same rules. */
  variant?: 'legacy' | 'ds';
}) {
  const { data } = useCredits('lite');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  if (!data?.available || data.suspended) return null;
  const balance = data.wallet?.available ?? 0;
  const pending = data.renewals?.[enrollmentId];
  if (!pending && balance <= 0) return null;

  const live = (status === 'ACTIVE' || status === 'GRACE') && !cancelling;

  const call = async (method: 'POST' | 'DELETE') => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/subscriptions/${enrollmentId}/apply-credits`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify({}) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ tone: 'error', text: json?.error ?? 'Something went wrong. Please try again.' });
        return;
      }
      if (method === 'POST') {
        setMessage({
          tone: 'ok',
          text: `${fmtCredits(json.credits_applied)} in credits will pay your payment on ${fmtDate(json.applies_on)} — nothing will be charged to your card.`,
        });
      } else {
        setMessage({ tone: 'ok', text: 'Your credits are back in your wallet.' });
      }
      invalidateCredits();
    } catch {
      setMessage({ tone: 'error', text: 'Could not reach iTutor. Check your connection.' });
    } finally {
      setBusy(false);
    }
  };

  if (variant === 'ds') {
    const line = 'm-0 font-body text-[14px] leading-[1.4]';
    // Nothing to do on this card: say nothing here (the page says it once).
    if (!pending && billingProvider !== 'lunipay' && !(billingProvider === 'stripe' && live) && !message) return null;
    return (
      <div className="flex flex-col gap-ds-2 rounded-ds-card bw-hair border-border bg-surface-card p-ds-3">
        <span className="font-body text-[11px] font-extrabold uppercase tracking-[0.55px] text-ink-muted">Credits</span>
        {pending ? (
          <div className="flex flex-wrap items-center justify-between gap-ds-2">
            <p className={cn(line, 'text-ink')}>
              {fmtCredits(pending.credits)} in credits will pay your payment on {fmtDate(pending.applies_on)}.
            </p>
            <button
              type="button"
              onClick={() => void call('DELETE')}
              disabled={busy}
              className="ds-link min-h-[44px] border-0 bg-transparent p-0 font-body text-[14px] font-extrabold text-ink-muted cursor-pointer disabled:opacity-50"
            >
              Remove
            </button>
          </div>
        ) : billingProvider === 'lunipay' ? (
          <p className={cn(line, 'text-ink-muted')}>Credits can’t be used on this subscription: it uses our previous payment method.</p>
        ) : billingProvider === 'stripe' && live ? (
          <>
            <p className={cn(line, 'text-ink')}>You have {fmtCredits(balance)} in credits.</p>
            <button
              type="button"
              onClick={() => void call('POST')}
              disabled={busy}
              className="ds-press h-12 w-full rounded-ds-sm bw-hair border-ink bg-brand font-body text-[15px] font-extrabold text-ink cursor-pointer disabled:opacity-60"
            >
              {busy ? 'Working…' : 'Pay my next payment with credits'}
            </button>
          </>
        ) : null}
        {message ? (
          <p role={message.tone === 'ok' ? 'status' : 'alert'} className={cn('m-0 font-body text-[13px] font-bold', message.tone === 'ok' ? 'text-brand-edge' : 'text-danger')}>
            {message.text}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-brand/30 bg-brand/5 px-4 py-3 text-sm">
      {pending ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-ink">
            <Gift className="size-4 text-brand" />
            {fmtCredits(pending.credits)} in credits will pay your payment on {fmtDate(pending.applies_on)}.
          </span>
          <button
            type="button"
            onClick={() => void call('DELETE')}
            disabled={busy}
            className="text-xs font-semibold text-muted-foreground underline disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      ) : billingProvider === 'lunipay' ? (
        <span className="inline-flex items-center gap-2 text-muted-foreground">
          <Gift className="size-4" /> Credits can’t be used on this subscription: it uses our previous payment method.
        </span>
      ) : billingProvider === 'stripe' && live ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 text-ink">
            <Gift className="size-4 text-brand" /> You have {fmtCredits(balance)} in credits.
          </span>
          <button
            type="button"
            onClick={() => void call('POST')}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-deep transition disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            Pay my next payment with credits
          </button>
        </div>
      ) : (
        <span className="inline-flex items-center gap-2 text-muted-foreground">
          <Gift className="size-4" /> Credits can pay the next payment of an active monthly card subscription.
        </span>
      )}
      {message ? (
        <p className={`mt-2 text-xs ${message.tone === 'ok' ? 'text-brand-deep' : 'text-red-600'}`}>{message.text}</p>
      ) : null}
    </div>
  );
}
