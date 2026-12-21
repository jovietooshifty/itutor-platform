'use client';

/**
 * ParentSettingsV2 — frame `160:7981` (phone `160:7984`), read from Figma.
 *
 * NOW THE ACCOUNT TAB'S ROOT (QA handoff §1). The frame draws a "Home" back
 * link and no tab bar, from when Settings was a detail screen off the account
 * sheet. The handoff overrides that: the fifth tab is Account, it lands here,
 * so this screen shows the nav and has no back link. Deliberate deviation.
 *
 * THE LIST IS SIX ROWS, as drawn: Profile, Payment methods, Notifications,
 * Security, Billing, Help and support — each opening its own screen (no more
 * ?section= switcher). Above it sit two cards: the parent's own account
 * (which also opens Profile) and one per linked child.
 *
 * ONE DELIBERATE ADDITION, flagged rather than hidden. Calendar, Feedback,
 * Messages and Rewards are real routes with no frame in this file. The old
 * sidebar carried them; the five-tab bar does not. Matching the frame exactly
 * would leave live screens reachable only by typing a URL, so they are in a
 * second group, visually separate (PROVISIONAL), until a frame says otherwise.
 *
 * 13 DEC 2026 (owner, P11):
 * - "Billing · Receipts" is gone: Billing is half of the Classes tab now, and
 *   Messages is a tab of its own, so neither is listed here twice.
 * - Every row has its own icon. Calendar drew the graduation cap (Classes'),
 *   Rewards the card (Billing's), Feedback and Messages the same bubble. The
 *   DS icon set has no calendar, gift or clipboard, so those three come from
 *   Phosphor directly, as the receipt here always did.
 * - Privacy Policy, Terms of Service and the parent terms sit in their own block.
 * - Delete account: two steps (what it does, then type DELETE), then
 *   POST /api/account/delete { confirm: 'DELETE' } and sign out.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import ReplayTourLink from '@/components/welcome/ReplayTourLink';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase/client';
import { useProfile } from '@/lib/hooks/useProfile';
import { CalendarBlank, ClipboardText, FileText, Gift, ShieldCheck, SignOut, Trash } from '@phosphor-icons/react';
import { Button } from '@/components/ui';
import { Sheet } from './Sheet';
import { FormError } from './accountKit';
import { DsIcon, type IconName } from '@/components/ui/icons';
import { rewardsVisible, useCredits } from '@/lib/credits/useCredits';
import '@/components/ui/ds-tokens.css';

type Child = { id: string; name: string };

/** DS icon names, plus the few Phosphor glyphs the DS set does not have. */
type RowIcon = IconName | 'calendar' | 'feedback' | 'gift' | 'privacy' | 'terms';

type RowDef = { href: string; icon: RowIcon; label: string; detail: string };

const ROWS: RowDef[] = [
  { href: '/parent/profile', icon: 'profile', label: 'Profile', detail: 'Name, username, email' },
  { href: '/parent/settings/payment-methods', icon: 'billing', label: 'Payment methods', detail: 'Cards on file' },
  { href: '/parent/settings/notifications', icon: 'bell', label: 'Notifications', detail: 'Classes and payments' },
  { href: '/parent/settings/security', icon: 'lock', label: 'Security', detail: 'Password' },
];

// See the header note: real routes with no frame in this file. PROVISIONAL.
const UNFRAMED: RowDef[] = [
  { href: '/parent/calendar', icon: 'calendar', label: 'Calendar', detail: 'Every session in one place' },
  { href: '/parent/feedback', icon: 'feedback', label: 'Feedback', detail: 'Reports from your tutors' },
];

// One group: Help and support, the policies, and deleting the account.
const POLICIES: RowDef[] = [
  { href: '/parent/help', icon: 'help', label: 'Help and support', detail: 'Contact the iTutor team' },
  { href: '/privacy', icon: 'privacy', label: 'Privacy Policy', detail: 'How we handle your data' },
  { href: '/terms', icon: 'terms', label: 'Terms of Service', detail: 'The rules for using iTutor' },
  { href: '/terms/parent', icon: 'terms', label: 'Parent terms', detail: 'Paying for and managing a child account' },
];

function RowGlyph({ icon }: { icon: RowIcon }) {
  switch (icon) {
    case 'calendar':
      return <CalendarBlank size={22} aria-hidden />;
    case 'feedback':
      return <ClipboardText size={22} aria-hidden />;
    case 'gift':
      return <Gift size={22} aria-hidden />;
    case 'privacy':
      return <ShieldCheck size={22} aria-hidden />;
    case 'terms':
      return <FileText size={22} aria-hidden />;
    default:
      return <DsIcon name={icon} size={22} />;
  }
}

