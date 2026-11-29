-- 290: Private message attachments with expiring links (Messaging rebuild, commit 1)
--
-- Before this migration the `message-attachments` bucket was PUBLIC: every
-- photo, PDF and voice note sent in a private chat (including chats with
-- children) was readable by anyone holding the URL, forever, and the URL was
-- stored on the message. This migration:
--
--   1. Records the storage PATH on the message (attachment_path) instead of a
--      public link, plus the file's type/size, and converts every existing
--      public URL into its path. attachment_url is KEPT (never deleted) so old
--      rows and old clients during the rollout keep their data.
--   2. Makes the bucket private, caps files at 10 MB and allows only images,
--      audio and PDF.
--   3. Moves group-stream uploads to their own private bucket
--      (`group-stream-attachments`, 25 MB, any type) because the stream shares
--      this bucket today and accepts larger files and other types. Existing
--      stream files stay where they are; the stream proxy reads both buckets.
--   4. Adds message_attachment_for_viewer(): the ONE place that decides whether
--      the caller may open a message's attachment (participant, or a linked
--      parent under migration 225's rules: tutor threads only, from the link
--      date on). The app route /api/messages/attachment/[id] calls it as the
--      user, then issues a 5-minute signed URL with the service role.
--   5. Prepares (does NOT switch on) a retention rule: attachment_expired_at.
--      When a future job removes old files it sets this column and the chat
--      shows "Attachment expired" instead of a broken link. No job is added.
--
-- Additive and idempotent. Safe to re-run. Apply BEFORE deploying the code in
-- the same commit (the code reads/writes attachment_path and calls the RPC).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table public.messages add column if not exists attachment_path text;
alter table public.messages add column if not exists attachment_mime text;
alter table public.messages add column if not exists attachment_size bigint;
alter table public.messages add column if not exists attachment_expired_at timestamptz;

comment on column public.messages.attachment_path is
  'Object path inside the private message-attachments bucket. Opened only through a short-lived signed URL (message_attachment_for_viewer).';
comment on column public.messages.attachment_url is
  'LEGACY: public URL written before migration 290. Kept for history; new rows leave it NULL and use attachment_path.';
comment on column public.messages.attachment_expired_at is
  'Set by a future retention job when the file is removed. Not used yet (no job).';

-- Convert existing public (or signed) URLs into bucket paths. Paths written by
-- the uploader are [A-Za-z0-9._-] plus "/" and a uuid, so no URL-decoding is needed.
update public.messages
   set attachment_path = substring(attachment_url from '/object/(?:public|sign|authenticated)/message-attachments/([^?#]+)')
 where attachment_path is null
   and attachment_url is not null
   and attachment_url ~ '/object/(public|sign|authenticated)/message-attachments/';

-- A message needs text or an attachment; the attachment may now be a path.
alter table public.messages drop constraint if exists messages_content_or_attachment;
alter table public.messages add constraint messages_content_or_attachment check (
  (content is not null and btrim(content) <> '')
  or (attachment_url is not null and attachment_url <> '')
  or (attachment_path is not null and attachment_path <> '')
);

-- ---------------------------------------------------------------------------
-- 2. Buckets
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('message-attachments', 'message-attachments', false)
on conflict (id) do nothing;

update storage.buckets
   set public = false,
       file_size_limit = 10485760, -- 10 MB
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
         'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'audio/wav',
         'application/pdf'
       ]
 where id = 'message-attachments';

insert into storage.buckets (id, name, public, file_size_limit)
values ('group-stream-attachments', 'group-stream-attachments', false, 26214400) -- 25 MB, as the stream composer allows
on conflict (id) do update set public = false;

