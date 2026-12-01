-- supabase/002_display_names.sql
-- Keeps the artist name in sync between the shop (profiles) and the Supabase Users list.
-- Run once: SQL Editor → New query → paste everything → Run

-- When a profile's name changes, copy it to the account's "Display name"
create or replace function public.sync_display_name()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb)
                           || jsonb_build_object('display_name', new.display_name)
  where id = new.id;
  return new;
end;
$$;

create trigger sync_display_name
  after update of display_name on public.profiles
  for each row
  when (old.display_name is distinct from new.display_name)
  execute function public.sync_display_name();

-- Copy the names that already exist into the Users list
update auth.users u
set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
                         || jsonb_build_object('display_name', p.display_name)
from public.profiles p
where p.id = u.id
  and p.display_name <> '';
