import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { resolveGroupActor, auditAdminOverride } from '@/lib/auth/groupAccess';
import { refundSecuredSpotsForClass } from '@/lib/services/secureSpotService';
import { refundCourseFeesForClass } from '@/lib/payments/courseFeeRefund';
import { isPayingStudentsError, payingStudentBlock, payingStudentsResponseBody } from '@/lib/server/classPayingStudents';
import { tutorArchiveReason } from '@/lib/server/classActivity';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

// DELETE /api/classes/[id] — soft-delete via archive_class RPC
// force=true bypasses the RPC and archives directly, cancelling all future sessions first
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const { id: classId } = await params;
    const supabase = await getServerClient();

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const reason: string | null = body.reason ?? null;
    const force: boolean = body.force === true;

    // Resolve ownership (or superadmin acting as tutor). The archive_class RPC
    // below enforces owner-only internally and can't see an admin override, so a
    // superadmin override takes the manual archive path (like force=true).
    const actor = await resolveGroupActor({ groupId: classId, userId: user.id, email: user.email, columns: 'status' });
    if (actor.notFound) {
      return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
    }
    if (!actor.authorized) {
      return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }

    // A class with a paying student cannot be archived, and `force` does not change that:
    // it only skips the future-sessions check. Checked before anything is cancelled.
    const block = await payingStudentBlock(getServiceClient(), classId, { refundsCourseFees: true });
    if (block.status === 'blocked') {
      const body = payingStudentsResponseBody(block, actor.isAdminOverride ? 'admin' : 'tutor');
      return NextResponse.json({ ok: false, ...body, message: body.error }, { status: 409 });
    }

    if (force || actor.isAdminOverride) {
      // Bypass the RPC entirely — archive manually so no future-session checks block us
      const admin = getServiceClient();
      const now = new Date().toISOString();

      // Cancel the upcoming session occurrences. Occurrences have no group_id
      // column (they hang off group_sessions), so the old .eq('group_id') matched
      // nothing and an archived class kept its future sessions. Past ones are
      // left alone: their attendance stays as it was.
      const { data: sessionRows } = await admin
        .from('group_sessions')
        .select('id')
        .eq('group_id', classId);
      const sessionIds = (sessionRows ?? []).map((r: { id: string }) => r.id);
      if (sessionIds.length) {
        await admin
          .from('group_session_occurrences')
          .update({ status: 'cancelled', cancelled_at: now })
          .in('group_session_id', sessionIds)
          .gte('scheduled_start_at', now)
          .neq('status', 'cancelled');
      }

      // Cancel all recurring session templates
      await admin
        .from('group_sessions')
        .update({ status: 'cancelled' })
        .eq('group_id', classId)
        .neq('status', 'cancelled');

      // Archive the group. A tutor's own archive is marked as theirs so they can
      // undo it, and a draft is remembered so it does not come back published.
      // An admin acting on their behalf is left unmarked: only the team undoes that.
      const ownArchive = !actor.isAdminOverride;
      const previousStatus = (actor.group as { status?: string | null } | undefined)?.status;
      const { error: archiveErr } = await admin
        .from('groups')
        .update({ archived_at: now, status: 'ARCHIVED', ...(ownArchive ? { archived_reason: tutorArchiveReason(reason) } : {}) })
        .eq('id', classId);

      if (archiveErr) {
        if (isPayingStudentsError(archiveErr)) {
          const body = payingStudentsResponseBody({ students: Number(archiveErr.details) || 1 }, actor.isAdminOverride ? 'admin' : 'tutor');
          return NextResponse.json({ ok: false, ...body, message: body.error }, { status: 409 });
        }
        throw archiveErr;
      }

      if (ownArchive && previousStatus === 'DRAFT') {
        await admin
          .from('class_activity_state')
          .upsert({ group_id: classId, previous_status: previousStatus, updated_at: now }, { onConflict: 'group_id' });
      }

      // Students who reserved a place have paid for a class that is now not
      // happening. Refund before returning success, so the tutor is never told
      // the class is gone while the money is still held.
      await refundSecuredSpotsForClass(admin as any, classId, 'class_deleted');
      // And a crash course cancelled before it ends: full refunds
      // (lib/payments/courseFeeRefund.ts). A no-op for any other class.
      await refundCourseFeesForClass(admin as any, classId);

      await auditAdminOverride(actor, 'class.archive', { force });

      return NextResponse.json({ ok: true });
    }

    const { data, error } = await supabase.rpc('archive_class', {
      p_group_id: classId,
      p_actor_id: user.id,
      p_reason: tutorArchiveReason(reason),
    });

    if (error) {
      if (isPayingStudentsError(error)) {
        const body = payingStudentsResponseBody({ students: Number((error as any).details) || 1 });
        return NextResponse.json({ ok: false, ...body, message: body.error }, { status: 409 });
      }
      throw error;
    }

    const raw = Array.isArray(data) ? data[0] : data;
    let result: { ok?: boolean; error?: string; status?: string; count?: number; message?: string } = {};
    if (raw === null || raw === undefined) {
      result = { status: 'ok' };
    } else if (typeof raw === 'string') {
      result = { status: raw };
    } else if (typeof raw === 'object') {
      result = raw as typeof result;
    }

    console.log('[DELETE /api/classes/[id]] archive_class raw:', JSON.stringify(data), 'normalised:', result);

    // The function refuses with { ok: false, error }. Reading only `status` took
    // every refusal for success, and refunded a course that was still running.
    const status = result.ok === false ? result.error ?? 'archive_refused' : result.status ?? 'ok';

    if (status === 'ok') {
      // The RPC archives; a crash course's paid places are refunded here, as
      // on the force path. A no-op for any other class.
      await refundCourseFeesForClass(getServiceClient() as any, classId);
      return NextResponse.json({ ok: true });
    }
    if (status === 'class_not_found') {
      return NextResponse.json({ ok: false, error: 'not_found' }, { status: 404 });
    }
    if (status === 'already_archived') {
      return NextResponse.json({ ok: false, error: 'already_archived' }, { status: 410 });
    }
    if (status === 'not_owner') {
      return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    if (status === 'has_future_sessions') {
      return NextResponse.json(
        { ok: false, error: 'has_future_sessions', count: result.count ?? 0, message: 'This class has upcoming sessions. Cancel them first, or use Archive anyway in the class settings.' },
        { status: 409 },
      );
    }
    if (status === 'has_unpaid_dues') {
      return NextResponse.json(
        { ok: false, error: 'has_unpaid_dues', count: result.count ?? 0, message: `You have ${result.count ?? 'outstanding'} outstanding payments. Resolve them first.` },
        { status: 409 },
      );
    }

    return NextResponse.json({ ok: false, error: status }, { status: 422 });
  } catch (err) {
    console.error('[DELETE /api/classes/[id]]', err);
    return NextResponse.json({ ok: false, error: 'internal_error' }, { status: 500 });
  }
}
