"""Build the dry-run SQL scripts from the migration files.

Each script runs ONE migration plus checks inside a single DO block that ends
with a deliberate error, so Postgres undoes everything: nothing is saved, even
if the editor or a check behaves unexpectedly. Results are in that error text.

Run from anywhere:  python apps/course-builder/supabase/dry-runs/build.py
Re-run it whenever a migration file changes.
"""

from pathlib import Path

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parent / "migrations"

HELPERS = r"""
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
"""

FOOTER = r"""
  -- Report, then undo everything -------------------------------------------
  raise exception using message =
    'DRY RUN FINISHED: ' || v_fails || ' check(s) failed. NOTHING WAS SAVED '
    || '(this error is on purpose; it undoes the whole script).' || E'\n' || v_r;
end
$dryrun$;
"""


def migration_body(name: str) -> str:
    """Migration text without its own begin/commit, with $$ re-tagged."""
    text = (MIGRATIONS / name).read_text(encoding="utf-8")
    lines = [
        line for line in text.splitlines()
        if line.strip().lower() not in ("begin;", "commit;")
    ]
    body = "\n".join(lines).replace("$$", "$fn$")
    for tag in ("$dryrun$", "$h$"):
        assert tag not in body, f"{name} already uses {tag}"
    return "\n".join("  " + line if line else "" for line in body.splitlines())


def script(title: str, migration: str, declare: str, setup: str, checks: str) -> str:
    return f"""-- DRY RUN: {title}
-- Paste into Supabase -> SQL Editor -> Run. It ends with a red error ON PURPOSE:
-- that error undoes everything, so nothing in the database changes. The
-- results (PASS/FAIL lines) are in the error message.
-- Built from migrations/{migration} by dry-runs/build.py; do not edit by hand.

do $dryrun$
declare
  v_r text := '';
  v_fails int := 0;
  v_ok boolean;
  v_tag text := substr(md5(random()::text), 1, 8);
{declare}
begin
{HELPERS}
  -- Test data (fake teams and accounts) -------------------------------------
{setup}

  -- The migration, exactly as in the file -----------------------------------
{migration_body(migration)}

  -- Checks ------------------------------------------------------------------
{checks}
{FOOTER}"""


CHECK = """  v_r := v_r || pg_temp.line(v_ok, {label});
  v_fails := v_fails + (not coalesce(v_ok, false))::int;"""


def check(label_sql: str) -> str:
    return CHECK.format(label=label_sql)


# 027 -------------------------------------------------------------------------

S027_DECLARE = """  v_cb uuid;
  v_other uuid;
  v_ok_user uuid;
  v_pending uuid;
  v_no_tool uuid;
  v_before bigint;
  v_table text;
  v_total bigint;
  v_a bigint;
  v_b bigint;
  v_c bigint;
  v_msg text;"""

S027_SETUP = """  insert into public.groups (name, slug)
    values ('Dry run CB ' || v_tag, 'dry-run-cb-' || v_tag) returning id into v_cb;
  insert into public.groups (name, slug)
    values ('Dry run other ' || v_tag, 'dry-run-other-' || v_tag) returning id into v_other;
  insert into public.group_tools (group_id, tool_id)
    values (v_cb, 'course-builder'), (v_other, 'mbz-explorer');

  v_ok_user := pg_temp.dry_user('dry-run-ok-' || v_tag || '@example.test');
  v_pending := pg_temp.dry_user('dry-run-pending-' || v_tag || '@example.test');
  v_no_tool := pg_temp.dry_user('dry-run-notool-' || v_tag || '@example.test');

  insert into public.profiles (id, display_name, status) values
    (v_ok_user, 'dry-run-ok', 'approved'),
    (v_pending, 'dry-run-pending', 'pending'),
    (v_no_tool, 'dry-run-notool', 'approved')
  on conflict (id) do update set status = excluded.status;

  insert into public.group_members (group_id, user_id) values
    (v_cb, v_ok_user), (v_cb, v_pending), (v_other, v_no_tool);

  -- One private template each for the approved and the pending user.
  insert into public.user_templates (owner_id, name, items) values
    (v_ok_user, 'dry run ' || v_tag, '[{"dry": true}]'::jsonb),
    (v_pending, 'dry run ' || v_tag, '[{"dry": true}]'::jsonb);

  v_before := pg_temp.count_as(v_pending, 'public.courses');
  v_r := v_r || E'\\nINFO  Before the change, a pending user could see '
    || v_before || ' of ' || (select count(*) from public.courses) || ' courses.';"""

