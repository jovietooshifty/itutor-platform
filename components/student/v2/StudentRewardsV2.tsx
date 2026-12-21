'use client';

/**
 * Student Credits, new UI — Figma `2:1995` (states F1–F8), file
 * rwytRx6xmRHf4AMzpxAznd. Reached from the header credits pill.
 *
 * Same data and rules as ParentRewardsV2 and the shared RewardsPage:
 * useCredits('full'); the invite card hides while referrals are off or the
 * account is suspended; "Have a code?" only when campaign codes are on;
 * friends are first name and initial only.
 *
 * Sharing (owner, 13 Dec): the copy-link row and ONE Share button that opens
 * the phone's share sheet (lib/ui/nativeShare), which already lists WhatsApp,
 * Instagram and the rest. No row of app buttons, no QR, and no pre-written
 * message the person has to edit: the link goes out on its own. Where there is
 * no share sheet the link is copied and "Link copied" says so. The redeem box
 * is POST /api/credits/redeem on the button only.
 *
 * Wide screens (no frame, PROVISIONAL): balance and invite on the left,
 * code, history and the rules on the right.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Gift, Plus, ShareNetwork, UserPlus } from '@phosphor-icons/react';
import { Button, Card, SummaryRow } from '@/components/ui';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { fmtCredits, invalidateCredits, useCredits } from '@/lib/credits/useCredits';
import { formatTtd } from '@/components/credits/AnimatedNumber';
import { nonStudentRedirect } from '@/lib/routing/nonStudentRedirect';
import { shareLink } from '@/lib/ui/nativeShare';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const whole = (n: number) => fmtCredits(n).replace(/\.00$/, '');

const FRIEND: Record<string, string> = {
  signed_up: 'Signed up',
  paid: 'Paid for a class',
  rewarded: 'Rewarded',
  not_eligible: 'Not eligible',
};

function Panel({ title, aside, children, className }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card', className)}>
      <div className="flex items-baseline justify-between gap-ds-3">
        <h2 className="m-0 font-display text-[20px] font-extrabold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * Ticks "Invite a friend" on Student Home. Fire and forget, once per page view.
 *
 * Only a COMPLETED share counts (Liam, 6 Dec 2026, replacing "any tap" from
 * 1 Dec): the phone's share sheet resolving means the link went to someone.
 * Copying the link, opening WhatsApp, or opening the sheet and backing out
 * does not, because nothing has been sent yet. The quest also ticks once a
 * friend signs up with the code (/api/student/home), which covers links sent
 * by copy or WhatsApp.
 */
let shareRecorded = false;
function recordShare() {
  if (shareRecorded) return;
  shareRecorded = true;
  void fetch('/api/student/invite-shared', { method: 'POST' }).catch(() => {
    shareRecorded = false;
  });
}

/** Copy and share for the invite link; shared by the Share button and the friend tiles. */
function useShareLink(link: string) {
  const [copied, setCopied] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const flashCopied = (then: string | null) => {
    setCopied(true);
    setHint(then);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      flashCopied(null);
    } catch {
      setHint('Copy the link above by hand.');
    }
  };

  /** The phone's share sheet where there is one, otherwise copy ("Link copied"). */
  const share = async () => {
    const outcome = await shareLink({ url: link, title: 'iTutor' });
    if (outcome === 'shared') {
      // Resolves only once an app was picked and the share went through.
      recordShare();
      setHint(null);
    } else if (outcome === 'copied') {
      flashCopied('Link copied. Send it to a friend.');
    } else if (outcome === 'failed') {
      setHint('Copy the link above by hand.');
    }
    // 'dismissed': the sheet was closed, nothing was sent, nothing to say.
  };
  return { copied, hint, copy, share };
}

/**
 * The friend tiles (frame 2:2049). An empty tile is a button that shares the
 * link (owner, 14 Nov); joined friends and the reward tile stay as they were.
 */
