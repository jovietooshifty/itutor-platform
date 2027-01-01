-- 346: reporting class stream posts and replies.
--
-- App Store guideline 1.2: people must be able to report offensive content.
-- Messages already have this (304); the class stream did not.
--
-- ADDITIVE ONLY: one new table. Writes go through /api/stream/reports with the
-- service role; nobody else can read or write it.

create table if not exists public.stream_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_user_id uuid references public.profiles(id) on delete set null,
  group_id uuid references public.groups(id) on delete set null,
  post_id uuid references public.stream_posts(id) on delete set null,
  reply_id uuid references public.stream_replies(id) on delete set null,
  reason text not null check (reason in ('harassment', 'spam', 'inappropriate', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  -- The text as it was when reported, so a deleted post can still be reviewed.
  excerpt text,
  status text not null default 'open' check (status in ('open', 'reviewed', 'actioned', 'dismissed')),
  review_note text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists stream_reports_status_idx on public.stream_reports (status, created_at desc);
create index if not exists stream_reports_reporter_idx on public.stream_reports (reporter_id, created_at desc);

alter table public.stream_reports enable row level security;
revoke all on public.stream_reports from anon, authenticated;
