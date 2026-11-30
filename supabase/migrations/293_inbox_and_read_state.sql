-- 293: One-request inbox and per-person read times (Messaging rebuild, commit 4)
--
-- Before: the inbox ran one query for the conversations and then one COUNT
-- per conversation for unread (N+1), and "read" was messages.is_read, which
-- nobody could actually set (messages has no UPDATE policy), so unread counts
-- only ever grew.
--
-- After:
--   conversation_reads(conversation_id, user_id, last_read_at): when each
--     person last read each conversation. Unread = messages from the other
--     side newer than that, counted with the existing (conversation_id,
--     created_at) index and capped at 100 per conversation, so a huge
--     history never makes the inbox slow.
--   get_inbox(limit)      every conversation of the caller, newest first, with
--                         the other person's name/photo/role, preview, status
--                         and unread count, in ONE call.
--   get_unread_count()    total for the badge.
--   mark_conversation_read(conversation, up_to)
--   respond_to_message_request(conversation, accept) — the student-to-student
--                         request answer, recipient only (the client update it
--                         replaces could never work: no UPDATE policy).
--   Sending a message moves the sender's own read time forward (trigger).
--
-- Backfill: a participant's read time starts at their own latest message in
-- the conversation (replying means you saw what came before) or the latest
-- message marked is_read, whichever is later. Conversations where they never
-- replied keep showing unread, as today.
--
-- Additive and idempotent.

create table if not exists public.conversation_reads (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  last_read_at    timestamptz not null,
  primary key (conversation_id, user_id)
);

create index if not exists idx_conversation_reads_user on public.conversation_reads (user_id);

alter table public.conversation_reads enable row level security;
drop policy if exists "read own read state" on public.conversation_reads;
create policy "read own read state" on public.conversation_reads
  for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.conversation_reads from anon, authenticated;
revoke all on public.conversation_reads from anon;

-- Backfill (only rows that do not exist yet).
insert into public.conversation_reads (conversation_id, user_id, last_read_at)
select x.conversation_id, x.user_id, x.at
  from (
    select c.id as conversation_id, p.user_id,
           greatest(
             (select max(m.created_at) from public.messages m
               where m.conversation_id = c.id and m.sender_id = p.user_id),
             (select max(m.created_at) from public.messages m
               where m.conversation_id = c.id and m.sender_id <> p.user_id and m.is_read)
           ) as at
      from public.conversations c
      cross join lateral (values (c.participant_1_id), (c.participant_2_id)) as p(user_id)
  ) x
 where x.at is not null
on conflict (conversation_id, user_id) do nothing;

-- Sending moves your own read time forward.
create or replace function public.messaging_mark_sender_read()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.conversation_reads (conversation_id, user_id, last_read_at)
  values (new.conversation_id, new.sender_id, new.created_at)
  on conflict (conversation_id, user_id)
  do update set last_read_at = greatest(public.conversation_reads.last_read_at, excluded.last_read_at);
  return null;
exception when others then
  raise warning 'messaging_mark_sender_read: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.messaging_mark_sender_read() from public, anon, authenticated;

drop trigger if exists trg_messaging_mark_sender_read on public.messages;
create trigger trg_messaging_mark_sender_read
  after insert on public.messages
  for each row execute function public.messaging_mark_sender_read();

-- ---------------------------------------------------------------------------
-- Inbox
-- ---------------------------------------------------------------------------
create or replace function public.get_inbox(p_limit int default 200)
returns table (
  id                   uuid,
  participant_1_id     uuid,
  participant_2_id     uuid,
  created_at           timestamptz,
  last_message_at      timestamptz,
  last_message_preview text,
  status               text,
  initiated_by_id      uuid,
  group_context_id     uuid,
  other_id             uuid,
  other_username       text,
  other_display_name   text,
  other_full_name      text,
  other_avatar_url     text,
  other_role           text,
  unread_count         int
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.id, c.participant_1_id, c.participant_2_id, c.created_at,
         c.last_message_at, c.last_message_preview, c.status, c.initiated_by_id, c.group_context_id,
         o.id, o.username, o.display_name, o.full_name, o.avatar_url, o.role,
         (select count(*)::int from (
            select 1 from public.messages m
             where m.conversation_id = c.id
               and m.sender_id <> auth.uid()
               and m.created_at > coalesce(r.last_read_at, '-infinity'::timestamptz)
             limit 100) u)
    from public.conversations c
    join public.profiles o
      on o.id = case when c.participant_1_id = auth.uid() then c.participant_2_id else c.participant_1_id end
    left join public.conversation_reads r
      on r.conversation_id = c.id and r.user_id = auth.uid()
   where auth.uid() is not null
     and (c.participant_1_id = auth.uid() or c.participant_2_id = auth.uid())
   order by c.last_message_at desc nulls last, c.created_at desc
   limit greatest(1, least(coalesce(p_limit, 200), 500));
$$;

create or replace function public.get_unread_count()
returns int
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(sum(i.unread_count), 0)::int from public.get_inbox(500) i;
$$;

create or replace function public.mark_conversation_read(
  p_conversation_id uuid,
  p_up_to           timestamptz default null
)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_at  timestamptz := least(coalesce(p_up_to, now()), now());
begin
  if v_uid is null or not exists (
    select 1 from public.conversations
     where id = p_conversation_id and v_uid in (participant_1_id, participant_2_id)
  ) then
    return null; -- not yours: nothing to mark (parents reading a child thread included)
  end if;

  insert into public.conversation_reads (conversation_id, user_id, last_read_at)
  values (p_conversation_id, v_uid, v_at)
  on conflict (conversation_id, user_id)
  do update set last_read_at = greatest(public.conversation_reads.last_read_at, excluded.last_read_at);

  -- Keep the legacy flag coherent for anything still reading it.
  update public.messages
     set is_read = true
   where conversation_id = p_conversation_id
     and sender_id <> v_uid
     and is_read = false
     and created_at <= v_at;

  return v_at;
end;
$$;

create or replace function public.respond_to_message_request(
  p_conversation_id uuid,
  p_accept          boolean
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_conv public.conversations%rowtype;
begin
  select * into v_conv from public.conversations where id = p_conversation_id for update;
  if not found or v_uid is null or v_uid not in (v_conv.participant_1_id, v_conv.participant_2_id) then
    raise exception 'This conversation could not be found.' using errcode = 'P0001';
  end if;
  if v_conv.status is distinct from 'PENDING' then
    raise exception 'No pending request.' using errcode = 'P0001';
  end if;
  if v_conv.initiated_by_id = v_uid then
    raise exception 'Only the recipient can answer a message request.' using errcode = '42501';
  end if;
  update public.conversations
     set status = case when p_accept then 'ACCEPTED' else 'DECLINED' end
   where id = p_conversation_id;
  return case when p_accept then 'ACCEPTED' else 'DECLINED' end;
end;
$$;

revoke all on function public.get_inbox(int) from public, anon;
revoke all on function public.get_unread_count() from public, anon;
revoke all on function public.mark_conversation_read(uuid, timestamptz) from public, anon;
revoke all on function public.respond_to_message_request(uuid, boolean) from public, anon;
grant execute on function public.get_inbox(int) to authenticated;
grant execute on function public.get_unread_count() to authenticated;
grant execute on function public.mark_conversation_read(uuid, timestamptz) to authenticated;
grant execute on function public.respond_to_message_request(uuid, boolean) to authenticated;