function FriendTiles({ link, required, done, reward }: { link: string; required: number; done: number; reward: string }) {
  const { hint, share } = useShareLink(link);
  return (
    <div className="flex flex-col gap-ds-2">
      <div className="flex gap-ds-2" role="group" aria-label={`${done} of ${required} friends joined`}>
        {Array.from({ length: required }, (_, i) => {
          const last = i === required - 1;
          const filled = i < done;
          const tileCls = cn(
            'flex h-[68px] min-w-0 flex-1 flex-col items-center justify-center gap-ds-1 rounded-ds-sm p-[2px]',
            filled ? 'bw-bold border-ink bg-brand text-ink' : 'bw-bold bw-dashed border-border-strong text-ink-faint'
          );
          const inner = (
            <>
              {last ? <Gift size={22} weight="bold" aria-hidden /> : <UserPlus size={22} weight="bold" aria-hidden />}
              <span className={cn('font-body text-[12px] font-extrabold', filled ? 'text-ink' : 'text-[#879489]')}>
                {last ? reward : `Friend ${i + 1}`}
              </span>
            </>
          );
          if (filled || last) {
            return (
              <div key={i} className={tileCls} aria-label={last ? `Reward: ${reward}` : `Friend ${i + 1} joined`}>
                {inner}
              </div>
            );
          }
          return (
            <button
              key={i}
              type="button"
              onClick={() => void share()}
              aria-label={`Friend ${i + 1}: share your link`}
              className={cn(tileCls, 'ds-press bg-transparent font-body cursor-pointer')}
            >
              {inner}
            </button>
          );
        })}
      </div>
      {hint ? <p className="m-0 font-body text-[13px] text-ink-muted">{hint}</p> : null}
    </div>
  );
}

