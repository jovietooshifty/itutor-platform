-- Sign in with Apple refresh tokens (encrypted), kept only so they can be revoked
-- when the account is deleted. Server access only: RLS is on with no policies.
create table if not exists public.apple_refresh_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  token_encrypted text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, client_id)
);

alter table public.apple_refresh_tokens enable row level security;
revoke all on public.apple_refresh_tokens from anon, authenticated;
