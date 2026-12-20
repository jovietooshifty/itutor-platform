// POST /api/admin/finance/mercury/import  { filename, text }
// Reads a Mercury CSV export uploaded from the browser. No Mercury API and no
// Mercury credentials are used or stored. Rows already imported are skipped.

import { NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/server';
import { requireFinance } from '@/lib/finance/access';
import { readJson } from '@/lib/finance/data';
import { parseMercuryCsv } from '@/lib/finance/mercury';
import { importMercuryCsv } from '@/lib/finance/mercuryStore';
import { errorResponse } from '@/lib/finance/apiUtil';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  const gate = await requireFinance();
  if (!gate.ok) return gate.response;
  const body = await readJson(request);
  const text = typeof body?.text === 'string' ? body.text : '';
  const filename = typeof body?.filename === 'string' ? body.filename : 'mercury.csv';
  if (!text) return NextResponse.json({ error: 'Choose a Mercury CSV file' }, { status: 400 });
  if (text.length > MAX_BYTES) return NextResponse.json({ error: 'The file is too large (5 MB at most)' }, { status: 400 });

  const parsed = parseMercuryCsv(text);
  if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const r = await importMercuryCsv(getServiceClient(), gate.actor, filename, parsed.txns, parsed.skipped);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return errorResponse(err);
  }
}
