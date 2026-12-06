-- Durable invite links: reusable until the invited user sets a password.
-- The hub shares /auth/set-password?invite=<token>; each open mints a fresh
-- Auth session. Supabase's own invite OTPs remain one-time.

alter table public.profiles
  add column if not exists invite_token text;

alter table public.profiles
  add column if not exists password_set_at timestamptz;

create unique index if not exists idx_profiles_invite_token
  on public.profiles (invite_token)
  where invite_token is not null;

-- Existing accounts (no durable invite pending) must not get invite links.
-- Prefer encrypted_password when present; also mark anyone without an active
-- invite_token (legacy / self-reg / already completed invite).
update public.profiles p
set password_set_at = coalesce(p.password_set_at, timezone('utc', now()))
from auth.users u
where u.id = p.id
  and nullif(u.encrypted_password, '') is not null
  and p.password_set_at is null;

update public.profiles
set password_set_at = timezone('utc', now())
where password_set_at is null
  and invite_token is null;
