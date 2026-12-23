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

begin;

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

commit;
