-- supabase/003_admin_set_phone.sql
-- Saves an artist's phone on their account without touching their invite link.
-- Only the invite-artist Edge Function (service role) can call it; the website cannot.
-- Run once: SQL Editor → New query → paste everything → Run

create or replace function public.admin_set_phone(target_user uuid, new_phone text)
returns void
language sql security definer set search_path = ''
as $$
  update auth.users
  set phone = new_phone,
      updated_at = now()
  where id = target_user;
$$;

revoke execute on function public.admin_set_phone(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_phone(uuid, text) to service_role;
