-- supabase/schema.sql
-- NXERA Artist Shop: database, security rules and image storage
-- Run once in Supabase: SQL Editor → New query → paste everything → Run

-------------------------------------------------------------------
-- 1. TABLES
-------------------------------------------------------------------

-- One row per person who can sign in (artists, plus you as admin)
create table public.profiles (
  id                   uuid primary key references auth.users(id) on delete cascade,
  display_name         text not null default '',
  slug                 text unique,                 -- e.g. 'jane-doe' for /shop?artist=jane-doe (set by admin)
  bio                  text,
  website              text,
  instagram            text,
  role                 text not null default 'artist' check (role in ('artist','admin')),
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now()
);

-- One row per artwork
create table public.artworks (
  id           uuid primary key default gen_random_uuid(),
  artist_id    uuid not null references public.profiles(id) on delete cascade,
  title        text not null,
  year         int check (year between 1800 and 2100),
  medium       text,
  width        numeric,
  height       numeric,
  depth        numeric,
  unit         text not null default 'in' check (unit in ('in','cm')),
  description  text,                                -- artist statement / description
  price        numeric(10,2) check (price >= 0),
  currency     text not null default 'USD',
  images       text[] not null default '{}',        -- storage paths, first one = cover image
  status       text not null default 'draft'
               check (status in ('draft','pending','published','sold','hidden')),
  sale_mode    text not null default 'inquiry' check (sale_mode in ('inquiry','checkout')),
  payment_link text,                                -- Stripe Payment Link, admin only
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index artworks_artist_idx on public.artworks(artist_id);
create index artworks_status_idx on public.artworks(status);

-------------------------------------------------------------------
-- 2. HELPERS AND TRIGGERS
-------------------------------------------------------------------

-- Is the signed-in user the gallery admin?
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  );
$$;

-- Create a profile automatically when you add a user in the dashboard
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1))
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Artists can't change their own role or slug
-- (auth.uid() is null when you run SQL from the dashboard, so you always can)
create or replace function public.protect_profile()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    new.role := old.role;
    new.slug := old.slug;
  end if;
  return new;
end;
$$;

create trigger protect_profile
  before update on public.profiles
  for each row execute function public.protect_profile();

-- Gallery rules for artworks:
--  * artists can never publish or mark sold themselves; it goes to 'pending' for your approval
--  * editing a live artwork sends it back to 'pending'
--  * sold artworks are locked for artists
--  * only admin sets sale_mode and payment_link
create or replace function public.guard_artwork()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();

  if auth.uid() is null or public.is_admin() then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status = 'sold' then
      raise exception 'Sold artworks can only be changed by the gallery.';
    end if;
    new.artist_id    := old.artist_id;
    new.sale_mode    := old.sale_mode;
    new.payment_link := old.payment_link;
  else
    new.artist_id    := auth.uid();
    new.sale_mode    := 'inquiry';
    new.payment_link := null;
  end if;

  if new.status in ('published','sold') then
    new.status := 'pending';
  end if;

  return new;
end;
$$;

create trigger guard_artwork
  before insert or update on public.artworks
  for each row execute function public.guard_artwork();

-------------------------------------------------------------------
-- 3. SECURITY RULES (row-level security)
-------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.artworks enable row level security;

-- Profiles
create policy "Profiles are public"
  on public.profiles for select
  using (true);

create policy "Artists update own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

-- Artworks
create policy "Public sees live artworks"
  on public.artworks for select
  using (status in ('published','sold'));

create policy "Artists see own artworks"
  on public.artworks for select to authenticated
  using (artist_id = auth.uid() or public.is_admin());

create policy "Artists add own artworks"
  on public.artworks for insert to authenticated
  with check (artist_id = auth.uid() or public.is_admin());

create policy "Artists edit own artworks"
  on public.artworks for update to authenticated
  using (artist_id = auth.uid() or public.is_admin())
  with check (artist_id = auth.uid() or public.is_admin());

create policy "Artists delete own unsold artworks"
  on public.artworks for delete to authenticated
  using ((artist_id = auth.uid() and status <> 'sold') or public.is_admin());

-------------------------------------------------------------------
-- 4. IMAGE STORAGE
-- Public bucket (anyone can view images); each artist can only
-- upload/change/delete inside their own folder: artworks/<their-id>/...
-------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('artworks', 'artworks', true, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "Artists list own images"
  on storage.objects for select to authenticated
  using (bucket_id = 'artworks'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

create policy "Artists upload to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'artworks'
              and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

create policy "Artists update own images"
  on storage.objects for update to authenticated
  using (bucket_id = 'artworks'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

create policy "Artists delete own images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'artworks'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
