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

begin;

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
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

commit;