-- ---------------------------------------------------------------------------
-- 3. Storage policies
-- ---------------------------------------------------------------------------
-- The old SELECT policy let ANY role read every object in the bucket. Replace
-- it with "the uploader can read their own files". Everyone else gets a file
-- only through a signed URL issued after message_attachment_for_viewer().
drop policy if exists message_attachments_select on storage.objects;
drop policy if exists message_attachments_select_own on storage.objects;
create policy message_attachments_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'message-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- Upload into your own folder only (re-created so the rule is known to hold).
drop policy if exists message_attachments_insert on storage.objects;
create policy message_attachments_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'message-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- Group-stream bucket: own folder for upload/read/delete. Members read files
-- through /api/groups/[groupId]/stream/attachment/[id] (service role, after
-- the membership check), never directly.
drop policy if exists group_stream_attachments_insert on storage.objects;
create policy group_stream_attachments_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'group-stream-attachments' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists group_stream_attachments_select_own on storage.objects;
create policy group_stream_attachments_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'group-stream-attachments' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists group_stream_attachments_delete_own on storage.objects;
create policy group_stream_attachments_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'group-stream-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- 4. Who may see a conversation / a message
-- ---------------------------------------------------------------------------
-- 'participant' for the two people in it; 'parent' for a parent who may read it
-- under migration 225 (child is a participant, the other side is a tutor);
-- NULL for everyone else. SECURITY DEFINER for the same reason as 225: it reads
-- profiles and parent_child_links, which a policy must not re-enter.
create or replace function public.messaging_viewer_role(p_conversation_id uuid, p_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_p1 uuid;
  v_p2 uuid;
begin
  if p_conversation_id is null or p_user_id is null then
    return null;
  end if;
  select participant_1_id, participant_2_id into v_p1, v_p2
    from public.conversations where id = p_conversation_id;
  if not found then
    return null;
  end if;
  if p_user_id = v_p1 or p_user_id = v_p2 then
    return 'participant';
  end if;
  if public.parent_may_read_conversation(p_conversation_id, p_user_id) then
    return 'parent';
  end if;
  return null;
end;
$$;

-- The earliest moment a parent may read in this conversation (migration 225,
-- boundary 2). 'infinity' when nothing resolves: a missing floor fails closed.
create or replace function public.parent_read_floor(p_conversation_id uuid, p_parent_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select min(l.created_at)
       from public.conversations c
       join public.parent_child_links l
         on l.parent_id = p_parent_id
        and l.child_id in (c.participant_1_id, c.participant_2_id)
      where c.id = p_conversation_id),
    'infinity'::timestamptz
  );
$$;

revoke all on function public.messaging_viewer_role(uuid, uuid) from public, anon;
revoke all on function public.parent_read_floor(uuid, uuid) from public, anon;
grant execute on function public.messaging_viewer_role(uuid, uuid) to authenticated, service_role;
grant execute on function public.parent_read_floor(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The attachment gate
-- ---------------------------------------------------------------------------
-- Returns the object path (and how to render it) only when the CALLER may see
-- this message. Zero rows otherwise — the route turns that into a 404, so a
-- stranger cannot even learn whether the message exists.
create or replace function public.message_attachment_for_viewer(p_message_id uuid)
returns table (path text, mime text, name text, kind text, expired boolean)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_msg  public.messages%rowtype;
  v_role text;
begin
  if v_uid is null or p_message_id is null then
    return;
  end if;
  select * into v_msg from public.messages where id = p_message_id;
  if not found then
    return;
  end if;
  v_role := public.messaging_viewer_role(v_msg.conversation_id, v_uid);
  if v_role is null then
    return;
  end if;
  if v_role = 'parent' and v_msg.created_at < public.parent_read_floor(v_msg.conversation_id, v_uid) then
    return;
  end if;
  path := coalesce(
    nullif(v_msg.attachment_path, ''),
    substring(v_msg.attachment_url from '/object/(?:public|sign|authenticated)/message-attachments/([^?#]+)')
  );
  if path is null then
    return;
  end if;
  mime := v_msg.attachment_mime;
  name := v_msg.attachment_name;
  kind := v_msg.attachment_type;
  expired := v_msg.attachment_expired_at is not null;
  return next;
end;
$$;

revoke all on function public.message_attachment_for_viewer(uuid) from public, anon;
grant execute on function public.message_attachment_for_viewer(uuid) to authenticated;
