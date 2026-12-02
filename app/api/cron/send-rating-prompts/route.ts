// GET /api/cron/send-rating-prompts
// Headers: Authorization: Bearer <CRON_SECRET>
//
// Emails a student a "how did it go?" link about two hours after a 1:1 session
// ends, once per (student, tutor) and never for a tutor they have already rated.
// OFF until app_runtime_config.rating_prompt_email = 'true'.
//
// Dedupe is the claim insert into session_rating_prompts (unique on
// student_id + tutor_id), made BEFORE sending, so overlapping runs cannot
// double-send. The window is wider than the poll interval on purpose.

import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { sendRatingPromptEmail } from '@/lib/email/sendRatingPromptEmail';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MIN_AGE_MS = 2 * 60 * 60 * 1000;
const MAX_AGE_MS = 26 * 60 * 60 * 1000;
const MAX_PER_RUN = 100;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const admin = getServiceClient();

  const { data: flag } = await admin
    .from('app_runtime_config')
    .select('value')
    .eq('key', 'rating_prompt_email')
    .maybeSingle();
  if (String((flag as any)?.value ?? 'false').toLowerCase() !== 'true') {
    return NextResponse.json({ skipped: 'rating_prompt_email is off' });
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin).replace(/\/$/, '');
  const now = Date.now();
  const out = { sent: 0, skipped: 0, failed: 0, errors: [] as string[] };

  const { data: sessions, error } = await admin
    .from('sessions')
    .select('id, booking_id, student_id, tutor_id, scheduled_end_at, status')
    .in('status', ['SCHEDULED', 'JOIN_OPEN', 'COMPLETED_ASSUMED'])
    .not('student_id', 'is', null)
    .lte('scheduled_end_at', new Date(now - MIN_AGE_MS).toISOString())
    .gte('scheduled_end_at', new Date(now - MAX_AGE_MS).toISOString())
    .order('scheduled_end_at', { ascending: false })
    .limit(500);

  if (error) {
    console.error('[send-rating-prompts] session query failed:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Latest session per (student, tutor) in the window.
  const byPair = new Map<string, any>();
  for (const s of sessions ?? []) {
    const key = `${s.student_id}:${s.tutor_id}`;
    if (!byPair.has(key)) byPair.set(key, s);
  }
  const candidates = Array.from(byPair.values()).slice(0, MAX_PER_RUN);
  if (candidates.length === 0) return NextResponse.json(out);

  const studentIds = Array.from(new Set(candidates.map((s) => s.student_id)));
  const { data: ratings } = await admin
    .from('ratings')
    .select('student_id, tutor_id')
    .in('student_id', studentIds);
  const rated = new Set((ratings ?? []).map((r: any) => `${r.student_id}:${r.tutor_id}`));

  for (const s of candidates) {
    const key = `${s.student_id}:${s.tutor_id}`;
    if (rated.has(key)) {
      out.skipped += 1;
      continue;
    }

    // Claim first. A unique violation means this pair was already prompted.
    const { data: claim, error: claimError } = await admin
      .from('session_rating_prompts')
      .insert({ student_id: s.student_id, tutor_id: s.tutor_id, session_id: s.id })
      .select('id')
      .single();
    if (claimError || !claim) {
      if (claimError?.code !== '23505') {
        out.errors.push(`claim ${s.id}: ${claimError?.message}`);
      }
      out.skipped += 1;
      continue;
    }

    try {
      const [{ data: student }, { data: tutor }, { data: booking }] = await Promise.all([
        admin.from('profiles').select('email, full_name').eq('id', s.student_id).maybeSingle(),
        admin.from('profiles').select('full_name, display_name').eq('id', s.tutor_id).maybeSingle(),
        admin
          .from('bookings')
          .select('subjects:subject_id(name, label)')
          .eq('id', s.booking_id)
          .maybeSingle(),
      ]);

      const email = (student as any)?.email as string | undefined;
      if (!email) throw new Error('student has no email');

      const subj = (booking as any)?.subjects;
      const subjRow = Array.isArray(subj) ? subj[0] : subj;
      const subjectName: string = subjRow?.label || subjRow?.name || '';
      const tutorName = (tutor as any)?.display_name || (tutor as any)?.full_name || 'your tutor';

      const result = await sendRatingPromptEmail({
        recipientEmail: email,
        studentName: (student as any)?.full_name ?? '',
        tutorName,
        subjectName,
        rateUrl: `${appUrl}/feedback/student/${s.id}`,
      });
      if (!result.success) throw new Error(result.error || 'send failed');
      out.sent += 1;
    } catch (e: any) {
      out.failed += 1;
      out.errors.push(`${s.id}: ${e?.message}`);
      await admin
        .from('session_rating_prompts')
        .update({ error: String(e?.message ?? 'failed').slice(0, 500) })
        .eq('id', (claim as any).id);
    }
  }

  return NextResponse.json(out);
}
