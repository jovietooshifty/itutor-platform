-- 292: One way to start a chat, one way to send (Messaging rebuild, commit 3)
--
-- Until now the rules about who may message whom lived in browser code
-- (canSendMessageInConversation) and the UI. The database let any signed-in
-- account open a conversation with anyone (conv_insert) and post into any
-- conversation it was in (msg_insert_dm_only), whatever the request status.
-- This migration puts the rules in the database:
--
-- WHO MAY START A CONVERSATION (messaging_can_start)
--   student <-> tutor     free, either side.
--   parent  <-> own child automatic: created when the parent links (trigger
--                         below, restored — migration 057's version is missing
--                         on staging and inserted columns that no longer exist).
--   parent  <-> tutor     when one of the parent's linked children is connected
--                         to the tutor (1:1 session or booking, active class
--                         enrolment, approved/active class membership), as
--                         /api/parent/tutors decides. (Commit 7 / migration 295
--                         adds: a parent may also open one with any tutor who has
--                         a published class.)
--   student <-> student   allowed as a REQUEST: the first message makes the
--                         conversation PENDING; nobody can send again until the
--                         recipient accepts; if declined, nobody can send.
--   anything else         refused (tutor<->tutor, admin, suspended accounts…).
--   Existing conversations keep working whatever the pair (they were created
--   under the old rules); only the request status and suspension still apply.
--
-- get_or_create_conversation(other, group_context): reuses an existing thread
-- in EITHER participant order (the UNIQUE constraint is ordered, so (A,B) and
-- (B,A) can both exist on old data — whichever exists is reused, nothing is
-- deleted), otherwise checks the rule and creates the canonical pair
-- (least id first) under an advisory lock, so two clicks cannot make two.
--
-- send_message(conversation, content, attachment…): does everything in one
-- transaction or nothing — sender is a participant (a parent reading a child's
-- thread is refused), not suspended, request rules, content/attachment checks
-- (the stored object must be the sender's own, <= 10 MB, an allowed type — read
-- from storage, not trusted from the client), rate limit, insert. The
-- conversation preview and the live broadcast run in the same transaction
-- (migration 291 triggers).
--
-- RATE LIMITS (per sender, sliding windows):
--   messages:            20 per minute and 200 per hour, across all chats.
--   new conversations:   20 per hour.
--
-- Message ids now sort by time: uuid_generate_v7() is the default for new rows
-- (existing ids are left as they are).
--
-- Direct INSERT into messages / conversations is revoked by migration 299,
-- applied AFTER the code that calls these functions is deployed.
--
-- Additive and idempotent.

-- ---------------------------------------------------------------------------
-- 1. Time-ordered ids
-- ---------------------------------------------------------------------------
-- UUIDv7 (RFC 9562): 48-bit Unix ms timestamp, version 7, random rest.
-- gen_random_uuid() supplies the random bits (built in, no extension needed);
-- set_bit 52/53 turn its version nibble 0100 into 0111.
create or replace function public.uuid_generate_v7()
returns uuid
language sql
volatile
set search_path = public, pg_temp
as $$
  select encode(
    set_bit(
      set_bit(
        overlay(uuid_send(gen_random_uuid())
                placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
                from 1 for 6),
        52, 1),
      53, 1),
    'hex')::uuid;
$$;

alter table public.messages alter column id set default public.uuid_generate_v7();

-- Rate-limit lookups: the sender's recent messages.
create index if not exists idx_messages_sender_created on public.messages (sender_id, created_at desc);

-- Who opened a conversation (for the new-conversation rate limit).
alter table public.conversations add column if not exists created_by_id uuid references public.profiles(id) on delete set null;
create index if not exists idx_conversations_created_by on public.conversations (created_by_id, created_at desc)
  where created_by_id is not null;

