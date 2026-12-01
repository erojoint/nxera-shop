// supabase/functions/notify-submission/index.ts
// Emails the gallery when an artist submits an artwork for review.
// Called by a Database Webhook on the artworks table (insert + update).
// Needs secrets: GMAIL_USER, GMAIL_APP_PASSWORD, WEBHOOK_SECRET

import nodemailer from 'npm:nodemailer@6';
import { createClient } from 'npm:@supabase/supabase-js@2';

const GALLERY_EMAIL = 'info@nxeraartgallery.com';
const REVIEW_URL = 'https://shop.nxeraartgallery.com/artist/';

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

Deno.serve(async req => {
  // Only our own webhook may call this
  const secret = Deno.env.get('WEBHOOK_SECRET');
  if (!secret || req.headers.get('x-webhook-secret') !== secret) {
    return new Response('Unauthorized', { status: 401 });
  }

  const { type, record, old_record } = await req.json();

  // Only when an artwork has just moved into "awaiting review"
  const justSubmitted = record?.status === 'pending' && (type === 'INSERT' || old_record?.status !== 'pending');
  if (!justSubmitted) return new Response('skipped');

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    });
    const { data: artist } = await admin.from('profiles').select('display_name').eq('id', record.artist_id).single();
    const artistName = artist?.display_name || 'An artist';

    const wasLive = old_record?.status === 'published';
    const subject = wasLive
      ? `Changes to a live artwork: ${record.title} by ${artistName}`
      : `New artwork to review: ${record.title} by ${artistName}`;

    const price =
      record.price == null
        ? 'Price on request'
        : new Intl.NumberFormat('en-US', { style: 'currency', currency: record.currency || 'USD' }).format(record.price);
    const details = [record.year, record.medium].filter(Boolean).join(' · ');

    const cover = record.images?.[0];
    const thumb = cover
      ? `${supabaseUrl}/storage/v1/object/public/artworks/${cover.replace(/\.jpg$/, '_thumb.jpg')}`
      : null;

    const html = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf9f7;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e4e1dc;">
      <tr><td style="padding:28px 32px 0;font-family:Arial,Helvetica,sans-serif;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#6b6b6b;">
        ${wasLive ? 'A live artwork was edited' : 'New submission'}
      </td></tr>
      ${thumb ? `<tr><td style="padding:16px 32px 0;"><img src="${esc(thumb)}" width="220" alt="" style="display:block;width:220px;max-width:100%;height:auto;border:0;"></td></tr>` : ''}
      <tr><td style="padding:18px 32px 0;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-style:italic;color:#141414;">${esc(record.title)}</td></tr>
      <tr><td style="padding:6px 32px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#141414;">
        by ${esc(artistName)}<br>
        <span style="color:#6b6b6b;">${esc(details)}</span><br>
        <strong>${esc(price)}</strong>
      </td></tr>
      ${wasLive ? `<tr><td style="padding:12px 32px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:#6b6b6b;">It is out of the shop until you approve it again.</td></tr>` : ''}
      <tr><td style="padding:24px 32px 32px;">
        <a href="${REVIEW_URL}" style="display:inline-block;background:#141414;color:#ffffff;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:13px 24px;">Review now</a>
      </td></tr>
    </table>
  </td></tr>
</table>`;

    const text = `${subject}\n\n${details}\n${price}\n\nReview it here: ${REVIEW_URL}`;

    const user = Deno.env.get('GMAIL_USER')!;
    const mailer = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465, // Supabase allows 465 (not 25 or 587)
      secure: true,
      auth: { user, pass: Deno.env.get('GMAIL_APP_PASSWORD') },
    });
    await mailer.sendMail({ from: `"NXERA Artist Portal" <${user}>`, to: GALLERY_EMAIL, subject, html, text });

    return new Response('sent');
  } catch (err) {
    console.error('notify-submission failed:', err);
    return new Response('error', { status: 500 });
  }
});
