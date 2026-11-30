import { supabase } from '@/lib/supabase/client';

/**
 * Message attachments (migration 290).
 *
 * The bucket is PRIVATE. Uploading stores the object at
 * `{userId}/{uuid}_{name}` and returns its PATH, which is what goes on the
 * message (attachment_path). Nobody reads the file by URL: the chat renders
 * `/api/messages/attachment/<messageId>`, which checks the viewer may see that
 * message and redirects to a signed link that lives for a few minutes.
 *
 * The same limits are enforced three times: here (so the user is told before
 * uploading), by the bucket (file_size_limit / allowed_mime_types) and by
 * send_message (which re-reads the stored object's size and type).
 */

const BUCKET = 'message-attachments';

export type AttachmentType = 'image' | 'file' | 'voice';

export const MESSAGE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/** What the file picker offers. Photos and PDFs; voice notes come from the recorder. */
export const MESSAGE_ATTACHMENT_ACCEPT =
  'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,application/pdf,.pdf';

const ALLOWED: Record<AttachmentType, string[]> = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'],
  file: ['application/pdf'],
  voice: ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'audio/wav'],
};

/** "audio/webm;codecs=opus" -> "audio/webm". The bucket matches on the bare type. */
export function baseMime(type: string | null | undefined): string {
  return (type || '').split(';')[0].trim().toLowerCase();
}

function mimeOf(file: { type: string; name?: string }): string {
  const m = baseMime(file.type);
  if (m) return m;
  return file.name?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : '';
}

/** Which kind of attachment a picked file is, or null when it is not allowed. */
export function attachmentKindOf(file: { type: string; name?: string }): AttachmentType | null {
  const mime = mimeOf(file);
  if (ALLOWED.image.includes(mime)) return 'image';
  if (ALLOWED.file.includes(mime)) return 'file';
  if (ALLOWED.voice.includes(mime)) return 'voice';
  return null;
}

/** A user-facing reason the file cannot be sent, or null when it is fine. */
export function attachmentProblem(file: Blob & { name?: string }, kind?: AttachmentType): string | null {
  const k = kind ?? attachmentKindOf(file);
  if (!k || !ALLOWED[k].includes(mimeOf(file))) return 'You can send photos, PDFs and voice notes only.';
  if (file.size > MESSAGE_ATTACHMENT_MAX_BYTES) return 'That file is over 10 MB. Pick a smaller one.';
  if (file.size === 0) return 'That file is empty.';
  return null;
}

export type UploadedAttachment = {
  path: string;
  name: string;
  mime: string;
  size: number;
  kind: AttachmentType;
};

/** Upload to the private bucket. Throws a readable Error when the file is not allowed. */
export async function uploadMessageAttachment(
  userId: string,
  file: File | Blob,
  type: AttachmentType,
  fileName?: string
): Promise<UploadedAttachment> {
  const named = file as Blob & { name?: string };
  const problem = attachmentProblem(named, type);
  if (problem) throw new Error(problem);

  const mime = mimeOf(named);
  const voiceExt = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/ogg' ? 'ogg' : 'webm';
  const name = fileName || (file instanceof File ? file.name : `voice-${Date.now()}.${voiceExt}`);
  const sanitized = name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const path = `${userId}/${crypto.randomUUID()}_${sanitized}`;

  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: mime, upsert: false });
  if (error) throw error;

  return { path, name, mime, size: file.size, kind: type };
}

/** Same-origin link that opens a message's attachment for the signed-in viewer. */
export function messageAttachmentHref(messageId: string): string {
  return `/api/messages/attachment/${encodeURIComponent(messageId)}`;
}
