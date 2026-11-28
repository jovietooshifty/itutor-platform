'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, ChevronRight, AlertCircle, Check, GraduationCap, Receipt, Search, UserPlus, Settings2 } from 'lucide-react';
import { useProfile } from '@/lib/hooks/useProfile';
import ParentShell from '@/components/parent/ParentShell';
import AttentionCard from '@/components/parent/AttentionCard';
import { cn } from '@/lib/utils';
import { supabase } from '@/lib/supabase/client';
import CampaignDashboardBanner from '@/components/classMatchWeek/CampaignDashboardBanner';
import CampaignJoinCard from '@/components/classMatchWeek/CampaignJoinCard';
import DashboardRewardsCard from '@/components/credits/DashboardRewardsCard';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import ParentV2Shell from '@/components/parent/v2/ParentV2Shell';
import { parentInitials } from '@/components/parent/v2/initials';
import ParentHomeV2 from '@/components/parent/v2/ParentHomeV2';
import ApprovedAwaitingPaymentCard from '@/components/classes/ApprovedAwaitingPaymentCard';
import ParentOwnClassesCard from '@/components/parent/ParentOwnClassesCard';

type ChildData = {
  id: string; name: string; initials: string; hue: number;
  activeClasses: number; pendingCount: number;
};

export default function ParentDashboardPage() {
  // The old dark dashboard stays the default. isNewUiEnabled() reads a
  // NEXT_PUBLIC_ variable, so this resolves at build time and the two trees
  // never alternate between renders — no hook-order hazard from the branch.
  return isNewUiEnabled() ? <ParentHomeV2Route /> : <ParentShell><DashboardContent /></ParentShell>;
}

/** Figma 160:1828 / 160:2057 / 160:2208 — see components/parent/v2. */
function ParentHomeV2Route() {
  const { profile } = useProfile();
  const name = profile?.display_name || profile?.full_name || '';
  const firstName = name.split(' ')[0] || 'there';
  const initials = parentInitials(profile);

  return (
    <ParentV2Shell initials={initials} width="wide">
      {/* Same two cards as the old dashboard: a child the tutor approved for a
          paid class (Pay now), and classes this parent account joined itself.
          Both render nothing when empty. */}
      <div className="mb-ds-card flex w-full max-w-[720px] flex-col gap-ds-card empty:hidden">
        <ApprovedAwaitingPaymentCard variant="parent" />
        <ParentOwnClassesCard />
      </div>
      <ParentHomeV2 firstName={firstName} />
    </ParentV2Shell>
  );
}

