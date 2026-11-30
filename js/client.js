// js/client.js
// Shared Supabase client and formatting helpers (used by the artist portal and the shop)

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, BUCKET } from './config.js';

// Which kind of email link opened this page ('invite', 'recovery'…).
// Read it before Supabase signs the user in and clears it from the address bar.
export const linkType = new URLSearchParams(location.hash.slice(1)).get('type');

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Every image is stored twice: "<name>.jpg" (large) and "<name>_thumb.jpg" (small)
export const thumbPath = path => path.replace(/\.jpg$/, '_thumb.jpg');
export const imageUrl = path => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
export const thumbUrl = path => imageUrl(thumbPath(path));

export function formatPrice(price, currency = 'USD') {
  if (price == null) return 'Price on request';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: Number(price) % 1 ? 2 : 0,
  }).format(price);
}

// "24 × 36 × 1.5 in" (height × width × depth)
export function formatSize(w) {
  const parts = [w.height, w.width, w.depth].filter(v => v != null && v !== '');
  return parts.length ? `${parts.join(' × ')} ${w.unit}` : '';
}
