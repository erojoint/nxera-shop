-- supabase/004_review_notes.sql
-- Lets the gallery send an artwork back to the artist with a note.
-- Run once: SQL Editor → New query → paste everything → Run

alter table public.artworks add column if not exists review_note text;

-- Same gallery rules as before, plus: only the gallery can write review notes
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
    new.review_note  := old.review_note;
  else
    new.artist_id    := auth.uid();
    new.sale_mode    := 'inquiry';
    new.payment_link := null;
    new.review_note  := null;
  end if;

  if new.status in ('published','sold') then
    new.status := 'pending';
  end if;

  return new;
end;
$$;
