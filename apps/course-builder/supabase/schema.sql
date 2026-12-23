-- Course Builder MVP schema
-- NOTE: This script has ALREADY BEEN APPLIED to the live Supabase project.
-- It is committed here as the source of truth for future environments.
-- Do not re-run against the existing database.

-- Extension needed for gen_random_uuid()
create extension if not exists pgcrypto;

-- ============================================================
-- TABLES
-- ============================================================

create table courses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table sections (
  id uuid primary key default gen_random_uuid(),
  course_id uuid references courses(id) on delete cascade,
  title text not null,
  position int not null,
  -- Lesson overview fields (nullable until set in edit mode)
  opens_at date,                    -- תאריך פתיחה
  assignments_due_at date,          -- תאריך אחרון להגשת מטלות/תרגילים
  files_folder_url text,            -- לינק לתיקיית קבצים של השיעור
  videos_folder_url text,           -- לינק לתיקיית סרטונים של השיעור
  banner_image_url text,            -- באנר משותף לכל עמודי השיעור
  created_at timestamptz default now()
);

create table pages (
  id uuid primary key default gen_random_uuid(),
  -- Lesson page: section_id set, course_id null.
  -- Course home page ("עמוד ראשי"): course_id set, section_id null.
  section_id uuid references sections(id) on delete cascade,
  course_id uuid references courses(id) on delete cascade,
  title text not null,
  position int not null,
  notes text,
  workflow_status text not null default 'in_progress'
    check (workflow_status in ('in_progress', 'ready_for_implementation')),
  created_at timestamptz default now(),
  constraint pages_section_or_course check (
    (section_id is not null and course_id is null)
    or (section_id is null and course_id is not null)
  )
);

