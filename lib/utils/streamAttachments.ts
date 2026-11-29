import { supabase } from '@/lib/supabase/client';

/**
 * Group-stream attachments live in their own PRIVATE bucket
 * (`group-stream-attachments`, migration 290). Until migration 290 they shared
 * the chat bucket (`message-attachments/{userId}/group-stream/...`), which is
 * now private and limited to photos/audio/PDF up to 10 MB; the stream accepts
 * larger files, so it moved. Old files stay where they are.
 *
 * The stored file_url is only ever used to recover the object path: members
 * open files through /api/groups/[groupId]/stream/attachment/[id], which checks
 * membership and reads either bucket with the service role.
 */
export const STREAM_BUCKET = 'group-stream-attachments';
const PREFIX = 'group-stream';

export interface StreamAttachmentUpload {
  file_name: string;
  file_url: string;
  file_type?: string;
  file_size_bytes?: number;
}

/**
 * Upload a file for a group stream post. Path: {userId}/{prefix}/{groupId}/{uuid}_{filename}.
 * First path segment = userId satisfies the bucket's insert policy.
 */
export async function uploadStreamAttachment(
  userId: string,
  groupId: string,
  file: File
): Promise<StreamAttachmentUpload> {
  const sanitized = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  const path = `${userId}/${PREFIX}/${groupId}/${crypto.randomUUID()}_${sanitized}`;

  const { error } = await supabase.storage
    .from(STREAM_BUCKET)
    .upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });

  if (error) throw error;

  // Not a working link (the bucket is private): it records bucket + path in the
  // same shape older rows have, which the attachment proxy parses.
  const { data: urlData } = supabase.storage.from(STREAM_BUCKET).getPublicUrl(path);
  return {
    file_name: file.name,
    file_url: urlData.publicUrl,
    file_type: file.type || undefined,
    file_size_bytes: file.size,
  };
}
