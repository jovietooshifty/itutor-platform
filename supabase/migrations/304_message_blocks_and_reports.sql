-- 304: blocking and reporting in Messages (owner, 2 Dec 2026).
--
-- Figma "iTutor Messages" S22-6 (report a message: Bullying or harassment,
-- Spam, Inappropriate content, Something else; "iTutor's safety team reviews
-- reports. <name> won't know who reported.") and MS07 (conversation info:
-- Report a problem, Block <name>). Spec rule: blocking stops private messages
-- between the two accounts. It does not cancel a class or refund a payment.
--
-- ADDITIVE ONLY: two new tables and one new trigger. No existing row, message
-- or conversation is changed or removed. Rolling back = drop the trigger, the
-- function and the two tables.
--
-- Writes go through the app's API routes with the service role
-- (/api/messages/blocks, /api/messages/reports, /api/admin/message-reports),
-- so the client grants below are read-own only.

-- ── blocks ───────────────────────────────────────────────────────────────
create table if not exists public.message_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint message_blocks_not_self check (blocker_id <> blocked_id)
);

create index if not exists message_blocks_blocked_idx on public.message_blocks (blocked_id);

alter table public.message_blocks enable row level security;

drop policy if exists message_blocks_select_own on public.message_blocks;
create policy message_blocks_select_own on public.message_blocks
  for select to authenticated
  using (blocker_id = auth.uid());

revoke all on public.message_blocks from anon;
revoke insert, update, delete on public.message_blocks from authenticated;

comment on table public.message_blocks is
  'Messages: blocker_id has blocked blocked_id. Either direction stops new messages between the two (trigger messages_block_guard). Written only by /api/messages/blocks.';

-- ── reports ──────────────────────────────────────────────────────────────
create table if not exists public.message_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_user_id uuid references public.profiles(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id uuid references public.messages(id) on delete set null,
  reason text not null check (reason in ('harassment', 'spam', 'inappropriate', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  -- What the message said when it was reported, so an unsent or expired
  -- message can still be reviewed.
  message_excerpt text,
  message_sent_at timestamptz,
  also_blocked boolean not null default false,
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  review_note text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists message_reports_status_idx on public.message_reports (status, created_at desc);
create index if not exists message_reports_reporter_idx on public.message_reports (reporter_id, created_at desc);
create index if not exists message_reports_reported_idx on public.message_reports (reported_user_id);

alter table public.message_reports enable row level security;

drop policy if exists message_reports_select_own on public.message_reports;
create policy message_reports_select_own on public.message_reports
  for select to authenticated
  using (reporter_id = auth.uid());

revoke all on public.message_reports from anon;
revoke insert, update, delete on public.message_reports from authenticated;

comment on table public.message_reports is
  'Messages: a report on a message or a whole conversation. The reported person is never told who reported. Reviewed at /admin/message-reports.';

-- ── the guard ────────────────────────────────────────────────────────────
-- Every new message passes here, whichever path inserts it (send_message,
-- system messages). A block in either direction stops it. The wording does not
-- say who blocked whom, so a blocked person is not told.
create or replace function public.messages_block_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_other uuid;
begin
  select case when c.participant_1_id = new.sender_id then c.participant_2_id else c.participant_1_id end
    into v_other
    from public.conversations c
   where c.id = new.conversation_id;

  if v_other is not null and exists (
    select 1 from public.message_blocks b
     where (b.blocker_id = new.sender_id and b.blocked_id = v_other)
        or (b.blocker_id = v_other and b.blocked_id = new.sender_id)
  ) then
    raise exception 'You cannot message this person.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.messages_block_guard() from public, anon, authenticated;

drop trigger if exists messages_block_guard on public.messages;
create trigger messages_block_guard
  before insert on public.messages
  for each row execute function public.messages_block_guard();
