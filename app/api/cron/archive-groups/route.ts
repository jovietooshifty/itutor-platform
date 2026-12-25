import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { runClassActivity } from '@/lib/server/classActivity';

export const dynamic = 'force-dynamic';
// Reads must be current. Without this, Next's data cache answered the job's
// identical Supabase GETs (class_activity_state, groups, members, exemptions)
// with the result of its first run, so every saved warning read as "none" and
// the same notice went to every warned class daily from 22 Dec 2026.
export const fetchCache = 'force-no-store';
export const maxDuration = 300;

/**
 * Daily (17:00 UTC, vercel.json). Runs both keep-active rules — 30 days with
 * no students and 30 days with no activity — through one notice → reminder →
 * archive flow. See lib/server/classActivity.ts.
 *
 * Until CLASS_ACTIVITY_RULE_ENABLED=true it is a dry run: the response lists
 * what would happen and nothing is written or sent. That includes the old
 * automatic archive (90 days at the time), which used to run with no warning at all.
 */
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization');
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const report = await runClassActivity(getServiceClient());
    return NextResponse.json({
      success: true,
      ...report,
      // The old response's fields, for anything that still reads them.
      archived_count: report.archived.length,
      groups: report.archived.map((a) => ({ id: a.groupId, name: a.name })),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[GET /api/cron/archive-groups]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