function Row({
  icon,
  label,
  detail,
  onClick,
  first,
}: {
  icon: RowDef['icon'];
  label: string;
  detail: string;
  onClick: () => void;
  first: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-[56px] w-full items-center gap-ds-3 px-ds-card py-ds-3 text-left',
        'border-0 bg-transparent cursor-pointer',
        'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink',
        !first && 'bw-t-hair border-line-soft'
      )}
    >
      <span className="shrink-0 text-ink">
        <RowGlyph icon={icon} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-display text-[15px] font-extrabold leading-[19px] text-ink">{label}</span>
        <span className="truncate font-body text-[13px] text-ink-muted">{detail}</span>
      </span>
      <span className="shrink-0 text-ink-muted">
        <DsIcon name="chevron" size={18} />
      </span>
    </button>
  );
}

function AccountCard({
  initials,
  tone,
  title,
  detail,
  onClick,
}: {
  initials: string;
  tone: 'ink' | 'brand';
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-ds-3 rounded-ds-card bw-hair border-border bg-surface-card p-ds-card text-left',
        'cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
      )}
    >
      <span
        className={cn(
          'flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-ds-sm',
          'font-display text-[15px] font-extrabold',
          tone === 'ink' ? 'bg-ink text-brand' : 'bg-brand text-ink'
        )}
      >
        {initials}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-display text-[15px] font-extrabold leading-[19px] text-ink">{title}</span>
        <span className="truncate font-body text-[13px] text-ink-muted">{detail}</span>
      </span>
      <span className="shrink-0 text-ink-muted">
        <DsIcon name="chevron" size={18} />
      </span>
    </button>
  );
}

