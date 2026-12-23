-- DRY RUN: 029 university login whitelist
-- Paste into Supabase -> SQL Editor -> Run. It ends with a red error ON PURPOSE:
-- that error undoes everything, so nothing in the database changes. The
-- results (PASS/FAIL lines) are in the error message.
-- Built from migrations/029_university_login_whitelist.sql by dry-runs/build.py; do not edit by hand.

do $dryrun$
declare
  v_r text := '';
  v_fails int := 0;
  v_ok boolean;
  v_tag text := substr(md5(random()::text), 1, 8);
  v_team uuid;
  v_wl text;
  v_wl2 text;
  v_u uuid;
  v_status text;
  v_pw timestamptz;
  v_claimed uuid;
  v_msg text;
  v_res jsonb;
begin

  -- Helpers (temporary: they disappear with the rollback) ------------------

  -- A fake Auth account. Fires the same trigger a real sign-up fires.
  create function pg_temp.dry_user(
    p_email text,
    p_app jsonb default '{}'::jsonb,
    p_user jsonb default '{}'::jsonb
  ) returns uuid language plpgsql as $h$
  declare
    v_id uuid := gen_random_uuid();
  begin
    insert into auth.users (
      instance_id, id, aud, role, email,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated',
      'authenticated', p_email, p_app, p_user, now(), now()
    );
    return v_id;
  end
  $h$;

  -- Rows the given user can see, as the app would see them (RLS applies).
  -- Returns -1 if the query itself fails.
  create function pg_temp.count_as(p_user uuid, p_from text)
  returns bigint language plpgsql as $h$
  declare
    v_n bigint;
  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    execute 'set local role authenticated';
    begin
      execute 'select count(*) from ' || p_from into v_n;
    exception when others then
      v_n := -1;
    end;
    execute 'reset role';
    return v_n;
  end
  $h$;

  -- Runs a statement as the given user: 'ok' or the error message.
  create function pg_temp.try_as(p_user uuid, p_sql text)
  returns text language plpgsql as $h$
  declare
    v_result text := 'ok';
  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_user::text, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', p_user::text, true);
    execute 'set local role authenticated';
    begin
      execute p_sql;
    exception when others then
      v_result := sqlerrm;
    end;
    execute 'reset role';
    return v_result;
  end
  $h$;

  create function pg_temp.line(p_ok boolean, p_label text)
  returns text language sql as $h$
    select E'\n' || case when coalesce(p_ok, false) then 'PASS  ' else 'FAIL  ' end || p_label
  $h$;

  -- Test data (fake teams and accounts) -------------------------------------
  insert into public.groups (name, slug)
    values ('Dry run team ' || v_tag, 'dry-run-team-' || v_tag) returning id into v_team;
  v_wl := 'dry-run-wl-' || v_tag || '@mail.tau.ac.il';
  v_wl2 := 'dry-run-wl2-' || v_tag || '@mail.tau.ac.il';

  -- The migration, exactly as in the file -----------------------------------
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
  as $fn$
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
  $fn$;

  revoke execute on function public.handle_new_user() from public, anon, authenticated;

  -- 3. Google login added to an existing account -----------------------------

  create or replace function public.handle_new_identity()
  returns trigger
  language plpgsql
  security definer
  set search_path = public
  as $fn$
  begin
    if new.provider = 'google' then
      update public.profiles
      set password_set_at = coalesce(password_set_at, now()),
          invite_token = null
      where id = new.user_id;
    end if;
    return new;
  end;
  $fn$;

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
  as $fn$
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
  $fn$;

  grant usage on schema public to supabase_auth_admin;
  grant execute on function public.hook_restrict_signup_domain(jsonb) to supabase_auth_admin;
  revoke execute on function public.hook_restrict_signup_domain(jsonb) from public, anon, authenticated;

  -- Checks ------------------------------------------------------------------
  insert into public.allowed_emails (email) values (v_wl), (v_wl2);
  insert into public.allowed_email_groups (email, group_id) values (v_wl, v_team), (v_wl2, v_team);

  -- Whitelisted person, first university login.
  v_u := pg_temp.dry_user(v_wl, '{"provider": "google", "providers": ["google"]}'::jsonb);
  select status, password_set_at into v_status, v_pw from public.profiles where id = v_u;
  select claimed_by into v_claimed from public.allowed_emails where email = v_wl;
  v_ok := v_status = 'approved'
    and exists (select 1 from public.group_members where user_id = v_u and group_id = v_team)
    and v_claimed = v_u and v_pw is not null;
  v_r := v_r || pg_temp.line(v_ok, format('Whitelisted university login: approved (%s), in the team, entry marked used, no password step', v_status));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Not whitelisted, first university login.
  v_u := pg_temp.dry_user('dry-run-new-' || v_tag || '@mail.tau.ac.il',
    '{"provider": "google", "providers": ["google"]}'::jsonb);
  select status, password_set_at into v_status, v_pw from public.profiles where id = v_u;
  v_ok := v_status = 'pending' and v_pw is not null
    and not exists (select 1 from public.group_members where user_id = v_u);
  v_r := v_r || pg_temp.line(v_ok, format('Not whitelisted university login: pending (%s), no teams, no password step', v_status));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Whitelisted address, but the server already set a status: server wins.
  v_u := pg_temp.dry_user(v_wl2, '{"provider": "email", "status": "pending"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  select claimed_by into v_claimed from public.allowed_emails where email = v_wl2;
  v_ok := v_status = 'pending' and v_claimed is null;
  v_r := v_r || pg_temp.line(v_ok, format('A server-set status wins over the whitelist (%s)', v_status));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Password registration, later adds university login (linked account).
  v_u := pg_temp.dry_user('dry-run-pw-' || v_tag || '@mail.tau.ac.il',
    '{"provider": "email", "status": "pending"}'::jsonb);
  select password_set_at into v_pw from public.profiles where id = v_u;
  v_ok := v_pw is null;
  v_r := v_r || pg_temp.line(v_ok, 'Password registration still has no password date until the server sets it');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;
  update public.profiles set invite_token = 'dry-run-' || v_tag where id = v_u;
  insert into auth.identities (provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid()::text, v_u,
    jsonb_build_object('sub', v_u::text, 'email', 'dry-run-pw-' || v_tag || '@mail.tau.ac.il'),
    'google', now(), now(), now());
  select password_set_at into v_pw from public.profiles where id = v_u;
  v_ok := v_pw is not null
    and (select invite_token from public.profiles where id = v_u) is null;
  v_r := v_r || pg_temp.line(v_ok, 'Adding a university login to an existing account skips the password step and clears its invite link');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- The whitelist only takes clean mail.tau.ac.il addresses.
  foreach v_msg in array array['dry-run@tauex.tau.ac.il', 'dry-run@gmail.com', 'Dry-Run@mail.tau.ac.il'] loop
    begin
      insert into public.allowed_emails (email) values (v_msg);
      v_ok := false;
    exception when check_violation then
      v_ok := true;
    end;
  v_r := v_r || pg_temp.line(v_ok, 'The whitelist refuses the stored address ' || v_msg);
    v_fails := v_fails + (not coalesce(v_ok, false))::int;
  end loop;

  -- Signed-in users cannot read the whitelist.
  v_ok := pg_temp.count_as(v_u, 'public.allowed_emails') = 0
    and pg_temp.count_as(v_u, 'public.allowed_email_groups') = 0;
  v_r := v_r || pg_temp.line(v_ok, 'Signed-in users see nothing in the whitelist tables');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- TAU-only rule (the hook; it only runs once switched on in the dashboard).
  foreach v_msg in array array['someone@mail.tau.ac.il', 'Someone@MAIL.tau.ac.il'] loop
    v_res := public.hook_restrict_signup_domain(
      jsonb_build_object('user', jsonb_build_object('email', v_msg)));
    v_ok := v_res = '{}'::jsonb;
  v_r := v_r || pg_temp.line(v_ok, 'TAU-only rule lets in ' || v_msg);
    v_fails := v_fails + (not coalesce(v_ok, false))::int;
  end loop;
  foreach v_msg in array array['someone@gmail.com', 'someone@tauex.tau.ac.il',
    'someone@mail.tau.ac.il.evil.com', 'someone@tau.ac.il'] loop
    v_res := public.hook_restrict_signup_domain(
      jsonb_build_object('user', jsonb_build_object('email', v_msg)));
    v_ok := v_res ? 'error';
  v_r := v_r || pg_temp.line(v_ok, 'TAU-only rule refuses ' || v_msg);
    v_fails := v_fails + (not coalesce(v_ok, false))::int;
  end loop;

  v_ok := has_function_privilege('supabase_auth_admin', 'public.hook_restrict_signup_domain(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.hook_restrict_signup_domain(jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.hook_restrict_signup_domain(jsonb)', 'execute');
  v_r := v_r || pg_temp.line(v_ok, 'Only Supabase Auth can run the TAU-only rule');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Report, then undo everything -------------------------------------------
  raise exception using message =
    'DRY RUN FINISHED: ' || v_fails || ' check(s) failed. NOTHING WAS SAVED '
    || '(this error is on purpose; it undoes the whole script).' || E'\n' || v_r;
end
$dryrun$;