S027_CHECKS = """  foreach v_table in array array[
    'public.courses', 'public.sections', 'public.pages', 'public.components',
    'public.component_comments', 'public.page_comments',
    'public.course_mbz_sources', 'public.course_mbz_bindings',
    'public.page_status', 'public.section_status', 'public.component_status',
    'storage.objects where bucket_id = ''course-mbz'''
  ] loop
    execute 'select count(*) from ' || v_table into v_total;
    v_a := pg_temp.count_as(v_ok_user, v_table);
    v_b := pg_temp.count_as(v_pending, v_table);
    v_c := pg_temp.count_as(v_no_tool, v_table);
    v_ok := v_a = v_total and v_b = 0 and v_c = 0;
""" + check(
    """format('%s: approved Course Builder user sees %s of %s; pending user %s; user without the tool %s',
      v_table, v_a, v_total, v_b, v_c)"""
) + """
  end loop;

  v_a := pg_temp.count_as(v_ok_user, 'public.user_templates');
  v_b := pg_temp.count_as(v_pending, 'public.user_templates');
  v_ok := v_a = 1 and v_b = 0;
""" + check(
    """format('user_templates: approved user sees only their own (%s, expected 1); pending user %s (expected 0)', v_a, v_b)"""
) + """

  v_msg := pg_temp.try_as(v_ok_user,
    'insert into public.user_templates (name, items) values (''dry run 2'', ''[1]''::jsonb)');
  v_ok := v_msg = 'ok';
""" + check("""'Approved Course Builder user can still save a template: ' || v_msg""") + """

  v_msg := pg_temp.try_as(v_pending,
    'insert into public.user_templates (name, items) values (''dry run 3'', ''[1]''::jsonb)');
  v_ok := v_msg <> 'ok';
""" + check("""'Pending user cannot save a template: ' || v_msg""") + """

  select count(*) = 9 into v_ok from pg_policies
  where policyname in ('course_builder_users_all', 'course_mbz_course_builder_users_all');
""" + check("""'All 9 new rules exist (8 tables + the course-mbz files)'""") + """

  select count(*) = 0 into v_ok from pg_policies
  where policyname in ('authenticated_all', 'anon_authenticated_all',
    'course_mbz_authenticated_all', 'course_mbz_anon_authenticated_all')
    and tablename in ('courses', 'sections', 'pages', 'components',
      'component_comments', 'page_comments', 'course_mbz_sources',
      'course_mbz_bindings', 'objects');
""" + check("""'No old open-to-everyone rules are left on these tables'""")


# 028 -------------------------------------------------------------------------

S028_DECLARE = """  v_team uuid;
  v_admin uuid;
  v_u uuid;
  v_status text;
  v_group uuid;
  v_name text;"""

S028_SETUP = """  insert into public.groups (name, slug)
    values ('Dry run team ' || v_tag, 'dry-run-team-' || v_tag) returning id into v_team;
  select id into v_admin from public.groups
    where slug in ('admin-all-tools', 'Admin (all tools)') limit 1;

  -- How the CURRENT trigger treats a sign-up that asks to be approved.
  v_u := pg_temp.dry_user('dry-run-before-' || v_tag || '@example.test',
    '{}'::jsonb, '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_r := v_r || E'\\nINFO  Before the change, a sign-up asking to be approved got status: '
    || coalesce(v_status, '(no profile)');"""