function DashboardContent() {
  const { profile } = useProfile();
  const [children, setChildren] = useState<ChildData[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchChildren = async () => {
    try {
      // Server-side (service client): child class counts aren't readable by the
      // parent from the browser due to RLS on group_members.
      const res = await fetch('/api/parent/children/summary', { cache: 'no-store' });
      const data = res.ok ? await res.json() : { children: [] };
      const mapped: ChildData[] = (data.children ?? []).map((c: any) => {
        const initials = c.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase();
        const hue = [145, 200, 30, 280, 350][c.name.charCodeAt(0) % 5];
        return { id: c.id, name: c.name, initials, hue, activeClasses: c.activeClasses, pendingCount: c.pendingCount };
      });
      setChildren(mapped);
    } catch { setChildren([]); } finally { setLoading(false); }
  };

  useEffect(() => { if (profile?.id) fetchChildren(); }, [profile?.id]);

  const firstName = (profile?.display_name || profile?.full_name || 'there').split(' ')[0];
  const totalActive = children.reduce((n, c) => n + c.activeClasses, 0);
  const totalPending = children.reduce((n, c) => n + c.pendingCount, 0);

  return (
    <div className="space-y-6">
      {/* Parents were never blocked from the campaign — they just had nothing
          inviting them into it. Renders nothing when none is live or once joined. */}
      {/* A reserved taster comes first: the join click is the one tap the
          campaign is judged on, and it must never sit below the banner that
          invites people to reserve one they already have. Renders nothing
          without a reservation. */}
      <CampaignJoinCard />
      <CampaignDashboardBanner />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Parent dashboard</div>
          <h1 className="text-2xl lg:text-3xl font-bold text-ink mt-1">Welcome back, {firstName}</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage your children&apos;s classes, feedback and billing.</p>
        </div>
        {/* Browsing starts here rather than from a permanent sidebar slot, per the
            kit: it is neutral and occasional, not somewhere a parent lives. This
            is also what keeps /parent/classes reachable now that Find Classes has
            left the nav. */}
        <Link
          href="/parent/classes"
          className="inline-flex shrink-0 items-center gap-2 self-start rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-[#0d2318] hover:bg-brand-deep sm:self-auto"
        >
          <Search className="size-4" /> Find a class
        </Link>
      </div>

      {/* iTutor credits: balance and the referral link. Nothing until the
          programme is live or there is a balance. */}
      <DashboardRewardsCard />

      {/* A tutor approved a child's request for a paid class; the place is not
          theirs until it is paid for. */}
      <ApprovedAwaitingPaymentCard variant="parent" />

      {/* Classes this parent account is in itself (joined via a share link).
          Renders nothing for a parent who only enrols children. */}
      <ParentOwnClassesCard />

      {/* §9.1's dominant element, above the tiles. A pending approval closes two
          hours before the class and sends no email when it lapses, so it cannot
          sit below a stats row. The child tiles below are kept — this combines
          with them rather than replacing them. */}
      <AttentionCard
        nextClassLine={
          children.length > 0
            ? `Nothing needs you. ${children.length === 1 ? children[0].name.split(' ')[0] + ' has' : 'Your children have'} ${totalActive} active ${totalActive === 1 ? 'class' : 'classes'}.`
            : null
        }
      />

      {children.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          {[['Children', children.length], ['Active classes', totalActive], ['Pending', totalPending]].map(([l, v]) => (
            <div key={l as string} className="rounded-2xl bg-background border border-border p-4">
              <div className="text-[10px] uppercase tracking-wider font-bold text-muted-foreground">{l}</div>
              <div className="text-2xl font-bold text-ink mt-1">{v}</div>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">{[1,2].map(i=><div key={i} className="h-36 rounded-2xl bg-muted animate-pulse"/>)}</div>
      ) : children.length === 0 ? (
        <div className="rounded-3xl border-2 border-dashed border-border bg-card/50 p-10 text-center">
          <div className="mx-auto size-12 rounded-2xl bg-brand-soft text-brand-deep grid place-items-center mb-4">
            <GraduationCap className="size-5" />
          </div>
          <h2 className="font-bold text-ink">No children linked yet</h2>
          <p className="text-sm text-muted-foreground mt-1 max-w-sm mx-auto">Link your child's student account to manage their classes and payments.</p>
          <Link href="/parent/children" className="mt-5 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-brand text-[#0d2318] text-sm font-semibold hover:bg-brand-deep">
            <Plus className="size-4" /> Invite a child
          </Link>
          <div className="mt-6 flex justify-center gap-4 text-xs">
            <Link href="/parent/billing" className="inline-flex items-center gap-1 text-muted-foreground hover:text-ink"><Receipt className="size-3.5" /> Billing</Link>
          </div>
        </div>
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-ink">My children</h2>
            <Link href="/parent/children" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand text-[#0d2318] text-sm font-semibold hover:bg-brand-deep">
              <Plus className="size-4" /> Invite a child
            </Link>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {children.map((c) => (
              <Link key={c.id} href={`/parent/children/${c.id}`}
                className="group rounded-2xl bg-background border border-border p-5 hover:border-brand-deep/40 hover:shadow-card transition">
                <div className="flex items-start gap-3">
                  <div className="size-12 rounded-full grid place-items-center font-bold text-ink shrink-0 text-lg"
                    style={{ background: `oklch(0.85 0.1 ${c.hue})` }}>{c.initials}</div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-bold text-ink truncate">{c.name}</h3>
                      <ChevronRight className="size-4 text-muted-foreground group-hover:translate-x-0.5 transition" />
                    </div>
                  </div>
                </div>
                <div className="mt-4 pt-3 border-t border-border flex items-center gap-3 text-xs">
                  {c.activeClasses > 0
                    ? <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold"><Check className="size-3.5" /> {c.activeClasses} active class{c.activeClasses !== 1 ? 'es' : ''}</span>
                    : <span className="inline-flex items-center gap-1 text-muted-foreground"><GraduationCap className="size-3.5" /> No classes yet</span>}
                  {c.pendingCount > 0 && <span className="inline-flex items-center gap-1 text-amber-700 font-semibold"><AlertCircle className="size-3.5" /> {c.pendingCount} pending</span>}
                </div>
                {/* An explicit CTA. The whole card was already a link, but a card
                    that merely highlights on hover does not tell a parent that
                    schedule, classes, messages and billing live behind it. */}
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-ink group-hover:border-brand-deep/40 group-hover:bg-muted/50">
                  <Settings2 className="size-3.5" /> Manage child
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* The kit's LinkChildRow: inline on the dashboard, not only buried on
          /parent/children. A parent with one child linked and a second to add
          should not have to go looking for the form. */}
      {children.length > 0 && (
        <Link
          href="/parent/children"
          className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-border bg-background p-5 hover:border-brand-deep/40"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-deep">
            <UserPlus className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-ink">Link another child</span>
            <span className="block text-xs text-muted-foreground">
              We email them a secure link. They appear here once they accept — you cannot add a child
              without their agreement.
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {/* The kit's ActivityFeed. Collapsed by default: it is history, not a task,
          and expanding it is a deliberate act rather than something competing
          with the attention card above. */}
      {children.length > 0 && <ActivityFeed />}
    </div>
  );
}

// AddChildModal (parent-creates-credentials) removed — linking is now invite +
// student consent, handled on /parent/children. See app/api/parent/invite-child.

/**
 * Recent activity — the kit's ActivityFeed.
 *
 * Reads the notifications the parent has already received rather than assembling
 * a second history from bookings and payments. Two reasons: it cannot drift from
 * what they were actually told, and anything that never generated a notification
 * has no business appearing here as though it did.
 */
function ActivityFeed() {
  const { profile } = useProfile();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<
    { id: string; title: string; message: string | null; created_at: string; link: string | null }[]
  >([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open || loaded || !profile?.id) return;
    (async () => {
      const { data } = await supabase
        .from('notifications')
        .select('id, title, message, created_at, link')
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(12);
      setItems((data ?? []) as never);
      setLoaded(true);
    })();
  }, [open, loaded, profile?.id]);

  return (
    <section className="rounded-2xl border border-border bg-background p-5">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 text-left"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          <Receipt className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">Recent activity</span>
          <span className="block text-xs text-muted-foreground">
            Requests, payments and feedback
          </span>
        </span>
        <ChevronRight
          className={cn('size-4 shrink-0 text-muted-foreground transition', open && 'rotate-90')}
        />
      </button>

      {open && (
        <div className="mt-3 border-t border-border pt-3">
          {!loaded ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : items.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nothing yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((n) => {
                const row = (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-ink">{n.title}</span>
                      {n.message && (
                        <span className="block text-xs text-muted-foreground">{n.message}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {new Date(n.created_at).toLocaleDateString('en-TT', {
                        day: 'numeric',
                        month: 'short',
                        timeZone: 'America/Port_of_Spain',
                      })}
                    </span>
                  </>
                );
                return (
                  <li key={n.id} className="py-2.5">
                    {n.link ? (
                      <Link href={n.link} className="flex items-start gap-3 hover:opacity-80">
                        {row}
                      </Link>
                    ) : (
                      <div className="flex items-start gap-3">{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