create table components (
  id uuid primary key default gen_random_uuid(),
  page_id uuid references pages(id) on delete cascade,
  type text not null,                    -- 'banner' | 'video' | 'text' | 'question' | 'image' | 'text_unit' | 'interactive_unit' | 'button' | …
  position int not null,
  props jsonb not null default '{}',
  implemented_at timestamptz,             -- null until implementer marks it done
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Per-block Word-style comments (one chronological thread per component).
-- author_role mirrors CourseViewMode. Does not bump components.updated_at.
create table component_comments (
  id uuid primary key default gen_random_uuid(),
  component_id uuid not null references components(id) on delete cascade,
  author_role text not null check (author_role in ('edit', 'implement', 'review')),
  author_user_id uuid references profiles(id) on delete set null,
  author_display_name text,               -- snapshot at post time
  body text not null,
  mentions jsonb not null default '[]'::jsonb, -- [{ user_id, display_name }]
  resolved_at timestamptz,                -- null = open
  created_at timestamptz default now()
);

-- Per-page Word-style comments (header thread). Same roles/resolve as blocks.
create table page_comments (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references pages(id) on delete cascade,
  author_role text not null check (author_role in ('edit', 'implement', 'review')),
  author_user_id uuid references profiles(id) on delete set null,
  author_display_name text,               -- snapshot at post time
  body text not null,
  mentions jsonb not null default '[]'::jsonb, -- [{ user_id, display_name }]
  resolved_at timestamptz,                -- null = open
  created_at timestamptz default now()
);

-- ============================================================
-- INDEXES (foreign keys aren't auto-indexed in Postgres)
-- ============================================================

create index idx_sections_course_id on sections(course_id);
create index idx_pages_section_id on pages(section_id);
create index idx_pages_course_id on pages(course_id);
create unique index pages_one_home_per_course on pages(course_id) where section_id is null;
create index idx_components_page_id on components(page_id);
create index idx_component_comments_component_id on component_comments(component_id);
create index idx_page_comments_page_id on page_comments(page_id);

-- ============================================================
-- AUTO-UPDATE updated_at
-- ============================================================

create or replace function set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql
set search_path = public;

create trigger courses_updated_at
before update on courses
for each row execute function set_updated_at();

create trigger components_updated_at
before update on components
for each row execute function set_updated_at();

-- Mark implemented using DB now() so it matches the updated_at trigger
-- (client ISO timestamps can lag and land as needs_update).
create or replace function mark_component_implemented(component_id uuid)
returns components
language plpgsql
set search_path = public
as $$
declare
  row components;
begin
  update components
  set implemented_at = now()
  where id = component_id
  returning * into row;
  if row.id is null then
    raise exception 'component not found: %', component_id;
  end if;
  return row;
end;
$$;

-- ============================================================
-- IMPLEMENTATION STATUS VIEWS
-- ============================================================

create view component_status
with (security_invoker = true) as
select
  id,
  page_id,
  case
    when implemented_at is null then 'not_implemented'
    when implemented_at < updated_at then 'needs_update'
    else 'implemented'
  end as status
from components;

create view page_status
with (security_invoker = true) as
select
  p.id as page_id,
  count(*) filter (where cs.status = 'implemented') as implemented_count,
  count(*) filter (where cs.status = 'needs_update') as needs_update_count,
  count(*) filter (where cs.status = 'not_implemented') as not_implemented_count,
  count(cs.id) as total_count
from pages p
left join component_status cs on cs.page_id = p.id
group by p.id;

create view section_status
with (security_invoker = true) as
select
  s.id as section_id,
  coalesce(sum(ps.implemented_count), 0) as implemented_count,
  coalesce(sum(ps.needs_update_count), 0) as needs_update_count,
  coalesce(sum(ps.not_implemented_count), 0) as not_implemented_count,
  coalesce(sum(ps.total_count), 0) as total_count
from sections s
left join pages p on p.section_id = s.id
left join page_status ps on ps.page_id = p.id
group by s.id;

-- ============================================================
-- PLATFORM IDENTITY (hub Auth + group tool permissions)
-- Full DDL: migrations/007_platform_auth_groups.sql
-- New-account trigger (handle_new_user): 028 (pending by default) and 029
-- (university login whitelist: allowed_emails / allowed_email_groups,
-- service role only; signup domain hook hook_restrict_signup_domain).
-- ============================================================

create table if not exists profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists group_members (
  group_id uuid not null references groups (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists group_tools (
  group_id uuid not null references groups (id) on delete cascade,
  tool_id text not null,
  created_at timestamptz not null default now(),
  primary key (group_id, tool_id)
);

create table if not exists auth_handoff_codes (
  code text primary key,
  user_id uuid not null references profiles (id) on delete cascade,
  tool_id text not null,
  redirect_url text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ============================================================
-- RLS — course data: approved users with the course-builder tool only
-- (migrations/027_course_builder_tool_access.sql; user_has_tool_access is
-- defined in 007/011 and already requires profiles.status = 'approved')
-- ============================================================

alter table courses enable row level security;
alter table sections enable row level security;
alter table pages enable row level security;
alter table components enable row level security;
alter table component_comments enable row level security;
alter table page_comments enable row level security;

create policy "course_builder_users_all" on courses
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on sections
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on pages
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on components
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on component_comments
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on page_comments
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

-- ============================================================
-- MBZ roundtrip (see migrations/016_course_mbz_roundtrip.sql)
-- ============================================================

create table course_mbz_sources (
  course_id uuid primary key references courses(id) on delete cascade,
  storage_path text not null,
  source_filename text not null,
  source_sha1 text not null,
  archive_kind text not null check (archive_kind in ('tgz', 'zip', 'tar')),
  moodle_version text,
  imported_at timestamptz not null default now(),
  storage_backend text not null default 'reupload'
    check (storage_backend in ('supabase', 'idb', 'reupload'))
);

create table course_mbz_bindings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references courses(id) on delete cascade,
  entity_kind text not null check (entity_kind in ('section', 'activity')),
  cb_id uuid not null,
  moodle_id text not null,
  modtype text,
  activity_dir text,
  payload_field text,
  editable boolean not null default false,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table course_mbz_sources enable row level security;
alter table course_mbz_bindings enable row level security;

create policy "course_builder_users_all" on course_mbz_sources
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

create policy "course_builder_users_all" on course_mbz_bindings
  for all to authenticated
  using ((select public.user_has_tool_access('course-builder')))
  with check ((select public.user_has_tool_access('course-builder')));

-- Storage bucket course-mbz: policy "course_mbz_course_builder_users_all" on
-- storage.objects (bucket_id = 'course-mbz' + the same tool check); see 027.

-- ============================================================
-- User templates (see migrations/022_user_templates.sql)
-- Private per-user "save page as template"; layout only for now.
-- ============================================================

create table user_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, name)
);

create trigger user_templates_updated_at
before update on user_templates
for each row execute function set_updated_at();

alter table user_templates enable row level security;

create policy "user_templates_own" on user_templates
  for all to authenticated
  using (
    owner_id = auth.uid()
    and (select public.user_has_tool_access('course-builder'))
  )
  with check (
    owner_id = auth.uid()
    and (select public.user_has_tool_access('course-builder'))
  );