export function ParentSettingsV2() {
  const router = useRouter();
  const { profile } = useProfile();
  const credits = useCredits('lite');
  const [children, setChildren] = useState<Child[]>([]);

  useEffect(() => {
    if (!profile?.id) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('parent_child_links')
        .select('child_id, child:profiles!parent_child_links_child_id_fkey(id, full_name, display_name)')
        .eq('parent_id', profile.id);
      if (cancelled) return;
      const rows = (data ?? []).map((r: { child: unknown }) => {
        const c = (Array.isArray(r.child) ? r.child[0] : r.child) as
          | { id?: string; full_name?: string; display_name?: string }
          | null;
        return { id: c?.id ?? '', name: c?.display_name || c?.full_name || 'Child' };
      });
      setChildren(rows.filter((r) => r.id));
    })();
    return () => {
      cancelled = true;
    };
  }, [profile?.id]);

  const name = profile?.display_name || profile?.full_name || 'Your account';
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w: string) => w[0] ?? '')
    .join('')
    .toUpperCase();

  const rows: RowDef[] = rewardsVisible(credits.data)
    ? [...UNFRAMED, { href: '/parent/rewards', icon: 'gift', label: 'Rewards', detail: 'Your iTutor credits' }]
    : UNFRAMED;

  return (
    <div className="flex flex-col gap-ds-4">
      <h1 className="ds-page-title">Settings</h1>

      <AccountCard
        initials={initials || 'A'}
        tone="ink"
        title={name}
        detail={profile?.email ?? ''}
        onClick={() => router.push('/parent/profile')}
      />

      {children.map((c) => (
        <AccountCard
          key={c.id}
          initials={(c.name[0] ?? 'C').toUpperCase()}
          tone="brand"
          title={c.name}
          detail="Linked student account"
          onClick={() => router.push(`/parent/children/${c.id}`)}
        />
      ))}

      <div className="flex flex-col rounded-ds-card bw-hair border-border bg-surface-card">
        {ROWS.map((r, i) => (
          <Row
            key={r.href + r.label}
            icon={r.icon}
            label={r.label}
            detail={r.detail}
            first={i === 0}
            onClick={() => router.push(r.href)}
          />
        ))}
      </div>

      {rows.length > 0 ? (
        <div className="flex flex-col rounded-ds-card bw-hair border-border bg-surface-card">
          {rows.map((r, i) => (
            <Row
              key={r.href}
              icon={r.icon}
              label={r.label}
              detail={r.detail}
              first={i === 0}
              onClick={() => router.push(r.href)}
            />
          ))}
        </div>
      ) : null}

      <div className="flex flex-col rounded-ds-card bw-hair border-border bg-surface-card">
        {POLICIES.map((r, i) => (
          <Row
            key={r.href}
            icon={r.icon}
            label={r.label}
            detail={r.detail}
            first={i === 0}
            onClick={() => router.push(r.href)}
          />
        ))}
      </div>

      {/* As on the student settings page: an outlined Log out button, then a
          small Delete account link beneath it (Terms and Privacy are already
          in the group above). */}
      <div className="flex flex-col gap-[10px] pt-ds-1">
        <ReplayTourLink role="parent" />
        <button
          type="button"
          onClick={async () => {
            await supabase.auth.signOut();
            router.push('/login');
          }}
          className={cn(
            'ds-press flex h-[50px] w-full items-center justify-center gap-ds-2 rounded-ds-sm bw-bold border-danger bg-surface-card',
            'font-body text-[16px] font-extrabold text-danger cursor-pointer',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        >
          <SignOut size={18} weight="bold" aria-hidden />
          Log out
        </button>
        <div className="flex items-center">
          <DeleteAccount />
        </div>
      </div>
    </div>
  );
}

/**
 * Delete account, in two steps: what happens, then type DELETE. The endpoint is
 * the shared one every role uses (POST /api/account/delete, body
 * { confirm: 'DELETE' } → 200 { ok: true } | 4xx { error }). On success the
 * session is signed out and the parent lands on the login page.
 */
function DeleteAccount({ row }: { row?: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<null | 'explain' | 'confirm'>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setStep(null);
    setTyped('');
    setError(null);
  };

  const submit = async () => {
    if (typed.trim().toUpperCase() !== 'DELETE') return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'DELETE' }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        setError(
          typeof json?.error === 'string' && json.error
            ? json.error
            : 'Your account was not deleted. Try again, or contact support from Help.'
        );
        setBusy(false);
        return;
      }
      await supabase.auth.signOut().catch(() => {});
      router.replace('/login');
    } catch {
      setError('Your account was not deleted. Check your connection and try again.');
      setBusy(false);
    }
  };

  return (
    <>
      {row ? (
        <button
          type="button"
          onClick={() => setStep('explain')}
          className={cn(
            'flex min-h-[56px] w-full items-center gap-ds-3 bw-t-hair border-line-soft bg-transparent px-ds-card py-ds-3 text-left',
            'cursor-pointer focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        >
          <span className="shrink-0 text-danger">
            <Trash size={22} aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-display text-[15px] font-extrabold leading-[19px] text-danger">Delete account</span>
            <span className="truncate font-body text-[13px] text-ink-muted">Permanently remove your account</span>
          </span>
          <span className="shrink-0 text-ink-muted">
            <DsIcon name="chevron" size={18} />
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setStep('explain')}
          className={cn(
            'flex min-h-[44px] items-center border-0 bg-transparent p-0',
            'font-body text-[14px] font-extrabold text-danger cursor-pointer',
            'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink'
          )}
        >
          Delete account
        </button>
      )}

      <Sheet
        open={step === 'explain'}
        onClose={close}
        title="Delete your account?"
        footer={
          <>
            <Button variant="danger" size="lg" block onClick={() => setStep('confirm')}>
              Continue
            </Button>
            <Button variant="outline" size="lg" block onClick={close}>
              Keep my account
            </Button>
          </>
        }
      >
        <ul className="m-0 flex list-disc flex-col gap-ds-2 pl-ds-5 font-body text-[14px] text-ink">
          <li>Your parent account is deleted and you are signed out.</li>
          <li>Your children keep their own student accounts.</li>
          <li>If there are payment records we must keep, we tell you on the next step and nothing is deleted.</li>
          <li>This cannot be undone.</li>
        </ul>
      </Sheet>

      <Sheet
        open={step === 'confirm'}
        onClose={close}
        title="Type DELETE to confirm"
        footer={
          <>
            <Button
              variant="danger"
              size="lg"
              block
              disabled={busy || typed.trim().toUpperCase() !== 'DELETE'}
              onClick={() => void submit()}
            >
              {busy ? 'Deleting…' : 'Delete my account'}
            </Button>
            <Button variant="outline" size="lg" block disabled={busy} onClick={close}>
              Cancel
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-ds-2">
          <span className="font-body text-[14px] text-ink">This permanently deletes your iTutor parent account.</span>
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="DELETE"
            aria-label="Type DELETE to confirm"
            className="h-12 w-full rounded-ds-card bw-hair border-ink bg-surface-card px-ds-card font-display text-[16px] font-extrabold text-ink placeholder:font-body placeholder:font-normal placeholder:text-ink-muted"
          />
        </label>
        {error ? <FormError>{error}</FormError> : null}
      </Sheet>
    </>
  );
}

export default ParentSettingsV2;
