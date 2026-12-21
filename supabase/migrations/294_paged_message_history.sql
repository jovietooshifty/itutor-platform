-- 294: Paged message history (Messaging rebuild, commit 5)
--
-- Before: opening a chat loaded the WHOLE history ascending, and PostgREST's
-- row cap silently kept the OLDEST 1000 messages — a long chat stopped showing
-- new messages at all.
--
-- After: get_messages(conversation, before_created_at, before_id, limit)
-- returns one page, NEWEST FIRST: the latest 50 when no cursor is given, and
-- the 50 before the cursor (keyset on (created_at, id), so ties never skip or
-- repeat a row) as the user scrolls up. Limit is capped at 100.
--
-- Who may read: the two participants, or a parent allowed by migration 225
-- (child's thread with a tutor) — and then only messages from the link date on,
-- the same floor as the RLS policy. Everyone else gets an error. Storage paths
-- are never returned: has_attachment says there is a file, and the app opens
-- it through /api/messages/attachment/<id> (migration 290).
--
-- This is the ONLY read path the app uses for messages.
--
-- Additive and idempotent.

create index if not exists idx_messages_conversation_created_id
  on public.messages (conversation_id, created_at desc, id desc);

create or replace function public.get_messages(
  p_conversation_id   uuid,
  p_before_created_at timestamptz default null,
  p_before_id         uuid default null,
  p_limit             int default 50
)
returns table (
  id                    uuid,
  conversation_id       uuid,
  sender_id             uuid,
  content               text,
  is_read               boolean,
  created_at            timestamptz,
  attachment_type       text,
  attachment_name       text,
  attachment_mime       text,
  attachment_size       bigint,
  attachment_expired_at timestamptz,
  has_attachment        boolean,
  sender_username       text,
  sender_display_name   text,
  sender_full_name      text,
  sender_avatar_url     text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  text;
  v_floor timestamptz := '-infinity';
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  v_role := public.messaging_viewer_role(p_conversation_id, v_uid);
  if v_role is null then
    raise exception 'This conversation could not be found.' using errcode = 'P0001';
  end if;
  if v_role = 'parent' then
    v_floor := public.parent_read_floor(p_conversation_id, v_uid);
  end if;

  return query
  select m.id, m.conversation_id, m.sender_id, m.content, m.is_read, m.created_at,
         m.attachment_type, m.attachment_name, m.attachment_mime, m.attachment_size, m.attachment_expired_at,
         coalesce(nullif(m.attachment_path, ''), nullif(m.attachment_url, '')) is not null,
         p.username, p.display_name, p.full_name, p.avatar_url
    from public.messages m
    left join public.profiles p on p.id = m.sender_id
   where m.conversation_id = p_conversation_id
     and m.created_at >= v_floor
     and (
       p_before_created_at is null
       or m.created_at < p_before_created_at
       or (p_before_id is not null and m.created_at = p_before_created_at and m.id < p_before_id)
     )
   order by m.created_at desc, m.id desc
   limit v_limit;
end;
$$;

revoke all on function public.get_messages(uuid, timestamptz, uuid, int) from public, anon;
grant execute on function public.get_messages(uuid, timestamptz, uuid, int) to authenticated;
