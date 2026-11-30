// js/client.js
// Shared Supabase client and formatting helpers (used by the artist portal and the shop)

import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY, BUCKET } from './config.js';

// Email links (invite / password reset). Read before Supabase clears the address bar.
//  - new style: ?token_hash=…&type=…  → verified by the portal itself, so email
//    scanners that pre-open links can't use them up
//  - old style: #access_token=…&type=…, or #error_description=… when a link expired
const hashParams = new URLSearchParams(location.hash.slice(1));
const queryParams = new URLSearchParams(location.search);

export const emailLink = {
  tokenHash: queryParams.get('token_hash'),
  type: queryParams.get('type') ?? hashParams.get('type'),
  error: hashParams.get('error_description') ?? queryParams.get('error_description'),
};
export const linkType = emailLink.type; // 'invite', 'recovery' or null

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
