// supabase/functions/invite-artist/index.ts
// Lets the gallery admin invite an artist with name (+ optional phone) from the Artist Portal.
// Deploy: Supabase → Edge Functions → Deploy a new function → Via Editor → name "invite-artist" → paste → Deploy

import { createClient } from 'npm:@supabase/supabase-js@2';

const PORTAL_URL = 'https://shop.nxeraartgallery.com/artist/';
const ALLOWED_ORIGINS = ['https://shop.nxeraartgallery.com', 'https://erojoint.github.io'];

Deno.serve(async req => {
  const origin = req.headers.get('origin') ?? '';
  const cors = {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Only the signed-in gallery admin may invite
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user: caller } } = await admin.auth.getUser(token);
    if (!caller) return json({ error: 'Your session expired. Please sign in again.' }, 401);

    const { data: me } = await admin.from('profiles').select('role').eq('id', caller.id).single();
    if (me?.role !== 'admin') return json({ error: 'Only the gallery can invite artists.' }, 403);

    // 2. Check the form values
    const { name, email, phone } = await req.json();
    const displayName = String(name ?? '').trim();
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!displayName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return json({ error: 'Please enter the artist’s name and a valid email.' }, 400);
    }

    let cleanPhone = String(phone ?? '').replace(/[^\d+]/g, '');
    if (cleanPhone) {
      if (!cleanPhone.startsWith('+')) cleanPhone = (cleanPhone.length === 10 ? '+1' : '+') + cleanPhone; // 10 digits = US
      if (!/^\+\d{8,15}$/.test(cleanPhone)) {
        return json({ error: 'Please enter the phone with its country code, e.g. +1 212 555 0100.' }, 400);
      }
    }

    // 3. Send the invitation (the name becomes the Display name and the shop name)
    const { data, error } = await admin.auth.admin.inviteUserByEmail(cleanEmail, {
      data: { display_name: displayName },
      redirectTo: PORTAL_URL,
    });
    if (error) return json({ error: error.message }, 400);

    // 4. Save the phone on the account (private: visible to you in Supabase, never in the shop).
    //    Uses a database function on purpose: Supabase's user-update tool would also mark the
    //    email as confirmed, which cancels the invite link.
    if (cleanPhone) {
      const { error: phoneError } = await admin.rpc('admin_set_phone', {
        target_user: data.user.id,
        new_phone: cleanPhone.replace(/^\+/, ''),
      });
      if (phoneError) {
        return json({ ok: true, warning: `Invitation sent, but the phone could not be saved: ${phoneError.message}` });
      }
    }

    return json({ ok: true });
  } catch (err) {
    console.error(err);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
