<!-- README.md -->

# NXERA Shop

Invite-only online shop for artists exhibiting with **NXERA Art Gallery**.
Artists upload and price their works; the gallery reviews and approves them; visitors browse and buy through the gallery.

- **Shop:** https://shop.nxeraartgallery.com
- **Artist portal:** https://shop.nxeraartgallery.com/artist/
- **Hosting:** GitHub Pages (this repo) · **Database, sign-in, images, email functions:** Supabase (free tier)

## How it works

| Who | Does what |
|---|---|
| Gallery (info@) | Invites artists (Artists page), reviews submissions (Review page), marks works sold, sets inquiry or checkout per artwork |
| Artist | Activates account from the invite email, uploads artworks, saves drafts, submits for review, edits profile |
| Visitor | Browses the shop, filters by artist and price, inquires by email or buys with a Stripe link |

Artwork statuses: **Draft → Awaiting review → Live in shop → Sold** (or **Withdrawn**).
Artists can never publish on their own; editing a live work sends it back for review.

Privacy: the public can only see live/sold artworks and each artist's **name and bio**.
Artists' website, Instagram, email and phone are visible only to the artist and the gallery.

## Project files

```
index.html                  public shop
artist/index.html           artist portal (+ gallery admin pages)
js/config.js                Supabase URL and publishable key (safe to be public)
js/client.js                shared Supabase client and helpers
js/shop.js                  shop logic
js/artist.js                portal logic
css/style.css, css/shop.css styles
assets/nxera-logo.png       logo (site and emails)
squarespace-embed.html      code to embed the shop in a Squarespace page
supabase/                   database setup, email templates, edge functions
```

## Supabase setup (already done; for reference or a rebuild)

Run in the SQL Editor, in order:

1. `supabase/schema.sql`: tables, security rules, image storage
2. `supabase/002_display_names.sql`: artist name shows in the Users list
3. `supabase/003_admin_set_phone.sql`: save phone without cancelling invites
4. `supabase/004_review_notes.sql`: "send back to artist" notes
5. `supabase/005_private_artist_details.sql`: keep artist contact details private
6. `supabase/006_notify_submission.sql`: email info@ on each submission (first store the webhook secret in Vault, see the file's top comment)

Edge Functions (Verify JWT **off** for both; each checks access itself):

- `invite-artist`: invites an artist with name and optional phone (Artists page)
- `notify-submission`: emails info@ when a work is submitted for review
  - Secrets: `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `WEBHOOK_SECRET`
  - Called by the database trigger in `006_notify_submission.sql`, which sends header `x-webhook-secret` (read from Vault secret `webhook_secret`)

Authentication settings:

- Sign-ups **off** (invite only)
- Site URL and Redirect URL: `https://shop.nxeraartgallery.com/artist/`
- Custom SMTP: Gmail (`smtp.gmail.com`, port 465, info@ with an app password), sender name "NXERA Art Gallery"
- Email templates: `supabase/email-templates/invite.html`, `reset-password.html`
- Email OTP expiration: 86400 (24 hours)

## Everyday tasks

- **Add an artist:** portal → Artists → name, email, phone (optional) → Send invitation
- **Approve work:** portal → Review → Approve, or Send back to artist with a note
- **Sell by checkout:** create a Stripe Payment Link → Review → the artwork's Sale settings → Checkout + paste link
- **Mark sold:** Review → Live → Mark as sold
- **Make someone admin:** `update public.profiles set role = 'admin' where id = (select id from auth.users where email = '…');`

## Rules for this repo

- Never commit secret keys or passwords (service role key, Gmail app password). They belong in Supabase secrets only.
- After a push, wait for the green check in **Actions**, then hard-refresh (Cmd+Shift+R).
