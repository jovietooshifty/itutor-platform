// GET /api/admin/finance/batches/:id/csv — the CSV saved when the batch was made.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { errorResponse, isUuid } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  if (!isUuid(params.id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const { data, error } = await getServiceClient()
      .from('fin_payout_batches')
      .select('csv_filename, csv_content')
      .eq('id', params.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ filename: data.csv_filename, csv: data.csv_content ?? '' });
  } catch (err) {
    return errorResponse(err);
  }
}
