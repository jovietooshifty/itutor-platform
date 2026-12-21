-- 299: Messaging lockdown — the functions become the only way in
--
-- APPLY LAST, AFTER the messaging-rebuild code is deployed everywhere (the
-- code calls send_message / get_or_create_conversation / mark_conversation_read
-- / respond_to_message_request instead of writing tables). Applying this
-- earlier breaks sending for any client still running the old code.
--
-- After this, signed-in users (and anon) cannot INSERT, UPDATE or DELETE rows
-- in messages or conversations directly. Everything goes through the
-- SECURITY DEFINER functions of migrations 292-296, which enforce who may talk
-- to whom, the student-to-student request rule, parent read-only access and the
-- rate limit. Server code using the service role still can (and the group
-- private-message route now calls the same function).
--
-- Reads are left alone (SELECT policies stay) so nothing breaks; the app no
-- longer reads messages directly. Dropping the read policies is listed as a
-- follow-up awaiting approval.
--
-- Idempotent; drops policies only (no data).

drop policy if exists msg_insert_dm_only on public.messages;
drop policy if exists conv_insert on public.conversations;

revoke insert, update, delete, truncate on public.messages from anon, authenticated;
revoke insert, update, delete, truncate on public.conversations from anon, authenticated;
revoke all on public.messages from anon;
revoke all on public.conversations from anon;
