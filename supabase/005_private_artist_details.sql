-- supabase/005_private_artist_details.sql
-- Keeps artists' website, Instagram and account details private.
-- The public shop can only read each artist's name and bio, through artist_directory.
-- Run once: SQL Editor → New query → paste everything → Run

-- Public list of artists: name and bio only
create or replace view public.artist_directory as
  select id, display_name, bio
  from public.profiles
  where role = 'artist';

grant select on public.artist_directory to anon, authenticated;

-- Full profiles: only the artist themself, or the gallery admin
drop policy if exists "Profiles are public" on public.profiles;

create policy "Read own profile or admin"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
