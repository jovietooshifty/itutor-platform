-- 296: Parent's view-only access to a child's chats with teachers (Messaging rebuild, commit 8)
--
-- Builds on migration 225 and keeps its three boundaries exactly:
--   1. tutor threads only (the child's chats with other students stay private);
--   2. from the link date on (anything older stays private, permanently);
--   3. read only — send_message (292) refuses a parent in a child's thread,
--      and no write path for a parent exists.
--
-- Until now the parent's view came from a service-role route that
-- re-implemented those rules, returned text only, and capped at 500 messages.
-- Now:
--   get_child_tutor_threads(child) — the child's tutor threads the calling
--     parent may read, with the tutor, the number of visible messages and the
--     latest visible one (computed from visible messages only, so a preview
--     from before the link date can never leak through the conversation's own
--     last_message_preview).
--   The messages themselves come from get_messages (294), which already
--   applies the parent floor, paged; attachments open through
--   message_attachment_for_viewer (290) under the same rules; new messages
--   reach the parent live on their own channel (291).
--
-- Idempotent.

create or replace function public.get_child_tutor_threads(p_child_id uuid)
returns table (
  conversation_id   uuid,
  tutor_id          uuid,
  tutor_name        text,
  tutor_avatar_url  text,
  visible_count     int,
  last_visible_at   timestamptz,
  last_visible_text text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with link as (
    select min(l.created_at) as since
      from public.parent_child_links l
     where l.parent_id = auth.uid() and l.child_id = p_child_id
  )
  select c.id,
         t.id,
         coalesce(nullif(t.display_name, ''), nullif(t.full_name, ''), 'Tutor'),
         t.avatar_url,
         (select count(*)::int from public.messages m
           where m.conversation_id = c.id and m.created_at >= link.since),
         lv.created_at,
         public.message_preview(lv.content, lv.attachment_type)
    from link
    join public.conversations c
      on p_child_id in (c.participant_1_id, c.participant_2_id)
    join public.profiles t
      on t.id = case when c.participant_1_id = p_child_id then c.participant_2_id else c.participant_1_id end
     and t.role = 'tutor'
    left join lateral (
      select m.created_at, m.content, m.attachment_type
        from public.messages m
       where m.conversation_id = c.id and m.created_at >= link.since
       order by m.created_at desc, m.id desc
       limit 1
    ) lv on true
   where auth.uid() is not null
     and link.since is not null            -- not this parent's child: nothing
     and public.parent_may_read_conversation(c.id, auth.uid())
   order by lv.created_at desc nulls last, 3;
$$;

revoke all on function public.get_child_tutor_threads(uuid) from public, anon;
grant execute on function public.get_child_tutor_threads(uuid) to authenticated;
