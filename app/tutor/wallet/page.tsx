'use client';
// Wallet: earnings from completed sessions, transaction history and statements.
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Wallet, TrendingUp, Search, Banknote, Users, AlertCircle, Receipt,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProfile } from '@/lib/hooks/useProfile';
import { supabase } from '@/lib/supabase/client';
import TutorShell from '@/components/tutor/TutorShell';
import PayoutSetupModal from '@/components/tutor/PayoutSetupModal';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import TutorWalletV2 from '@/components/tutor/v2/TutorWalletV2';

type Tab = 'overview' | 'transactions' | 'statements';

type HistoryStatus = 'in_escrow' | 'awaiting_transfer' | 'paid' | 'reversed' | 'under_review' | 'unknown';

interface WalletHistoryRow {
  ledger_id: string;
  session_id: string;
  amount_ttd: number;
  /** Frozen USD payout value (migration 260). Null for TTD rows. */
  amount_usd?: number | null;
  payout_currency?: 'TTD' | 'USD';
  status: HistoryStatus;
  ledger_status: string;
  created_at: string;
  released_at: string | null;
  batch_id: string | null;
  scheduled_start_at: string | null;
  charge_amount_ttd: number | null;
  platform_fee_ttd: number | null;
  student_id: string | null;
  student_name: string | null;
  student_avatar_url: string | null;
  subject_name: string | null;
  source_type?: 'session' | 'subscription';
}

interface PendingDeduction {
  id: string;
  amount_ttd: number;
  reason: string;
  status: string;
  created_at: string;
  source_enrollment_id: string | null;
  source_subscription_payment_id: string | null;
}

interface WalletPayload {
  /** A slice OF balances.pending_ttd — never add it to a total. */
  secured_held?: { totalTtd: number; students: number; earliestRelease: string | null };
  balances: {
    pending_ttd: number;
    available_ttd: number;
    lifetime_paid_ttd: number;
    held_ttd: number;
    last_updated: string | null;
    pending_deductions_ttd?: number;
  };
  pending_deductions: PendingDeduction[];
  history: WalletHistoryRow[];
  payout_currency?: 'TTD' | 'USD';
  fx_rate?: { rate_date: string; ttd_per_usd: number; published_date: string | null } | null;
  /** Totals of USD-stamped ledger rows only. */
  usd?: {
    pending_usd: number;
    available_usd: number;
    lifetime_paid_usd: number;
    held_usd: number;
    awaiting_rate_ttd: number;
    open_ttd: number;
  };
}

interface StudentBreakdownRow {
  studentId: string;
  name: string;
  avatarUrl: string | null;
  totalPaid: number;
  groupsCount: number;
  oneOnOneCount: number;
  upcomingCount: number;
  projectedUpcoming: number;
}

interface UpcomingSession {
  studentId: string;
  payout: number;
}

const UPCOMING_STATUSES = ['SCHEDULED', 'JOIN_OPEN'];
const EARNED_LEDGER_STATUSES: HistoryStatus[] = ['in_escrow', 'awaiting_transfer', 'paid'];