S028_CHECKS = """  v_u := pg_temp.dry_user('dry-run-a-' || v_tag || '@example.test',
    '{}'::jsonb, '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_ok := v_status = 'pending';
""" + check("""'A sign-up asking to be approved (user metadata) starts pending: ' || coalesce(v_status, '(no profile)')""") + """

  v_u := pg_temp.dry_user('dry-run-b-' || v_tag || '@example.test',
    '{"status": "approved"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  v_ok := v_status = 'approved';
""" + check("""'An account the server approves (app metadata) starts approved: ' || coalesce(v_status, '(no profile)')""") + """

  v_u := pg_temp.dry_user('dry-run-c-' || v_tag || '@example.test');
  select status, display_name into v_status, v_name from public.profiles where id = v_u;
  v_ok := v_status = 'pending' and v_name = 'dry-run-c-' || v_tag;
""" + check("""format('A plain new account starts pending (%s), display name is the username (%s)', v_status, v_name)""") + """

  v_u := pg_temp.dry_user('dry-run-d-' || v_tag || '@example.test',
    jsonb_build_object('status', 'pending', 'requested_group_id', v_team));
  select requested_group_id into v_group from public.profiles where id = v_u;
  v_ok := v_group = v_team;
""" + check("""'Registration keeps the requested team (server-set)'""") + """

  v_u := pg_temp.dry_user('dry-run-e-' || v_tag || '@example.test',
    '{}'::jsonb, jsonb_build_object('requested_group_id', v_team));
  select requested_group_id into v_group from public.profiles where id = v_u;
  v_ok := v_group is null;
""" + check("""'A team requested through user metadata is ignored'""") + """

  if v_admin is not null then
    v_u := pg_temp.dry_user('dry-run-f-' || v_tag || '@example.test',
      jsonb_build_object('status', 'pending', 'requested_group_id', v_admin));
    select requested_group_id into v_group from public.profiles where id = v_u;
    v_ok := v_group is null;
""" + check("""'Requesting the Admin team is ignored'""").replace("\n", "\n  ") + """
  end if;

  v_ok := not has_function_privilege('anon', 'public.handle_new_user()', 'execute')
    and not has_function_privilege('authenticated', 'public.handle_new_user()', 'execute');
""" + check("""'Signed-out and signed-in users cannot call the new-account function directly'""")


# 029 -------------------------------------------------------------------------

S029_DECLARE = """  v_team uuid;
  v_wl text;
  v_wl2 text;
  v_u uuid;
  v_status text;
  v_pw timestamptz;
  v_claimed uuid;
  v_msg text;
  v_res jsonb;"""

S029_SETUP = """  insert into public.groups (name, slug)
    values ('Dry run team ' || v_tag, 'dry-run-team-' || v_tag) returning id into v_team;
  v_wl := 'dry-run-wl-' || v_tag || '@mail.tau.ac.il';
  v_wl2 := 'dry-run-wl2-' || v_tag || '@mail.tau.ac.il';"""

