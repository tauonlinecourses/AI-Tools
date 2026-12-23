-- University login (Google sign-in on TAU's mail.tau.ac.il domain) + whitelist.
--
-- 1. allowed_emails / allowed_email_groups: addresses an admin approved ahead
--    of their first login, with their teams. Service role only.
-- 2. handle_new_user: a whitelisted address starts approved, joins its teams,
--    and the entry is marked claimed. Server-set app_metadata still wins (028).
--    Google sign-ins count as "password set", so the invite gate never blocks them.
-- 3. on_auth_identity_created: an existing account that gains a Google login
--    (Supabase links same-email logins) is marked "password set" too.
-- 4. hook_restrict_signup_domain: Supabase "Before User Created" hook that
--    refuses any new account outside @mail.tau.ac.il. It only runs once it is
--    switched on in the dashboard (Authentication -> Hooks).
-- Requires 028. Existing users and profiles do not change.

begin;

-- 1. Whitelist ------------------------------------------------------------

create table if not exists public.allowed_emails (
  email text primary key
    check (email = lower(btrim(email)) and email like '%@mail.tau.ac.il'),
  added_by uuid references public.profiles (id) on delete set null,
  added_at timestamptz not null default now(),
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz
);

create table if not exists public.allowed_email_groups (
  email text not null references public.allowed_emails (email) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  primary key (email, group_id)
);

create index if not exists idx_allowed_email_groups_group_id
  on public.allowed_email_groups (group_id);

-- RLS on with no policies: only the service role (hub admin API) can use them.
alter table public.allowed_emails enable row level security;
alter table public.allowed_email_groups enable row level security;

-- 2. New users -----------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta_status text;
  meta_group text;
  next_status text;
  next_group uuid;
  login_email text;
  whitelisted boolean := false;
  is_google boolean;
begin
  login_email := lower(btrim(coalesce(new.email, '')));
  is_google := coalesce(new.raw_app_meta_data ->> 'provider', '') = 'google';

  meta_status := coalesce(new.raw_app_meta_data ->> 'status', '');
  if meta_status in ('pending', 'approved', 'rejected') then
    next_status := meta_status;
  elsif exists (
    select 1 from public.allowed_emails a
    where a.email = login_email and a.claimed_by is null
  ) then
    next_status := 'approved';
    whitelisted := true;
  else
    next_status := 'pending';
  end if;

  meta_group := coalesce(new.raw_app_meta_data ->> 'requested_group_id', '');
  if meta_group ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select g.id into next_group
    from public.groups g
    where g.id = meta_group::uuid
      and g.slug not in ('admin-all-tools', 'Admin (all tools)');
  else
    next_group := null;
  end if;

  insert into public.profiles (
    id, display_name, status, requested_group_id, password_set_at
  )
  values (
    new.id,
    split_part(login_email, '@', 1),
    next_status,
    next_group,
    case when is_google then now() else null end
  )
  on conflict (id) do nothing;

  if whitelisted then
    insert into public.group_members (group_id, user_id)
    select ag.group_id, new.id
    from public.allowed_email_groups ag
    where ag.email = login_email
    on conflict do nothing;

    update public.allowed_emails
    set claimed_by = new.id, claimed_at = now()
    where email = login_email;
  end if;

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- 3. Google login added to an existing account -----------------------------

create or replace function public.handle_new_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.provider = 'google' then
    update public.profiles
    set password_set_at = coalesce(password_set_at, now()),
        invite_token = null
    where id = new.user_id;
  end if;
  return new;
end;
$$;

revoke execute on function public.handle_new_identity() from public, anon, authenticated;

drop trigger if exists on_auth_identity_created on auth.identities;
create trigger on_auth_identity_created
  after insert on auth.identities
  for each row execute function public.handle_new_identity();

-- 4. Before User Created hook: TAU accounts only ---------------------------

create or replace function public.hook_restrict_signup_domain(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  login_email text := lower(btrim(coalesce(event -> 'user' ->> 'email', '')));
begin
  if login_email like '%@mail.tau.ac.il' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Only Tel Aviv University accounts can sign in.'
    )
  );
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_restrict_signup_domain(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_restrict_signup_domain(jsonb) from public, anon, authenticated;

commit;
