/**
 * One way to share a link everywhere in the new UI: the phone's own share
 * sheet, which already lists WhatsApp, Instagram, Messages and the rest.
 * Where there is no share sheet (most desktop browsers) the link is copied.
 *
 * Owners asked (13 Dec) for a single Share button in place of rows of app
 * buttons, and for no pre-written message the user has to edit: pass `text`
 * only when the link alone would make no sense.
 */
export type ShareOutcome = 'shared' | 'copied' | 'dismissed' | 'failed';

export function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export async function shareLink(opts: { url: string; title?: string; text?: string }): Promise<ShareOutcome> {
  const { url, title = 'iTutor', text } = opts;
  if (canNativeShare()) {
    try {
      await navigator.share(text ? { title, text, url } : { title, url });
      return 'shared';
    } catch (err) {
      // AbortError = the person closed the sheet: not a failure, and no fallback.
      if (err instanceof DOMException && err.name === 'AbortError') return 'dismissed';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