function Share({ link }: { link: string }) {
  const { copied, hint, copy, share } = useShareLink(link);

  return (
    <div className="flex flex-col gap-ds-2">
      <div className="flex h-[54px] items-center gap-ds-2 rounded-ds-sm bw-hair border-border bg-surface-page pl-[15px] pr-[5px]">
        <span className="min-w-0 flex-1 truncate font-body text-[15px] font-extrabold text-ink" title={link}>
          {link.replace(/^https?:\/\//, '')}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? 'Link copied' : 'Copy link'}
          className="ds-press h-[44px] shrink-0 rounded-[6px] border-0 bg-ink px-ds-4 font-body text-[15px] font-extrabold text-white cursor-pointer"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">{copied ? 'Link copied' : ''}</span>
      <Button variant="outline" size="lg" block="always" onClick={() => void share()}>
        <ShareNetwork size={18} weight="bold" aria-hidden /> Share
      </Button>
      {hint ? (
        <p className="m-0 font-body text-[13px] text-ink-muted" role="status">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function Redeem() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const redeem = async () => {
    const trimmed = code.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/credits/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ ok: false, text: json?.error ?? 'That code could not be redeemed.' });
        return;
      }
      setMessage({
        ok: true,
        text: `TT$${Number(json.amount_ttd ?? 0).toFixed(2)} added to your credits${json.campaign ? ` (${json.campaign})` : ''}.`,
      });
      setCode('');
      invalidateCredits();
    } catch {
      setMessage({ ok: false, text: 'Could not reach iTutor. Check your connection.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-ds-2">
      <div className="flex gap-ds-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void redeem();
          }}
          aria-label="Code"
          placeholder="Enter code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={32}
          className="h-[50px] min-w-0 flex-1 rounded-ds-sm bw-hair border-border-strong bg-surface-card px-[15px] font-display text-[15px] font-bold uppercase tracking-[1.2px] text-ink placeholder:text-[#757575]"
        />
        {/* Disabled only while the field is empty (owner, 13 Dec: it read as
            greyed out). A second press while one is in flight is ignored by
            redeem() itself, so the button keeps its normal look meanwhile. */}
        <Button size="lg" className="shrink-0" disabled={!code.trim()} onClick={() => void redeem()}>
          {busy ? 'Redeeming…' : 'Redeem'}
        </Button>
      </div>
      {message ? (
        <p role={message.ok ? 'status' : 'alert'} className={cn('m-0 font-body text-[14px] font-bold', message.ok ? 'text-brand-edge' : 'text-danger')}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

export default function StudentRewardsV2() {
  const router = useRouter();
  const { profile, loading: profileLoading } = useProfile();
  const { data, loading } = useCredits('full', Boolean(profile?.id));
  const [allHistory, setAllHistory] = useState(false);

  useEffect(() => {
    if (profileLoading) return;
    if (!profile || profile.role !== 'student') router.push(nonStudentRedirect(profile));
  }, [profile, profileLoading, router]);

  // Home's "Invite a friend" quest links to #invite. The card only exists once
  // the credits have loaded, so the browser's own jump to the hash finds
  // nothing; scroll to it when it appears.
  const inviteReady = Boolean(data?.available);
  useEffect(() => {
    if (!inviteReady || window.location.hash !== '#invite') return;
    document.getElementById('invite')?.scrollIntoView({ block: 'start' });
  }, [inviteReady]);

  const title = <h1 className="ds-page-title m-0 font-display font-extrabold text-ink">Credits</h1>;

  if ((loading || profileLoading) && !data) {
    return (
      <div className="flex flex-col gap-ds-4" aria-busy>
        {title}
        <div className="h-[190px] animate-pulse rounded-ds-card bg-surface-sunken" />
        <div className="h-[320px] animate-pulse rounded-ds-card bg-surface-sunken" />
      </div>
    );
  }

  if (!data?.available) {
    return (
      <div className="flex flex-col gap-ds-4">
        {title}
        <Card title="Credits are not available yet" body="Check back soon." />
      </div>
    );
  }

  const programme = data.programme!;
  const wallet = data.wallet ?? { available: 0, pending: 0, reserved: 0 };
  const history = data.history ?? [];
  const friends = data.friends ?? [];
  const inviting = programme.referrals_enabled && Boolean(data.referral) && !data.suspended;
  const reward = formatTtd(programme.credit_value_ttd, { compact: true });
  const required = Math.max(1, programme.referrals_required);
  const done = Math.min(data.progress?.toward_next ?? 0, required);
  const shownHistory = allHistory ? history : history.slice(0, 6);

  return (
    <div className="flex flex-col gap-ds-4">
      {title}

      {data.suspended ? (
        <Card tone="alert" title="Credits are paused" body="This account is suspended, so credits cannot be earned or spent right now." />
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-ds-4 lg:grid-cols-2">
        <div className="flex flex-col gap-ds-4">
          {/* Balance — frame 2:2030 */}
          <section className="flex flex-col gap-[14px] rounded-ds-card bg-ink p-[18px]" aria-label="Your credits">
            <div className="flex items-start justify-between gap-ds-3">
              <div className="flex min-w-0 flex-col gap-ds-1">
                <span className="font-body text-[12px] font-extrabold uppercase tracking-[1.2px] text-brand">Your credits</span>
                <span className="font-display text-[40px] font-black leading-[40px] tabular-nums text-accent-yellow">
                  {whole(wallet.available)}
                </span>
              </div>
              <span className="flex size-[52px] shrink-0 items-center justify-center rounded-ds-card bg-accent-yellow text-ink shadow-[0_4px_0_#b98500]">
                <Gift size={28} weight="bold" aria-hidden />
              </span>
            </div>
            {wallet.pending > 0 || wallet.reserved > 0 ? (
              <div className="flex flex-col">
                {wallet.pending > 0 ? <SummaryRow tone="ink" label="On the way" value={fmtCredits(wallet.pending)} /> : null}
                {wallet.reserved > 0 ? <SummaryRow tone="ink" label="Held for a payment" value={fmtCredits(wallet.reserved)} /> : null}
              </div>
            ) : null}
            <p className="m-0 font-body text-[15px] text-[#c3d3c8]">
              {wallet.available > 0
                ? 'Pays for one whole class payment.'
                : wallet.pending > 0 && programme.hold_days > 0
                  ? `New rewards become spendable ${plural(programme.hold_days, 'day')} after your friend pays.`
                  : 'Invite friends or redeem a code to earn credits.'}
            </p>
            {!data.suspended && wallet.available > 0 ? (
              <button
                type="button"
                onClick={() => router.push('/student/find-tutors')}
                className="ds-press h-12 w-full rounded-ds-sm border-0 bg-brand font-body text-[16px] font-extrabold text-ink shadow-[0_4px_0_#199356] cursor-pointer"
              >
                Use on a class
              </button>
            ) : null}
          </section>

          {/* Invite — frame 2:2049 */}
          {inviting ? (
            <section id="invite" className="flex scroll-mt-[72px] flex-col gap-[14px] rounded-ds-card bw-bold border-ink bg-surface-card p-[18px]">
              <div className="flex items-baseline justify-between gap-ds-3">
                <h2 className="m-0 font-display text-[20px] font-extrabold leading-[23px] text-ink">
                  {required === 1 ? `Invite a friend, earn ${reward}` : `Invite ${required}, earn ${reward}`}
                </h2>
                {required > 1 ? (
                  <span className="shrink-0 font-display text-[15px] font-extrabold tabular-nums text-ink">
                    {done} / {required}
                  </span>
                ) : null}
              </div>

              {required > 1 && required <= 6 ? (
                <FriendTiles link={data.referral!.link} required={required} done={done} reward={reward} />
              ) : null}

              <ol className="m-0 flex list-none flex-col p-0">
                {[
                  { n: 1, title: 'Share your link', detail: 'Tap Share, or copy the link' },
                  {
                    n: 2,
                    title: 'A friend joins a class',
                    detail: `They pay at least ${formatTtd(programme.min_qualifying_cash_ttd, { compact: true })} by card`,
                  },
                  {
                    n: 3,
                    title: `You get ${reward}`,
                    detail: required === 1 ? 'For every friend who joins' : `For every ${required} friends who join`,
                  },
                ].map((s, i) => (
                  <li key={s.n} className={cn('flex min-h-[56px] items-center gap-ds-3 py-ds-2', i > 0 && 'bw-t-hair border-line-soft')}>
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-[6px] font-display text-[15px] font-black',
                        s.n === 3 ? 'bg-accent-yellow text-ink' : 'bg-ink text-brand'
                      )}
                    >
                      {s.n}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-body text-[16px] font-extrabold text-ink">{s.title}</span>
                      <span className="block font-body text-[14px] text-ink-muted">{s.detail}</span>
                    </span>
                  </li>
                ))}
              </ol>

              <Share link={data.referral!.link} />
            </section>
          ) : null}
        </div>

        <div className="flex flex-col gap-ds-4">
          {programme.campaign_codes_enabled && !data.suspended ? (
            <Panel title="Have a code?">
              <Redeem />
            </Panel>
          ) : null}

          {friends.length > 0 ? (
            <Panel title="Your friends" aside={<span className="font-body text-[14px] text-ink-muted">{friends.length}</span>}>
              <ul className="m-0 flex list-none flex-col p-0">
                {friends.map((f, i) => (
                  <li key={i} className={cn('flex items-center justify-between gap-ds-3 py-ds-2', i > 0 && 'bw-t-hair border-line-soft')}>
                    <span className="min-w-0">
                      <span className="block truncate font-body text-[16px] font-extrabold text-ink">{f.name}</span>
                      <span className="block font-body text-[14px] text-ink-muted">Joined {fmtDate(f.at)}</span>
                    </span>
                    <span className="shrink-0 font-body text-[14px] font-extrabold text-ink">{FRIEND[f.status] ?? f.status}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel title="History">
            {history.length === 0 ? (
              <p className="m-0 font-body text-[15px] text-ink-muted">
                No credits yet.{inviting ? ' Share your link and you earn credits when friends join a class.' : ''}
              </p>
            ) : (
              <>
                <ul className="m-0 flex list-none flex-col p-0">
                  {shownHistory.map((h, i) => (
                    <li key={h.id} className={cn('flex min-h-[64px] items-center gap-ds-3 py-ds-2', i > 0 && 'bw-t-hair border-line-soft')}>
                      <span
                        className={cn(
                          'flex size-10 shrink-0 items-center justify-center rounded-ds-sm',
                          h.amount >= 0 ? 'bg-accent-yellow text-ink' : 'bg-surface-sunken text-ink'
                        )}
                      >
                        <Plus size={20} weight="bold" aria-hidden className={h.amount < 0 ? 'rotate-45' : undefined} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-body text-[16px] font-extrabold text-ink">{h.label}</span>
                        <span className="block font-body text-[14px] text-ink-muted">
                          {fmtDate(h.at)}
                          {h.detail ? ` · ${h.detail}` : ''}
                          {h.status !== 'done' ? ' · pending' : ''}
                        </span>
                      </span>
                      <span className={cn('shrink-0 font-display text-[16px] font-extrabold tabular-nums', h.amount > 0 ? 'text-brand-edge' : 'text-ink')}>
                        {h.amount > 0 ? '+' : h.amount < 0 ? '−' : ''}
                        {whole(Math.abs(h.amount))}
                      </span>
                    </li>
                  ))}
                </ul>
                {history.length > 6 ? (
                  <button
                    type="button"
                    onClick={() => setAllHistory((v) => !v)}
                    className="ds-link min-h-[44px] self-start border-0 bg-transparent p-0 font-body text-[15px] font-extrabold text-brand-edge cursor-pointer"
                  >
                    {allHistory ? 'Show less' : `Show all ${history.length}`}
                  </button>
                ) : null}
              </>
            )}
          </Panel>

          {/* Good to know — frame 2:2161 */}
          <Panel title="How credits work">
            <dl className="m-0 flex flex-col">
              {[
                { k: 'Pays for', v: 'One whole payment', bad: false },
                { k: 'Part payments', v: 'Not allowed', bad: true },
                { k: 'New subscriptions', v: "Can't start one", bad: true },
                { k: 'Your tutor', v: 'Still paid in full', bad: false },
              ].map((r, i) => (
                <div key={r.k} className={cn('flex min-h-[52px] items-center justify-between gap-ds-3 py-ds-4', i > 0 && 'bw-t-hair border-line-soft')}>
                  <dt className="font-body text-[15px] text-ink-muted">{r.k}</dt>
                  <dd className={cn('m-0 text-right font-body text-[15px] font-extrabold', r.bad ? 'text-danger' : 'text-ink')}>{r.v}</dd>
                </div>
              ))}
            </dl>
            <p className="m-0 font-body text-[13px] text-ink-muted">
              Credits have no cash value, cannot be transferred, and can be taken back if a payment is refunded or for misuse.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}

// The new-system invite link and code box, shared with ParentRewardsV2.
export { Share as CreditsShareV2, Redeem as CreditsRedeemV2 };