-- ---------------------------------------------------------------------------
-- 2. Relationship helpers
-- ---------------------------------------------------------------------------
-- Is one of this parent's linked children connected to this tutor? Mirrors
-- /api/parent/tutors (sessions, active enrolments, approved memberships) plus
-- bookings, which the child-messages route already counted.
create or replace function public.parent_connected_to_tutor(p_parent_id uuid, p_tutor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.parent_child_links l
     where l.parent_id = p_parent_id
       and (
         exists (select 1 from public.sessions s where s.student_id = l.child_id and s.tutor_id = p_tutor_id)
         or exists (select 1 from public.bookings b where b.student_id = l.child_id and b.tutor_id = p_tutor_id)
         or exists (select 1 from public.group_enrollments e join public.groups g on g.id = e.group_id
                     where e.student_id = l.child_id and g.tutor_id = p_tutor_id
                       and e.status in ('ACTIVE', 'GRACE', 'SECURED'))
         or exists (select 1 from public.group_members m join public.groups g on g.id = m.group_id
                     where m.user_id = l.child_id and g.tutor_id = p_tutor_id
                       and m.status in ('approved', 'active'))
       )
  );
$$;

-- May p_from START a new conversation with p_to?
--   'open'    – yes, a normal conversation
--   'request' – yes, as a student-to-student message request
--   NULL      – no
create or replace function public.messaging_can_start(p_from uuid, p_to uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_from public.profiles%rowtype;
  v_to   public.profiles%rowtype;
begin
  if p_from is null or p_to is null or p_from = p_to then
    return null;
  end if;
  select * into v_from from public.profiles where id = p_from;
  if not found then return null; end if;
  select * into v_to from public.profiles where id = p_to;
  if not found then return null; end if;
  if coalesce(v_from.is_suspended, false) or coalesce(v_to.is_suspended, false) then
    return null;
  end if;

  -- student <-> tutor
  if (v_from.role = 'student' and v_to.role = 'tutor') or (v_from.role = 'tutor' and v_to.role = 'student') then
    return 'open';
  end if;

  -- parent <-> own child
  if (v_from.role = 'parent' and exists (select 1 from public.parent_child_links where parent_id = p_from and child_id = p_to))
     or (v_to.role = 'parent' and exists (select 1 from public.parent_child_links where parent_id = p_to and child_id = p_from)) then
    return 'open';
  end if;

  -- parent <-> tutor of one of their children
  if v_from.role = 'parent' and v_to.role = 'tutor' and public.parent_connected_to_tutor(p_from, p_to) then
    return 'open';
  end if;
  if v_from.role = 'tutor' and v_to.role = 'parent' and public.parent_connected_to_tutor(p_to, p_from) then
    return 'open';
  end if;

  -- student <-> student: a request
  if v_from.role = 'student' and v_to.role = 'student' then
    return 'request';
  end if;

  return null;
end;
$$;

revoke all on function public.parent_connected_to_tutor(uuid, uuid) from public, anon;
revoke all on function public.messaging_can_start(uuid, uuid) from public, anon;
grant execute on function public.parent_connected_to_tutor(uuid, uuid) to authenticated, service_role;
grant execute on function public.messaging_can_start(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Open (or reuse) a conversation
-- ---------------------------------------------------------------------------
create or replace function public._get_or_create_conversation_as(
  p_user_id          uuid,
  p_other_id         uuid,
  p_group_context_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_kind text;
  v_lo   uuid := least(p_user_id, p_other_id);
  v_hi   uuid := greatest(p_user_id, p_other_id);
begin
  if p_user_id is null then
    raise exception 'Sign in to send messages.' using errcode = '42501';
  end if;
  if p_other_id is null or p_other_id = p_user_id then
    raise exception 'You cannot message this person.' using errcode = 'P0001';
  end if;

  -- One creator at a time per pair.
  perform pg_advisory_xact_lock(hashtextextended('conversation:' || v_lo::text || ':' || v_hi::text, 0));

  -- Reuse whichever order exists (old data may hold both; keep both, pick the
  -- most recently active).
  select id into v_id
    from public.conversations
   where (participant_1_id = p_user_id and participant_2_id = p_other_id)
      or (participant_1_id = p_other_id and participant_2_id = p_user_id)
   order by last_message_at desc nulls last, created_at asc
   limit 1;
  if v_id is not null then
    return v_id;
  end if;

  v_kind := public.messaging_can_start(p_user_id, p_other_id);
  if v_kind is null then
    raise exception 'You cannot message this person.' using errcode = 'P0001';
  end if;

  if (select count(*) from public.conversations
       where created_by_id = p_user_id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'You have started a lot of new conversations. Try again in a while.' using errcode = 'P0001';
  end if;

  insert into public.conversations (participant_1_id, participant_2_id, created_by_id, group_context_id)
  values (v_lo, v_hi, p_user_id, p_group_context_id)
  on conflict (participant_1_id, participant_2_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.conversations where participant_1_id = v_lo and participant_2_id = v_hi;
  end if;
  return v_id;
end;
$$;

create or replace function public.get_or_create_conversation(
  p_other_id         uuid,
  p_group_context_id uuid default null
)
returns uuid
language sql
security definer
set search_path = public, pg_temp
as $$
  select public._get_or_create_conversation_as(auth.uid(), p_other_id, p_group_context_id);
$$;

revoke all on function public._get_or_create_conversation_as(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public._get_or_create_conversation_as(uuid, uuid, uuid) to service_role;
revoke all on function public.get_or_create_conversation(uuid, uuid) from public, anon;
grant execute on function public.get_or_create_conversation(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Send
-- ---------------------------------------------------------------------------
create or replace function public._send_message_as(
  p_sender_id       uuid,
  p_conversation_id uuid,
  p_content         text,
  p_attachment_path text default null,
  p_attachment_type text default null,
  p_attachment_name text default null
)
returns public.messages
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conv      public.conversations%rowtype;
  v_other     uuid;
  v_content   text := nullif(btrim(coalesce(p_content, '')), '');
  v_path      text := nullif(btrim(coalesce(p_attachment_path, '')), '');
  v_obj_size  bigint;
  v_obj_mime  text;
  v_student_pair boolean;
  v_row       public.messages%rowtype;
begin
  if p_sender_id is null then
    raise exception 'Sign in to send messages.' using errcode = '42501';
  end if;

  -- Lock the conversation: request-status changes and the first-message check
  -- are serialised per conversation.
  select * into v_conv from public.conversations where id = p_conversation_id for update;
  if not found then
    raise exception 'This conversation could not be found.' using errcode = 'P0001';
  end if;

  if p_sender_id not in (v_conv.participant_1_id, v_conv.participant_2_id) then
    if public.parent_may_read_conversation(p_conversation_id, p_sender_id) then
      raise exception 'You can read this conversation but not send in it.' using errcode = '42501';
    end if;
    raise exception 'This conversation could not be found.' using errcode = 'P0001';
  end if;
  v_other := case when p_sender_id = v_conv.participant_1_id then v_conv.participant_2_id else v_conv.participant_1_id end;

  if exists (select 1 from public.profiles where id = p_sender_id and coalesce(is_suspended, false)) then
    raise exception 'Your account cannot send messages right now.' using errcode = '42501';
  end if;

  -- Request rules.
  if v_conv.status = 'DECLINED' then
    raise exception 'This message request was declined.' using errcode = 'P0001';
  end if;

  select (select role from public.profiles where id = v_conv.participant_1_id) = 'student'
     and (select role from public.profiles where id = v_conv.participant_2_id) = 'student'
    into v_student_pair;

  if coalesce(v_student_pair, false) then
    if v_conv.status = 'PENDING' then
      if v_conv.initiated_by_id = p_sender_id then
        raise exception 'Waiting for them to accept your message request.' using errcode = 'P0001';
      end if;
      raise exception 'Accept the message request to continue chatting.' using errcode = 'P0001';
    end if;
    if v_conv.status is null and not exists (select 1 from public.messages where conversation_id = p_conversation_id) then
      -- The first message between two students IS the request.
      update public.conversations
         set status = 'PENDING', initiated_by_id = p_sender_id
       where id = p_conversation_id;
    end if;
    -- status NULL with earlier messages = a legacy open conversation: allowed.
  end if;

  -- Content.
  if v_content is null and v_path is null then
    raise exception 'Write a message or add an attachment.' using errcode = 'P0001';
  end if;
  if v_content is not null and char_length(v_content) > 4000 then
    raise exception 'That message is too long (4000 characters at most).' using errcode = 'P0001';
  end if;

  -- Attachment: must be the sender's own upload, in the private bucket, within limits.
  if v_path is not null then
    if p_attachment_type not in ('image', 'file', 'voice') then
      raise exception 'You can send photos, PDFs and voice notes only.' using errcode = 'P0001';
    end if;
    if v_path not like p_sender_id::text || '/%' or v_path like '%..%' then
      raise exception 'That attachment could not be found.' using errcode = 'P0001';
    end if;
    select (o.metadata ->> 'size')::bigint, lower(split_part(coalesce(o.metadata ->> 'mimetype', ''), ';', 1))
      into v_obj_size, v_obj_mime
      from storage.objects o
     where o.bucket_id = 'message-attachments' and o.name = v_path;
    if not found then
      raise exception 'That attachment could not be found.' using errcode = 'P0001';
    end if;
    if coalesce(v_obj_size, 0) > 10485760 then
      raise exception 'That file is over 10 MB.' using errcode = 'P0001';
    end if;
    if not (
      (p_attachment_type = 'image' and v_obj_mime in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif'))
      or (p_attachment_type = 'file' and v_obj_mime = 'application/pdf')
      or (p_attachment_type = 'voice' and v_obj_mime in ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/x-m4a', 'audio/wav'))
    ) then
      raise exception 'You can send photos, PDFs and voice notes only.' using errcode = 'P0001';
    end if;
  end if;

  -- Rate limit (sliding windows, all conversations).
  if (select count(*) from public.messages where sender_id = p_sender_id and created_at > now() - interval '1 minute') >= 20
     or (select count(*) from public.messages where sender_id = p_sender_id and created_at > now() - interval '1 hour') >= 200 then
    raise exception 'You are sending messages too quickly. Wait a minute and try again.' using errcode = 'P0001';
  end if;

  insert into public.messages (
    conversation_id, sender_id, content,
    attachment_path, attachment_type, attachment_name, attachment_mime, attachment_size
  ) values (
    p_conversation_id, p_sender_id, v_content,
    v_path,
    case when v_path is null then null else p_attachment_type end,
    case when v_path is null then null else left(nullif(btrim(coalesce(p_attachment_name, '')), ''), 200) end,
    v_obj_mime,
    v_obj_size
  )
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.send_message(
  p_conversation_id uuid,
  p_content         text,
  p_attachment_path text default null,
  p_attachment_type text default null,
  p_attachment_name text default null
)
returns public.messages
language sql
security definer
set search_path = public, pg_temp
as $$
  select * from public._send_message_as(auth.uid(), p_conversation_id, p_content,
                                         p_attachment_path, p_attachment_type, p_attachment_name);
$$;

revoke all on function public._send_message_as(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public._send_message_as(uuid, uuid, text, text, text, text) to service_role;
revoke all on function public.send_message(uuid, text, text, text, text) from public, anon;
grant execute on function public.send_message(uuid, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Parent <-> child conversation, created when the parent links
-- ---------------------------------------------------------------------------
-- Replaces migration 057's function, which inserted messages.message_type /
-- messages.updated_at (dropped long ago) — on a database where that trigger
-- still exists, linking a parent would FAIL. No welcome message is written:
-- the conversation simply exists, empty, in both inboxes.
create or replace function public.create_parent_child_conversation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.conversations
     where (participant_1_id = new.parent_id and participant_2_id = new.child_id)
        or (participant_1_id = new.child_id and participant_2_id = new.parent_id)
  ) then
    insert into public.conversations (participant_1_id, participant_2_id, created_by_id)
    values (least(new.parent_id, new.child_id), greatest(new.parent_id, new.child_id), new.parent_id)
    on conflict (participant_1_id, participant_2_id) do nothing;
  end if;
  return new;
exception when others then
  -- Never block a parent link over the chat.
  raise warning 'create_parent_child_conversation: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.create_parent_child_conversation() from public, anon, authenticated;

drop trigger if exists trigger_create_parent_child_conversation on public.parent_child_links;
create trigger trigger_create_parent_child_conversation
  after insert on public.parent_child_links
  for each row execute function public.create_parent_child_conversation();

-- Backfill: every existing link gets its conversation (additive; nothing removed).
insert into public.conversations (participant_1_id, participant_2_id, created_by_id, created_at)
select distinct on (least(l.parent_id, l.child_id), greatest(l.parent_id, l.child_id))
       least(l.parent_id, l.child_id), greatest(l.parent_id, l.child_id), l.parent_id, l.created_at
  from public.parent_child_links l
 where l.parent_id <> l.child_id
   and not exists (
     select 1 from public.conversations c
      where (c.participant_1_id = l.parent_id and c.participant_2_id = l.child_id)
         or (c.participant_1_id = l.child_id and c.participant_2_id = l.parent_id)
   )
 order by least(l.parent_id, l.child_id), greatest(l.parent_id, l.child_id), l.created_at
on conflict (participant_1_id, participant_2_id) do nothing;
