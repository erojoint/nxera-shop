-- supabase/006_notify_submission.sql
-- Emails the gallery when an artwork is submitted for review,
-- by calling the notify-submission Edge Function (same job as a Database Webhook).
--
-- BEFORE running this file, run ONE line on its own in the SQL Editor (don't save it in GitHub),
-- using the same text as the WEBHOOK_SECRET in Edge Functions → Secrets:
--   select vault.create_secret('PASTE-YOUR-WEBHOOK-SECRET-HERE', 'webhook_secret');
--
-- Then run everything below: SQL Editor → New query → paste → Run

create extension if not exists pg_net with schema extensions;

create or replace function public.notify_submission()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  secret text;
begin
  -- only when the artwork has just moved into "awaiting review"
  if tg_op = 'UPDATE' and old.status = 'pending' then
    return new;
  end if;

  select decrypted_secret into secret
  from vault.decrypted_secrets
  where name = 'webhook_secret';

  perform net.http_post(
    url     := 'https://axmvvwzzbgvgfcwzivaj.supabase.co/functions/v1/notify-submission',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret),
    body    := jsonb_build_object(
                 'type', tg_op,
                 'record', to_jsonb(new),
                 'old_record', case when tg_op = 'UPDATE' then to_jsonb(old) end
               ),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;

drop trigger if exists notify_submission on public.artworks;

create trigger notify_submission
  after insert or update on public.artworks
  for each row
  when (new.status = 'pending')
  execute function public.notify_submission();
