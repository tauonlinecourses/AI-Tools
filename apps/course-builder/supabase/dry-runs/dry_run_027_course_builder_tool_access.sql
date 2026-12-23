-- DRY RUN: 027 Course Builder data rules
-- Paste into Supabase -> SQL Editor -> Run. It ends with a red error ON PURPOSE:
-- that error undoes everything, so nothing in the database changes. The
-- results (PASS/FAIL lines) are in the error message.
-- Built from migrations/027_course_builder_tool_access.sql by dry-runs/build.py; do not edit by hand.

do $dryrun$
declare
  v_r text := '';
  v_fails int := 0;
  v_ok boolean;
  v_tag text := substr(md5(random()::text), 1, 8);
  v_cb uuid;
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
  v_msg text;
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
  v_r := v_r || E'\nINFO  Before the change, a pending user could see '
    || v_before || ' of ' || (select count(*) from public.courses) || ' courses.';

  -- The migration, exactly as in the file -----------------------------------
  -- Course Builder data: approved users with Course Builder access only.
  --
  -- Before: every logged-in account could read and write all course data,
  -- including pending or rejected users and users without the course-builder tool.
  -- After: the same tables need public.user_has_tool_access('course-builder'),
  -- which already requires profiles.status = 'approved' (migration 011).
  --
  -- Wrapping the check in (select ...) lets Postgres run it once per query
  -- instead of once per row. The service role still bypasses these rules.
  -- No rows or files change.


  -- Core course tables -------------------------------------------------------

  drop policy if exists "anon_authenticated_all" on public.courses;
  drop policy if exists "authenticated_all" on public.courses;
  drop policy if exists "course_builder_users_all" on public.courses;
  create policy "course_builder_users_all" on public.courses
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "anon_authenticated_all" on public.sections;
  drop policy if exists "authenticated_all" on public.sections;
  drop policy if exists "course_builder_users_all" on public.sections;
  create policy "course_builder_users_all" on public.sections
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "anon_authenticated_all" on public.pages;
  drop policy if exists "authenticated_all" on public.pages;
  drop policy if exists "course_builder_users_all" on public.pages;
  create policy "course_builder_users_all" on public.pages
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "anon_authenticated_all" on public.components;
  drop policy if exists "authenticated_all" on public.components;
  drop policy if exists "course_builder_users_all" on public.components;
  create policy "course_builder_users_all" on public.components
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "anon_authenticated_all" on public.component_comments;
  drop policy if exists "authenticated_all" on public.component_comments;
  drop policy if exists "course_builder_users_all" on public.component_comments;
  create policy "course_builder_users_all" on public.component_comments
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "authenticated_all" on public.page_comments;
  drop policy if exists "course_builder_users_all" on public.page_comments;
  create policy "course_builder_users_all" on public.page_comments
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  -- MBZ roundtrip tables and archive bucket ----------------------------------

  drop policy if exists "anon_authenticated_all" on public.course_mbz_sources;
  drop policy if exists "authenticated_all" on public.course_mbz_sources;
  drop policy if exists "course_builder_users_all" on public.course_mbz_sources;
  create policy "course_builder_users_all" on public.course_mbz_sources
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "anon_authenticated_all" on public.course_mbz_bindings;
  drop policy if exists "authenticated_all" on public.course_mbz_bindings;
  drop policy if exists "course_builder_users_all" on public.course_mbz_bindings;
  create policy "course_builder_users_all" on public.course_mbz_bindings
    for all to authenticated
    using ((select public.user_has_tool_access('course-builder')))
    with check ((select public.user_has_tool_access('course-builder')));

  drop policy if exists "course_mbz_anon_authenticated_all" on storage.objects;
  drop policy if exists "course_mbz_authenticated_all" on storage.objects;
  drop policy if exists "course_mbz_course_builder_users_all" on storage.objects;
  create policy "course_mbz_course_builder_users_all" on storage.objects
    for all to authenticated
    using (
      bucket_id = 'course-mbz'
      and (select public.user_has_tool_access('course-builder'))
    )
    with check (
      bucket_id = 'course-mbz'
      and (select public.user_has_tool_access('course-builder'))
    );

  -- Private templates: still owner-only, now also Course Builder users only ---

  drop policy if exists "user_templates_own" on public.user_templates;
  create policy "user_templates_own" on public.user_templates
    for all to authenticated
    using (
      owner_id = auth.uid()
      and (select public.user_has_tool_access('course-builder'))
    )
    with check (
      owner_id = auth.uid()
      and (select public.user_has_tool_access('course-builder'))
    );

  -- Status views must apply the caller's rules (set in 006; restated here
  -- because 002 recreated two of them with create or replace).

  alter view public.component_status set (security_invoker = true);
  alter view public.page_status set (security_invoker = true);
  alter view public.section_status set (security_invoker = true);

  -- Checks ------------------------------------------------------------------
  foreach v_table in array array[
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
  v_r := v_r || pg_temp.line(v_ok, format('%s: approved Course Builder user sees %s of %s; pending user %s; user without the tool %s',
      v_table, v_a, v_total, v_b, v_c));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;
  end loop;

  v_a := pg_temp.count_as(v_ok_user, 'public.user_templates');
  v_b := pg_temp.count_as(v_pending, 'public.user_templates');
  v_ok := v_a = 1 and v_b = 0;
  v_r := v_r || pg_temp.line(v_ok, format('user_templates: approved user sees only their own (%s, expected 1); pending user %s (expected 0)', v_a, v_b));
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_msg := pg_temp.try_as(v_ok_user,
    'insert into public.user_templates (name, items) values (''dry run 2'', ''[1]''::jsonb)');
  v_ok := v_msg = 'ok';
  v_r := v_r || pg_temp.line(v_ok, 'Approved Course Builder user can still save a template: ' || v_msg);
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  v_msg := pg_temp.try_as(v_pending,
    'insert into public.user_templates (name, items) values (''dry run 3'', ''[1]''::jsonb)');
  v_ok := v_msg <> 'ok';
  v_r := v_r || pg_temp.line(v_ok, 'Pending user cannot save a template: ' || v_msg);
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  select count(*) = 9 into v_ok from pg_policies
  where policyname in ('course_builder_users_all', 'course_mbz_course_builder_users_all');
  v_r := v_r || pg_temp.line(v_ok, 'All 9 new rules exist (8 tables + the course-mbz files)');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  select count(*) = 0 into v_ok from pg_policies
  where policyname in ('authenticated_all', 'anon_authenticated_all',
    'course_mbz_authenticated_all', 'course_mbz_anon_authenticated_all')
    and tablename in ('courses', 'sections', 'pages', 'components',
      'component_comments', 'page_comments', 'course_mbz_sources',
      'course_mbz_bindings', 'objects');
  v_r := v_r || pg_temp.line(v_ok, 'No old open-to-everyone rules are left on these tables');
  v_fails := v_fails + (not coalesce(v_ok, false))::int;

  -- Report, then undo everything -------------------------------------------
  raise exception using message =
    'DRY RUN FINISHED: ' || v_fails || ' check(s) failed. NOTHING WAS SAVED '
    || '(this error is on purpose; it undoes the whole script).' || E'\n' || v_r;
end
$dryrun$;