S029_CHECKS = """  insert into public.allowed_emails (email) values (v_wl), (v_wl2);
  insert into public.allowed_email_groups (email, group_id) values (v_wl, v_team), (v_wl2, v_team);

  -- Whitelisted person, first university login.
  v_u := pg_temp.dry_user(v_wl, '{"provider": "google", "providers": ["google"]}'::jsonb);
  select status, password_set_at into v_status, v_pw from public.profiles where id = v_u;
  select claimed_by into v_claimed from public.allowed_emails where email = v_wl;
  v_ok := v_status = 'approved'
    and exists (select 1 from public.group_members where user_id = v_u and group_id = v_team)
    and v_claimed = v_u and v_pw is not null;
""" + check("""format('Whitelisted university login: approved (%s), in the team, entry marked used, no password step', v_status)""") + """

  -- Not whitelisted, first university login.
  v_u := pg_temp.dry_user('dry-run-new-' || v_tag || '@mail.tau.ac.il',
    '{"provider": "google", "providers": ["google"]}'::jsonb);
  select status, password_set_at into v_status, v_pw from public.profiles where id = v_u;
  v_ok := v_status = 'pending' and v_pw is not null
    and not exists (select 1 from public.group_members where user_id = v_u);
""" + check("""format('Not whitelisted university login: pending (%s), no teams, no password step', v_status)""") + """

  -- Whitelisted address, but the server already set a status: server wins.
  v_u := pg_temp.dry_user(v_wl2, '{"provider": "email", "status": "pending"}'::jsonb);
  select status into v_status from public.profiles where id = v_u;
  select claimed_by into v_claimed from public.allowed_emails where email = v_wl2;
  v_ok := v_status = 'pending' and v_claimed is null;
""" + check("""format('A server-set status wins over the whitelist (%s)', v_status)""") + """

  -- Password registration, later adds university login (linked account).
  v_u := pg_temp.dry_user('dry-run-pw-' || v_tag || '@mail.tau.ac.il',
    '{"provider": "email", "status": "pending"}'::jsonb);
  select password_set_at into v_pw from public.profiles where id = v_u;
  v_ok := v_pw is null;
""" + check("""'Password registration still has no password date until the server sets it'""") + """
  update public.profiles set invite_token = 'dry-run-' || v_tag where id = v_u;
  insert into auth.identities (provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid()::text, v_u,
    jsonb_build_object('sub', v_u::text, 'email', 'dry-run-pw-' || v_tag || '@mail.tau.ac.il'),
    'google', now(), now(), now());
  select password_set_at into v_pw from public.profiles where id = v_u;
  v_ok := v_pw is not null
    and (select invite_token from public.profiles where id = v_u) is null;
""" + check("""'Adding a university login to an existing account skips the password step and clears its invite link'""") + """

  -- The whitelist only takes clean mail.tau.ac.il addresses.
  foreach v_msg in array array['dry-run@tauex.tau.ac.il', 'dry-run@gmail.com', 'Dry-Run@mail.tau.ac.il'] loop
    begin
      insert into public.allowed_emails (email) values (v_msg);
      v_ok := false;
    exception when check_violation then
      v_ok := true;
    end;
""" + check("""'The whitelist refuses the stored address ' || v_msg""").replace("\n", "\n  ") + """
  end loop;

  -- Signed-in users cannot read the whitelist.
  v_ok := pg_temp.count_as(v_u, 'public.allowed_emails') = 0
    and pg_temp.count_as(v_u, 'public.allowed_email_groups') = 0;
""" + check("""'Signed-in users see nothing in the whitelist tables'""") + """

  -- TAU-only rule (the hook; it only runs once switched on in the dashboard).
  foreach v_msg in array array['someone@mail.tau.ac.il', 'Someone@MAIL.tau.ac.il'] loop
    v_res := public.hook_restrict_signup_domain(
      jsonb_build_object('user', jsonb_build_object('email', v_msg)));
    v_ok := v_res = '{}'::jsonb;
""" + check("""'TAU-only rule lets in ' || v_msg""").replace("\n", "\n  ") + """
  end loop;
  foreach v_msg in array array['someone@gmail.com', 'someone@tauex.tau.ac.il',
    'someone@mail.tau.ac.il.evil.com', 'someone@tau.ac.il'] loop
    v_res := public.hook_restrict_signup_domain(
      jsonb_build_object('user', jsonb_build_object('email', v_msg)));
    v_ok := v_res ? 'error';
""" + check("""'TAU-only rule refuses ' || v_msg""").replace("\n", "\n  ") + """
  end loop;

  v_ok := has_function_privilege('supabase_auth_admin', 'public.hook_restrict_signup_domain(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.hook_restrict_signup_domain(jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.hook_restrict_signup_domain(jsonb)', 'execute');
""" + check("""'Only Supabase Auth can run the TAU-only rule'""")


SCRIPTS = {
    "dry_run_027_course_builder_tool_access.sql": (
        "027 Course Builder data rules", "027_course_builder_tool_access.sql",
        S027_DECLARE, S027_SETUP, S027_CHECKS),
    "dry_run_028_new_users_pending_by_default.sql": (
        "028 new accounts start pending", "028_new_users_pending_by_default.sql",
        S028_DECLARE, S028_SETUP, S028_CHECKS),
    "dry_run_029_university_login_whitelist.sql": (
        "029 university login whitelist", "029_university_login_whitelist.sql",
        S029_DECLARE, S029_SETUP, S029_CHECKS),
}


def main() -> None:
    for filename, parts in SCRIPTS.items():
        (HERE / filename).write_text(script(*parts), encoding="utf-8", newline="\n")
        print("wrote", filename)


if __name__ == "__main__":
    main()
