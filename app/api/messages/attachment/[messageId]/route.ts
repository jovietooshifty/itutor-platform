// GET /api/messages/attachment/[messageId] — open a chat attachment.
//
// The message-attachments bucket is private (migration 290). This route is the
// only way a chat file is opened:
//   1. message_attachment_for_viewer() runs AS THE SIGNED-IN USER and returns
//      the object path only if they are in the conversation, or are a linked
//      parent allowed to read it (tutor threads only, messages from the link
//      date on — migration 225's rules).
//   2. The service role then signs that one path for SIGNED_URL_TTL seconds and
//      the browser is redirected to it. The link stops working after that, and
//      the redirect itself is never cached.
// Anyone else gets a 404, so a stranger cannot tell whether a message exists.

import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getServiceClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const BUCKET = 'message-attachments';
const SIGNED_URL_TTL = 300; // 5 minutes

type Params = { params: Promise<{ messageId: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const noStore = { 'Cache-Control': 'private, no-store, max-age=0' };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { messageId } = await params;
    if (!UUID.test(messageId)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

    const supabase = await getServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore });

    const { data, error } = await supabase.rpc('message_attachment_for_viewer', { p_message_id: messageId });
    if (error) {
      console.error('[GET /api/messages/attachment] rpc', error);
      return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { path: string | null; mime: string | null; name: string | null; kind: string | null; expired: boolean }
      | undefined;
    if (!row?.path) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
    if (row.expired) return NextResponse.json({ error: 'Attachment expired' }, { status: 410, headers: noStore });

    // ?download=1 asks the browser to save the file under its original name.
    const download = req.nextUrl.searchParams.get('download') === '1' ? row.name || true : undefined;
    const { data: signed, error: signError } = await getServiceClient()
      .storage.from(BUCKET)
      .createSignedUrl(row.path, SIGNED_URL_TTL, download ? { download } : undefined);
    if (signError || !signed?.signedUrl) {
      console.error('[GET /api/messages/attachment] sign', signError);
      return NextResponse.json({ error: 'File unavailable' }, { status: 404, headers: noStore });
    }

    const res = NextResponse.redirect(signed.signedUrl, 302);
    res.headers.set('Cache-Control', noStore['Cache-Control']);
    res.headers.set('Referrer-Policy', 'no-referrer');
    return res;
  } catch (err) {
    console.error('[GET /api/messages/attachment]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: noStore });
  }
}
