-- 291: Per-user live channels for messages (Messaging rebuild, commit 2)
--
-- Before: the Messages badge subscribed to postgres_changes INSERT on
-- public.messages with NO filter, i.e. every signed-in browser was asked about
-- every message anyone sent, then looked each one up. (On staging it never even
-- fired: messages is not in the supabase_realtime publication.)
--
-- After: every user has ONE private Realtime Broadcast channel, topic
-- "user:<their id>". When a message is saved, the database itself sends it to
-- the RECIPIENT's channel and to the channel of any parent allowed to read it
-- (migration 225: child's thread with a tutor, sent after the link date).
-- Nobody else receives anything. Realtime Authorization (RLS on
-- realtime.messages) lets a user join only their own "user:<id>" topic, and
-- gives clients no INSERT, so nobody can broadcast into someone else's channel.
--
-- Also fixes the conversation preview trigger: it was SECURITY INVOKER and
-- conversations has no UPDATE policy, so last_message_at / preview silently
-- never changed for user-sent messages. It now runs as definer and describes
-- attachments ("🎤 Voice note" / "📎 Attachment") instead of a NULL preview.
--
-- Additive and idempotent. The broadcast is best-effort: realtime.send only
-- warns on failure, and the trigger swallows errors, so a Realtime problem can
-- never stop a message from being saved.
--
-- Dashboard: nothing is required. Messages are sent with private = true, which
-- only private-channel subscribers can receive. Optionally turn OFF "Allow
-- public access" in Realtime settings once no feature uses public channels.

-- ---------------------------------------------------------------------------
-- 1. Who may join which topic
-- ---------------------------------------------------------------------------
drop policy if exists "messaging: join own user channel" on realtime.messages;
create policy "messaging: join own user channel" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and (select realtime.topic()) = 'user:' || (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- 2. Preview text for a message (shared by the trigger and send_message)
-- ---------------------------------------------------------------------------
create or replace function public.message_preview(p_content text, p_attachment_type text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(
    nullif(left(btrim(coalesce(p_content, '')), 100), ''),
    case
      when p_attachment_type = 'voice' then '🎤 Voice note'
      when p_attachment_type is not null then '📎 Attachment'
    end
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Conversation preview: run as definer so it actually updates
-- ---------------------------------------------------------------------------
create or replace function public.update_conversation_on_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.conversations
     set last_message_at = new.created_at,
         last_message_preview = public.message_preview(new.content, new.attachment_type),
         updated_at = now()
   where id = new.conversation_id
     and (last_message_at is null or last_message_at <= new.created_at);
  return new;
end;
$$;

drop trigger if exists trigger_update_conversation_on_message on public.messages;
create trigger trigger_update_conversation_on_message
  after insert on public.messages
  for each row execute function public.update_conversation_on_message();

-- ---------------------------------------------------------------------------
-- 4. Deliver each new message to the recipient and allowed parents only
-- ---------------------------------------------------------------------------
create or replace function public.messaging_broadcast_new_message()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_conv      public.conversations%rowtype;
  v_recipient uuid;
  v_parent    uuid;
  v_payload   jsonb;
begin
  select * into v_conv from public.conversations where id = new.conversation_id;
  if not found then
    return null;
  end if;

  v_recipient := case when new.sender_id = v_conv.participant_1_id
                      then v_conv.participant_2_id else v_conv.participant_1_id end;

  -- No storage path in the payload: the file is opened through the
  -- attachment route, which re-checks access.
  v_payload := jsonb_build_object(
    'message', jsonb_build_object(
      'id', new.id,
      'conversation_id', new.conversation_id,
      'sender_id', new.sender_id,
      'content', new.content,
      'attachment_type', new.attachment_type,
      'attachment_name', new.attachment_name,
      'has_attachment', coalesce(nullif(new.attachment_path, ''), nullif(new.attachment_url, '')) is not null,
      'is_read', false,
      'created_at', new.created_at
    ),
    'conversation', jsonb_build_object(
      'id', v_conv.id,
      'status', v_conv.status,
      'initiated_by_id', v_conv.initiated_by_id,
      'last_message_preview', public.message_preview(new.content, new.attachment_type),
      'last_message_at', new.created_at
    )
  );

  perform realtime.send(v_payload || jsonb_build_object('audience', 'participant'),
                        'message', 'user:' || v_recipient::text, true);

  -- Parents who may read this thread (225: child + tutor, from the link date).
  for v_parent in
    select distinct l.parent_id
      from public.parent_child_links l
     where l.child_id in (v_conv.participant_1_id, v_conv.participant_2_id)
       and l.parent_id not in (v_conv.participant_1_id, v_conv.participant_2_id)
  loop
    if public.parent_may_read_conversation(v_conv.id, v_parent)
       and new.created_at >= public.parent_read_floor(v_conv.id, v_parent) then
      perform realtime.send(v_payload || jsonb_build_object('audience', 'parent'),
                            'message', 'user:' || v_parent::text, true);
    end if;
  end loop;

  return null;
exception when others then
  raise warning 'messaging_broadcast_new_message: %', sqlerrm;
  return null;
end;
$$;

revoke all on function public.messaging_broadcast_new_message() from public, anon, authenticated;

drop trigger if exists trg_messaging_broadcast_new_message on public.messages;
create trigger trg_messaging_broadcast_new_message
  after insert on public.messages
  for each row execute function public.messaging_broadcast_new_message();
