// GET /api/tutor/wallet/commission — the signed-in tutor's commission rate, as
// the money math actually resolves it (lib/utils/commissionCalculator
// getEffectiveCommissionRate): their own constant rate if an admin set one,
// else the platform-wide constant rate, else the flat base rate.
//
// { ratePercent: 0, source: 'tutor' | 'global' | 'base' }

import { NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';
import { BASE_COMMISSION_RATE } from '@/lib/utils/commissionCalculator';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const server = await getServerClient();
    const {
      data: { user },
    } = await server.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const admin = getServiceClient();
    const clamp = (r: number) => (!Number.isFinite(r) || r < 0 ? 0 : Math.min(r, 1));

    let rate = BASE_COMMISSION_RATE;
    let source: 'tutor' | 'global' | 'base' = 'base';

    const { data: t } = await admin
      .from('tutor_commission_settings')
      .select('commission_mode, commission_rate')
      .eq('tutor_id', user.id)
      .maybeSingle();
    if (t && t.commission_mode === 'constant' && t.commission_rate != null) {
      rate = clamp(Number(t.commission_rate) / 100);
      source = 'tutor';
    } else {
      const { data: g } = await admin
        .from('global_commission_settings')
        .select('commission_mode, commission_rate')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (g && g.commission_mode === 'constant' && g.commission_rate != null) {
        rate = clamp(Number(g.commission_rate) / 100);
        source = 'global';
      }
    }

    return NextResponse.json({ ratePercent: Math.round(rate * 10000) / 100, source });
  } catch (err) {
    console.error('[GET /api/tutor/wallet/commission]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
