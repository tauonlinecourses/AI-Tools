-- DRY RUN: 028 new accounts start pending
-- Paste into Supabase -> SQL Editor -> Run. It ends with a red error ON PURPOSE:
-- that error undoes everything, so nothing in the database changes. The
-- results (PASS/FAIL lines) are in the error message.
-- Built from migrations/028_new_users_pending_by_default.sql by dry-runs/build.py; do not edit by hand.

do $dryrun$
declare
  v_r text := '';
  v_fails int := 0;
  v_ok boolean;
  v_tag text := substr(md5(random()::text), 1, 8);
  v_team uuid;
  v_admin uuid;
  v_u uuid;
  v_status text;
  v_group uuid;
  v_name text;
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
  select id into v_admin from public.groups
    where slug in ('admin-all-tools', 'Admin (all tools)') limit 1;

  -- How the CURRENT trigger treats a sign-up that asks to be approved.
  v_u := pg_temp.dry_user('dry-run-before-' || v_tag || '@example.test',
    '{}'::jsonb, '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_r := v_r || E'\nINFO  Before the change, a sign-up asking to be approved got status: '
    || coalesce(v_status, '(no profile)');

  -- The migration, exactly as in the file -----------------------------------
  -- New accounts start as pending unless the server approved them.
  --
  -- Before (010): handle_new_user read status and requested_group_id from
  -- raw_user_meta_data and fell back to 'approved'. Anyone with the public anon
  -- key can create an account and set raw_user_meta_data, so a direct Auth
  -- sign-up could approve itself. Google sign-in (next change) needs open
  -- sign-ups, so this must be closed first.
  --
  -- After: both values come from raw_app_meta_data, which only the service role
  -- can set (hub admin invite and /api/register), and the fallback is 'pending'.
  -- A requested team that is the Admin team is ignored.
  -- The hub server still sets the final status right after creating a user
  -- (ensureProfileStatus), so invites and self-registration behave as before.
  -- Existing profiles do not change.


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
  begin
    meta_status := coalesce(new.raw_app_meta_data ->> 'status', '');
    if meta_status in ('pending', 'approved', 'rejected') then
      next_status := meta_status;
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

    insert into public.profiles (id, display_name, status, requested_group_id)
    values (
      new.id,
      split_part(coalesce(new.email, ''), '@', 1),
      next_status,
      next_group
    )
    on conflict (id) do nothing;
    return new;
  end;
  $fn$;

  revoke execute on function public.handle_new_user() from public, anon, authenticated;

  -- Checks ------------------------------------------------------------------
  v_u := pg_temp.dry_user('dry-run-a-' || v_tag || '@example.test',
    '{}'::jsonb, '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_ok := v_status = 'pending';
  v_r := v_r || pg_temp.line(v_ok, 'A sign-up asking to be approved (user metadata) starts pending: ' || coalesce(v_status, '(no profile)'));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_u := pg_temp.dry_user('dry-run-b-' || v_tag || '@example.test',
    '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_ok := v_status = 'approved';
  v_r := v_r || pg_temp.line(v_ok, 'An account the server approves (app metadata) starts approved: ' || coalesce(v_status, '(no profile)'));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_u := pg_temp.dry_user('dry-run-c-' || v_tag || '@example.test');
  select status, display_name into v_status, v_name from public.profiles where id = v_u;
  v_ok := v_status = 'pending' and v_name = 'dry-run-c-' || v_tag;
  v_r := v_r || pg_temp.line(v_ok, format('A plain new account starts pending (%s), display name is the username (%s)', v_status, v_name));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_u := pg_temp.dry_user('dry-run-d-' || v_tag || '@example.test',
    jsonb_build_object('status', 'pending', 'requested_group_id', v_team));
  select requested_group_id into v_group from public.profiles where id = v_u;
  v_ok := v_group = v_team;
  v_r := v_r || pg_temp.line(v_ok, 'Registration keeps the requested team (server-set)');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_u := pg_temp.dry_user('dry-run-e-' || v_tag || '@example.test',
    '{}'::jsonb, jsonb_build_object('requested_group_id', v_team));
  select requested_group_id into v_group from public.profiles where id = v_u;
  v_ok := v_group is null;
  v_r := v_r || pg_temp.line(v_ok, 'A team requested through user metadata is ignored');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  if v_admin is not null then
    v_u := pg_temp.dry_user('dry-run-f-' || v_tag || '@example.test',
      jsonb_build_object('status', 'pending', 'requested_group_id', v_admin));
    select requested_group_id into v_group from public.profiles where id = v_u;
    v_ok := v_group is null;
  v_r := v_r || pg_temp.line(v_ok, 'Requesting the Admin team is ignored');
    v_fails := v_fails + (not coalesce(v_ok, false))::int;
  end if;

  v_ok := not has_function_privilege('anon', 'public.handle_new_user()', 'execute')
    and not has_function_privilege('authenticated', 'public.handle_new_user()', 'execute');
  v_r := v_r || pg_temp.line(v_ok, 'Signed-out and signed-in users cannot call the new-account function directly');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Report, then undo everything -------------------------------------------
  raise exception using message =
    'DRY RUN FINISHED: ' || v_fails || ' check(s) failed. NOTHING WAS SAVED '
    || '(this error is on purpose; it undoes the whole script).' || E'\n' || v_r;
end
$dryrun$;