function fmtTTD(n: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A ledger row paid in USD whose rate has been frozen. */
function rowIsUsd(r: WalletHistoryRow): boolean {
  return r.payout_currency === 'USD' && r.amount_usd != null;
}

/** The row in the currency it will actually be paid in. */
function fmtRowAmount(r: WalletHistoryRow): string {
  return rowIsUsd(r) ? `US$ ${fmtTTD(r.amount_usd!)}` : `TT$ ${fmtTTD(r.amount_ttd)}`;
}

export default function TutorWalletPage() {
  // New UI (canvas m20 / m20b / d08 / m31) behind NEXT_PUBLIC_NEW_UI_ENABLED; fixed at build time.
  if (isNewUiEnabled()) return <TutorWalletV2 />;
  return (
    <TutorShell>
      <WalletContent />
    </TutorShell>
  );
}

function WalletContent() {
  const router = useRouter();
  const { profile, loading } = useProfile();
  const [tab, setTab] = useState<Tab>('overview');
  const [payoutModalOpen, setPayoutModalOpen] = useState(false);
  const [data, setData] = useState<WalletPayload | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [error, setError] = useState('');
  const [upcoming, setUpcoming] = useState<UpcomingSession[] | null>(null);
  const [upcomingStudents, setUpcomingStudents] = useState<Map<string, { name: string; avatarUrl: string | null }>>(new Map());

  useEffect(() => {
    if (!loading && (!profile || profile.role !== 'tutor')) router.push('/login');
  }, [loading, profile, router]);

  useEffect(() => {
    if (!profile?.id) return;
    fetchWallet();
    fetchUpcoming(profile.id);
  }, [profile?.id]);

  async function fetchWallet() {
    setDataLoading(true);
    setError('');
    try {
      const res = await fetch('/api/tutor/wallet');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load wallet');
      setData(json);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDataLoading(false);
    }
  }

  async function fetchUpcoming(tutorId: string) {
    const now = new Date();
    const nextMonthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const { data: upcomingSessions } = await supabase
      .from('sessions')
      .select('id, payout_amount_ttd, student_id, scheduled_start_at')
      .eq('tutor_id', tutorId)
      .in('status', UPCOMING_STATUSES)
      .gt('scheduled_end_at', now.toISOString())
      .lt('scheduled_start_at', nextMonthEnd.toISOString());

    const rows: UpcomingSession[] = (upcomingSessions ?? [])
      .filter((s: any) => s.student_id)
      .map((s: any) => ({ studentId: s.student_id, payout: Number(s.payout_amount_ttd ?? 0) }));
    setUpcoming(rows);

    const studentIds = Array.from(new Set(rows.map((r) => r.studentId)));
    if (studentIds.length > 0) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('id, full_name, display_name, avatar_url')
        .in('id', studentIds);
      const map = new Map<string, { name: string; avatarUrl: string | null }>();
      (profiles ?? []).forEach((p: any) => {
        map.set(p.id, { name: p.display_name || p.full_name || 'Student', avatarUrl: p.avatar_url ?? null });
      });
      setUpcomingStudents(map);
    } else {
      setUpcomingStudents(new Map());
    }
  }

  const balances = data?.balances;
  const history = data?.history ?? [];

  // USD payouts (migration 260). Settled figures use each row's FROZEN
  // amount_usd. Forward-looking figures (projected, tentative) have no
  // payment date yet, so they are shown as ≈ at today's CBTT rate.
  const usdMode = data?.payout_currency === 'USD';
  const rate = data?.fx_rate?.ttd_per_usd ?? null;
  const usd = data?.usd;
  const approxUsd = (ttd: number) => (rate ? ttd / rate : 0);
  /** Unpaid money earned before switching to USD. Still paid in TTD. */
  const ttdCarryover = Math.max(
    0,
    Math.round(((balances?.available_ttd ?? 0) + (balances?.pending_ttd ?? 0) - (usd?.open_ttd ?? 0)) * 100) / 100,
  );
  /** Per-row value in the display currency, for summaries across rows. */
  const rowDisplayValue = (h: WalletHistoryRow) =>
    !usdMode ? h.amount_ttd : rowIsUsd(h) ? h.amount_usd! : approxUsd(h.amount_ttd);
  const cur = usdMode ? 'US$' : 'TT$';

  const breakdown = useMemo<StudentBreakdownRow[]>(() => {
    const map = new Map<string, StudentBreakdownRow>();
    // Tracks distinct subscription group names per student to compute groupsCount
    const groupNamesByStudent = new Map<string, Set<string>>();

    const ensure = (studentId: string, name: string | null, avatarUrl: string | null): StudentBreakdownRow => {
      let row = map.get(studentId);
      if (!row) {
        row = { studentId, name: name || 'Student', avatarUrl, totalPaid: 0, groupsCount: 0, oneOnOneCount: 0, upcomingCount: 0, projectedUpcoming: 0 };
        map.set(studentId, row);
      } else {
        if (name && row.name === 'Student') row.name = name;
        if (avatarUrl && !row.avatarUrl) row.avatarUrl = avatarUrl;
      }
      return row;
    };

    for (const h of history) {
      if (!h.student_id) continue;
      if (!EARNED_LEDGER_STATUSES.includes(h.status)) continue;
      const row = ensure(h.student_id, h.student_name, h.student_avatar_url);
      row.totalPaid += rowDisplayValue(h);
      if (h.source_type === 'subscription') {
        const key = h.subject_name ?? '__group__';
        if (!groupNamesByStudent.has(h.student_id)) groupNamesByStudent.set(h.student_id, new Set());
        groupNamesByStudent.get(h.student_id)!.add(key);
      } else {
        row.oneOnOneCount += 1;
      }
    }

    // Derive groupsCount from collected distinct group names
    for (const [studentId, groupSet] of groupNamesByStudent) {
      const row = map.get(studentId);
      if (row) row.groupsCount = groupSet.size;
    }

    for (const u of upcoming ?? []) {
      const meta = upcomingStudents.get(u.studentId);
      const row = ensure(u.studentId, meta?.name ?? null, meta?.avatarUrl ?? null);
      row.upcomingCount += 1;
      row.projectedUpcoming += usdMode ? approxUsd(u.payout) : u.payout;
    }

    return Array.from(map.values())
      .filter((r) => r.totalPaid > 0 || r.upcomingCount > 0)
      .sort((a, b) => b.totalPaid + b.projectedUpcoming - (a.totalPaid + a.projectedUpcoming));
  }, [history, upcoming, upcomingStudents, usdMode, rate]);

  const monthEarned = useMemo(() => {
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    return history
      .filter((h) => h.status === 'paid' && h.released_at && new Date(h.released_at).getTime() >= monthStart)
      .reduce((s, h) => s + rowDisplayValue(h), 0);
  }, [history, usdMode, rate]);

  const completedThisMonth = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
    return history
      .filter((h) => {
        if (!EARNED_LEDGER_STATUSES.includes(h.status)) return false;
        const t = new Date(h.scheduled_start_at ?? h.created_at).getTime();
        return t >= monthStart && t < monthEnd;
      })
      .reduce((s, h) => s + h.amount_ttd, 0);
  }, [history]);

  const tentativeThisMonth = useMemo(
    () => (upcoming ?? []).reduce((sum, u) => sum + u.payout, 0),
    [upcoming],
  );

  // Floor: projected can never be less than confirmed ledger balances.
  const projectedThisMonth = useMemo(
    () => Math.max(
      (balances?.pending_ttd ?? 0) + (balances?.available_ttd ?? 0),
      completedThisMonth + tentativeThisMonth,
    ),
    [balances, completedThisMonth, tentativeThisMonth],
  );

  const totalOneOnOneCount = useMemo(
    () => breakdown.reduce((sum, r) => sum + r.oneOnOneCount, 0),
    [breakdown],
  );
  const upcomingCount = upcoming?.length ?? 0;
  const summaryLoading = !data || upcoming === null;

  return (
    <div className="max-w-7xl space-y-6">
      <header>
        <h1 className="text-2xl lg:text-3xl font-bold text-ink">My Wallet</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Earnings tracked from completed sessions. Payouts are sent via bulk bank transfer on the next cycle.
        </p>
      </header>

      {error && (
        <div className="rounded-xl bg-coral/10 border border-coral/30 p-3 text-sm text-coral">{error}</div>
      )}

      <div className="border-b border-border flex items-center gap-6 text-sm overflow-x-auto scrollbar-hide">
        {(['overview', 'transactions', 'statements'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={cn('relative pb-3 font-semibold capitalize whitespace-nowrap transition', tab === t ? 'text-ink' : 'text-muted-foreground hover:text-ink')}>
            {t.replace('-', ' ')}
            {tab === t && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-brand" />}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="rounded-3xl bg-gradient-to-br from-ink to-forest p-6 text-white shadow-pop">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-white/60 font-semibold">
              <Banknote className="size-3.5" /> Awaiting bank transfer
            </div>
            {usdMode ? (
              <>
                <div className="mt-2 text-4xl font-bold tabular-nums">
                  US$ {fmtTTD((usd?.available_usd ?? 0) + (usd?.pending_usd ?? 0))}
                </div>
                <div className="mt-1 text-sm text-white/70">
                  {(usd?.available_usd ?? 0) > 0 || (usd?.pending_usd ?? 0) > 0
                    ? `US$ ${fmtTTD(usd?.available_usd ?? 0)} ready · US$ ${fmtTTD(usd?.pending_usd ?? 0)} in escrow`
                    : 'No pending USD earnings'}
                </div>
                <div className="mt-1 text-xs text-white/60">
                  Each earning is locked at the Central Bank (CBTT) rate on the day the student paid.
                </div>
                {(usd?.awaiting_rate_ttd ?? 0) > 0 && (
                  <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-sm text-white/80">
                    TT$ {fmtTTD(usd!.awaiting_rate_ttd)} is waiting on the CBTT rate for its payment day and will convert shortly.
                  </div>
                )}
                {ttdCarryover > 0 && (
                  <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-sm text-white/80">
                    + TT$ {fmtTTD(ttdCarryover)} earned before you switched to USD. This is still paid in TTD.
                  </div>
                )}
              </>
            ) : (
            <>
            <div className="mt-2 text-4xl font-bold tabular-nums">
              TT$ {fmtTTD((balances?.available_ttd ?? 0) + (balances?.pending_ttd ?? 0))}
            </div>
            <div className="mt-1 text-sm text-white/70">
              {(balances?.available_ttd ?? 0) > 0 && (balances?.pending_ttd ?? 0) > 0
                ? `TT$ ${fmtTTD(balances?.available_ttd ?? 0)} ready · TT$ ${fmtTTD(balances?.pending_ttd ?? 0)} in escrow`
                : (balances?.available_ttd ?? 0) > 0
                  ? 'Ready for next transfer cycle'
                  : (balances?.pending_ttd ?? 0) > 0
                    ? `TT$ ${fmtTTD(balances?.pending_ttd ?? 0)} in escrow — releases after 7 days`
                    : 'No pending earnings'}
            </div>
            </>
            )}
            {/* Part of the escrow figure above, itemised. A tutor waiting weeks
                for secured-spot money needs to see why here, not work it out
                from a short payout. NOT added to any total — it is already
                inside pending_ttd. */}
            {(data?.secured_held?.totalTtd ?? 0) > 0 && (
              <div className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-sm">
                <div className="font-semibold text-white">
                  TT$ {fmtTTD(data!.secured_held!.totalTtd)} from secured spots
                </div>
                <div className="text-white/70">
                  {data!.secured_held!.students} student
                  {data!.secured_held!.students === 1 ? '' : 's'} paid up front · releases
                  {data!.secured_held!.earliestRelease
                    ? ` from ${new Date(`${data!.secured_held!.earliestRelease}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`
                    : ' once the first month is taught'}
                </div>
              </div>
            )}
            {(balances?.held_ttd ?? 0) > 0 && (
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-amber-500/20 px-3 py-2 text-sm">
                <AlertCircle className="size-4 text-amber-300 shrink-0" />
                <span className="text-amber-200">
                  {usdMode && (usd?.held_usd ?? 0) > 0
                    ? `US$ ${fmtTTD(usd!.held_usd)}`
                    : `TT$ ${fmtTTD(balances?.held_ttd ?? 0)}`} under review — awaiting admin decision
                </span>
              </div>
            )}
            <div className="mt-3 text-xs text-white/60">
              iTutor pays out via bulk bank transfer on the next payout cycle. Earnings move from escrow to bank-transfer queue 7 days after each session completes.
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <Stat
              label="Projected"
              value={usdMode ? `≈ US$ ${fmtTTD(approxUsd(projectedThisMonth))}` : `TT$ ${fmtTTD(projectedThisMonth)}`}
              icon={TrendingUp}
              hint={usdMode ? "All earnings this month, at today's CBTT rate" : 'All earnings this month (sessions + subscriptions)'}
              valueClass="text-brand-deep"
            />
            <Stat
              label="Tentative"
              value={usdMode ? `≈ US$ ${fmtTTD(approxUsd(tentativeThisMonth))}` : `TT$ ${fmtTTD(tentativeThisMonth)}`}
              icon={AlertCircle}
              hint="Upcoming sessions this month. Could still cancel."
              valueClass="text-amber-600"
            />
            <Stat
              label="Lifetime paid"
              value={usdMode ? `US$ ${fmtTTD(usd?.lifetime_paid_usd ?? 0)}` : `TT$ ${fmtTTD(balances?.lifetime_paid_ttd ?? 0)}`}
              icon={Wallet}
              hint={usdMode ? `USD payouts only · this month: ≈ US$ ${fmtTTD(monthEarned)}` : `This month: TT$ ${fmtTTD(monthEarned)}`}
            />
          </div>

          <div className="rounded-2xl border border-border bg-card p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-xl bg-brand-soft flex items-center justify-center">
                <Banknote className="size-5 text-brand-deep" />
              </div>
              <div>
                <div className="font-semibold text-ink">Bank account for payouts</div>
                <div className="text-xs text-muted-foreground">Make sure your bank details are up to date so iTutor can pay you on the next cycle.</div>
              </div>
            </div>
            <button
              onClick={() => setPayoutModalOpen(true)}
              className="px-3 py-2 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-deep">
              Manage bank details
            </button>
          </div>

          {(data?.pending_deductions ?? []).length > 0 && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-5 space-y-3">
              <div className="flex items-center gap-2">
                <AlertCircle className="size-5 text-red-500 shrink-0" />
                <div>
                  <div className="font-semibold text-red-800">Platform debt — TT$ {fmtTTD(balances?.pending_deductions_ttd ?? 0)} owed</div>
                  <div className="text-xs text-red-600 mt-0.5">These amounts will be automatically deducted from your next payout batch.</div>
                </div>
              </div>
              <div className="space-y-2">
                {(data?.pending_deductions ?? []).map((d) => (
                  <div key={d.id} className="flex items-center justify-between text-sm bg-white rounded-xl px-4 py-2.5 border border-red-100">
                    <div>
                      <div className="font-medium text-red-800">
                        {d.reason === 'student_removal_refund' ? 'Student removal refund' : d.reason === 'chargeback' ? 'Chargeback' : d.reason === 'cash_commission' ? 'iTutor share of a cash payment' : 'Admin deduction'}
                      </div>
                      <div className="text-xs text-red-500 mt-0.5">{new Date(d.created_at).toLocaleDateString('en-TT', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                    </div>
                    <div className="font-bold text-red-700">− TT$ {fmtTTD(d.amount_ttd)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <StudentBreakdown
            breakdown={breakdown}
            oneOnOneCount={totalOneOnOneCount}
            upcomingCount={upcomingCount}
            loading={summaryLoading}
            currencyPrefix={cur}
          />

          <div className="rounded-2xl border border-border bg-card p-5">
            <h3 className="font-semibold text-ink">Recent activity</h3>
            <div className="mt-4 space-y-1">
              {dataLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : history.slice(0, 5).length === 0 ? (
                <p className="text-sm text-muted-foreground">No transactions yet.</p>
              ) : (
                history.slice(0, 5).map((row) => <TxRow key={row.ledger_id} row={row} />)
              )}
            </div>
            {history.length > 5 && (
              <button onClick={() => setTab('transactions')}
                className="mt-3 text-sm font-semibold text-brand-deep hover:underline">
                View all transactions →
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'transactions' && (
        <TransactionsTab history={history} loading={dataLoading} />
      )}

      {tab === 'statements' && (
        <div className="rounded-2xl border border-border bg-card p-10 text-center">
          <Receipt className="size-8 mx-auto text-muted-foreground/40" />
          <p className="mt-3 text-sm font-medium text-ink">Monthly statements coming soon</p>
          <p className="mt-1 text-xs text-muted-foreground">Downloadable PDF statements will be available here once you have completed sessions.</p>
        </div>
      )}

      <PayoutSetupModal
        open={payoutModalOpen}
        onClose={() => setPayoutModalOpen(false)}
        onSaved={fetchWallet}
      />
    </div>
  );
}

function Stat({ label, value, icon: Icon, hint, valueClass }: { label: string; value: string; icon: typeof Wallet; hint?: string; valueClass?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">{label}</div>
        <Icon className="size-4 text-brand-deep" />
      </div>
      <div className={cn('mt-2 text-2xl font-bold tabular-nums', valueClass ?? 'text-ink')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function StudentBreakdown({
  breakdown, oneOnOneCount, upcomingCount, loading, currencyPrefix = 'TT$',
}: {
  breakdown: StudentBreakdownRow[];
  oneOnOneCount: number;
  upcomingCount: number;
  loading: boolean;
  currencyPrefix?: string;
}) {
  const hasRows = breakdown.length > 0;
  const totalGroups = breakdown.reduce((s, r) => s + r.groupsCount, 0);

  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="flex items-center gap-3 p-5">
        <div className="size-10 rounded-xl bg-brand-soft flex items-center justify-center">
          <Users className="size-5 text-brand-deep" />
        </div>
        <div>
          <div className="font-semibold text-ink">Student breakdown</div>
          <div className="text-xs text-muted-foreground">
            {loading
              ? 'Loading…'
              : !hasRows
                ? 'No students yet'
                : `${breakdown.length} student${breakdown.length === 1 ? '' : 's'} · ${oneOnOneCount} 1:1 sessions · ${totalGroups} group subscription${totalGroups === 1 ? '' : 's'} · ${upcomingCount} upcoming`}
          </div>
        </div>
      </div>

      {hasRows && (
        <div className="border-t border-border">
          <div className="hidden sm:grid grid-cols-12 gap-3 px-5 py-2 bg-muted/30 text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
            <div className="col-span-4">Student</div>
            <div className="col-span-2 text-right">Total paid</div>
            <div className="col-span-2 text-right">Groups</div>
            <div className="col-span-2 text-right">1:1 done</div>
            <div className="col-span-2 text-right">Upcoming</div>
          </div>
          <ul className="divide-y divide-border">
            {breakdown.map((row) => (
              <li key={row.studentId} className="grid grid-cols-12 gap-3 px-5 py-3 text-sm items-center">
                <div className="col-span-12 sm:col-span-4 flex items-center gap-3 min-w-0">
                  <div className="size-8 rounded-full bg-muted grid place-items-center overflow-hidden shrink-0">
                    {row.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={row.avatarUrl} alt={row.name} className="size-8 object-cover" />
                    ) : (
                      <span className="text-xs font-semibold text-muted-foreground">
                        {row.name.charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <span className="font-medium text-ink truncate">{row.name}</span>
                </div>
                <div className="col-span-6 sm:col-span-2 text-right tabular-nums font-semibold text-ink">
                  <span className="sm:hidden text-xs text-muted-foreground mr-1">Paid</span>
                  {currencyPrefix} {fmtTTD(row.totalPaid)}
                </div>
                <div className="col-span-2 sm:col-span-2 text-right tabular-nums text-ink">
                  <span className="sm:hidden text-xs text-muted-foreground mr-1">Groups</span>
                  {row.groupsCount > 0 ? (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-purple-100 text-purple-700 text-[11px] font-semibold">{row.groupsCount}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </div>
                <div className="col-span-2 sm:col-span-2 text-right tabular-nums text-ink">
                  <span className="sm:hidden text-xs text-muted-foreground mr-1">1:1</span>
                  {row.oneOnOneCount > 0 ? row.oneOnOneCount : <span className="text-muted-foreground">—</span>}
                </div>
                <div className="col-span-2 sm:col-span-2 text-right tabular-nums text-ink">
                  <span className="sm:hidden text-xs text-muted-foreground mr-1">Upcoming</span>
                  {row.upcomingCount > 0 ? (
                    <span className="font-semibold text-brand-deep">{row.upcomingCount}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TransactionsTab({ history, loading }: { history: WalletHistoryRow[]; loading: boolean }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | HistoryStatus>('all');
  const filtered = history.filter((h) =>
    (status === 'all' || h.status === status) &&
    (search === '' ||
      (h.student_name ?? '').toLowerCase().includes(search.toLowerCase()) ||
      (h.subject_name ?? '').toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by student or subject…"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-brand" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as 'all' | HistoryStatus)}
          className="px-3 py-2 rounded-lg border border-border bg-card text-sm">
          <option value="all">All statuses</option>
          <option value="in_escrow">In escrow</option>
          <option value="awaiting_transfer">Awaiting bank transfer</option>
          <option value="paid">Paid</option>
          <option value="reversed">Reversed</option>
          <option value="under_review">Under review</option>
        </select>
      </div>
      <div className="rounded-2xl border border-border bg-card divide-y divide-border overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-muted-foreground">Loading…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">No transactions match your filters.</div>
        ) : (
          filtered.map((row) => <TxRow key={row.ledger_id} row={row} detailed />)
        )}
      </div>
    </div>
  );
}

function TxRow({ row, detailed }: { row: WalletHistoryRow; detailed?: boolean }) {
  const date = row.scheduled_start_at ?? row.created_at;
  const dateLabel = new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return (
    <div className={cn('flex items-center gap-3', detailed ? 'p-4' : 'py-2')}>
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-ink truncate text-sm">
          {row.subject_name ?? (row.source_type === 'subscription' ? 'Subscription' : 'Session')}
          {row.student_name ? ` · ${row.student_name}` : ''}
        </div>
        <div className="text-xs text-muted-foreground">
          {dateLabel}
          {row.batch_id && row.status === 'paid' && row.released_at
            ? ` · paid ${new Date(row.released_at).toLocaleDateString()} (batch ${row.batch_id.slice(0, 8)})`
            : ''}
        </div>
      </div>
      {detailed && (
        <div className="hidden sm:block text-right text-xs text-muted-foreground">
          {row.charge_amount_ttd != null && <div>Gross TT$ {fmtTTD(row.charge_amount_ttd)}</div>}
          {row.platform_fee_ttd != null && <div>Fee -TT$ {fmtTTD(row.platform_fee_ttd)}</div>}
        </div>
      )}
      <div className="text-right">
        <div className="font-bold text-ink tabular-nums">{fmtRowAmount(row)}</div>
        <StatusPill status={row.status} />
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: HistoryStatus }) {
  const config: Record<HistoryStatus, { label: string; cls: string }> = {
    in_escrow:         { label: 'In escrow',         cls: 'bg-peach/50 text-ink' },
    awaiting_transfer: { label: 'Awaiting transfer', cls: 'bg-amber-100 text-amber-800' },
    paid:              { label: 'Paid',              cls: 'bg-brand-soft text-brand-deep' },
    reversed:          { label: 'Reversed',          cls: 'bg-coral-soft text-coral' },
    under_review:      { label: 'Under Review',      cls: 'bg-amber-100 text-amber-700' },
    unknown:           { label: '—',                 cls: 'bg-zinc-100 text-zinc-600' },
  };
  const { label, cls } = config[status];
  return <span className={cn('text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full', cls)}>{label}</span>;
}
