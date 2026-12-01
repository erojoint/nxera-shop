// js/shop.js
// NXERA public shop: artwork grid, artwork pages, artist pages, Squarespace embed mode

import { supabase, imageUrl, thumbUrl, formatPrice, formatSize } from './client.js';
import { GALLERY_EMAIL } from './config.js';

const app = document.getElementById('shop');
const EMBED = new URLSearchParams(location.search).get('embed') === '1';
if (EMBED) document.body.classList.add('embed');

let works = []; // live + sold artworks
const artists = new Map(); // id → public profile
const state = { artist: '', price: '', sort: 'newest', sold: true }; // grid filters

/* ================= helpers ================= */

const $ = sel => app.querySelector(sel);

function show(templateId) {
  app.replaceChildren(document.getElementById(templateId).content.cloneNode(true));
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const artistName = w => artists.get(w.artist_id)?.display_name ?? '';

// Shop URLs: ?art=<id> or ?artist=<id> (keeps embed mode)
function href(params = {}) {
  const qs = new URLSearchParams(params);
  if (EMBED) qs.set('embed', '1');
  const s = qs.toString();
  return s ? `?${s}` : location.pathname;
}

function go(params = {}) {
  history.pushState(null, '', href(params));
  render();
  toTop();
}

// Links open in-page; ctrl/cmd-click still opens a new tab
function linkTo(a, params) {
  a.href = href(params);
  a.addEventListener('click', e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(params);
  });
}

function toTop() {
  window.scrollTo(0, 0);
  if (EMBED) parent.postMessage({ type: 'nxera-shop-top' }, '*');
}

/* ================= data ================= */

async function load() {
  const [artworksRes, artistsRes] = await Promise.all([
    supabase
      .from('artworks')
      .select('id, artist_id, title, year, medium, height, width, depth, unit, description, price, currency, images, status, sale_mode, payment_link, created_at')
      .in('status', ['published', 'sold']) // never drafts, even for a signed-in artist or admin
      .order('created_at', { ascending: false }),
    supabase.from('profiles').select('id, display_name, bio, website, instagram').eq('role', 'artist'),
  ]);
  if (artworksRes.error || artistsRes.error) throw artworksRes.error ?? artistsRes.error;
  works = artworksRes.data;
  for (const a of artistsRes.data) artists.set(a.id, a);
}

/* ================= views ================= */

function render() {
  const params = new URLSearchParams(location.search);
  if (params.get('art')) return renderArtwork(params.get('art'));
  if (params.get('artist')) return renderArtist(params.get('artist'));
  renderGrid();
}

function card(w) {
  const c = document.getElementById('tpl-card').content.firstElementChild.cloneNode(true);
  linkTo(c, { art: w.id });

  const box = c.querySelector('.art-img');
  if (w.images.length) {
    box.append(el('img', { src: thumbUrl(w.images[0]), alt: `${w.title} by ${artistName(w)}`, loading: 'lazy' }));
  } else {
    box.textContent = 'Image coming soon';
  }
  c.querySelector('.art-artist').textContent = artistName(w);
  c.querySelector('.art-title').textContent = w.title;
  c.querySelector('.art-meta').textContent = [w.medium, formatSize(w)].filter(Boolean).join(' · ');

  const price = c.querySelector('.art-price');
  if (w.status === 'sold') price.append(el('span', { className: 'sold', textContent: 'Sold' }));
  else price.textContent = formatPrice(w.price, w.currency);
  return c;
}

/* ----- grid ----- */

function renderGrid() {
  document.title = 'Shop · NXERA Art Gallery';
  show('tpl-grid');

  const withWorks = [...artists.values()]
    .filter(a => works.some(w => w.artist_id === a.id))
    .sort((a, b) => a.display_name.localeCompare(b.display_name));
  const fArtist = $('#f-artist');
  for (const a of withWorks) fArtist.append(el('option', { value: a.id, textContent: a.display_name }));
  if (!withWorks.some(a => a.id === state.artist)) state.artist = '';

  fArtist.value = state.artist;
  $('#f-price').value = state.price;
  $('#f-sort').value = state.sort;
  $('#f-sold').checked = state.sold;

  const update = () => {
    state.artist = fArtist.value;
    state.price = $('#f-price').value;
    state.sort = $('#f-sort').value;
    state.sold = $('#f-sold').checked;
    drawGrid();
  };
  for (const id of ['#f-artist', '#f-price', '#f-sort', '#f-sold']) $(id).addEventListener('change', update);
  drawGrid();
}

function drawGrid() {
  let list = works.filter(w => (state.sold || w.status !== 'sold') && (!state.artist || w.artist_id === state.artist));

  if (state.price) {
    const [min, max] = state.price.split('-').map(v => (v === '' ? null : Number(v)));
    list = list.filter(w => w.price != null && Number(w.price) >= (min ?? 0) && (max == null || Number(w.price) < max));
  }

  const priceOf = w => (w.price == null ? null : Number(w.price));
  list.sort((a, b) => {
    const soldOrder = (a.status === 'sold') - (b.status === 'sold'); // available works first
    if (soldOrder) return soldOrder;
    if (state.sort === 'newest') return 0; // already newest first
    const pa = priceOf(a);
    const pb = priceOf(b);
    if (pa == null || pb == null) return (pa == null) - (pb == null); // "price on request" last
    return state.sort === 'price-asc' ? pa - pb : pb - pa;
  });

  $('#count').textContent = `${list.length} ${list.length === 1 ? 'artwork' : 'artworks'}`;
  $('#empty').hidden = list.length > 0;
  $('#grid').replaceChildren(...list.map(card));
}

/* ----- artwork page ----- */

function notFound(message) {
  app.replaceChildren(
    el(
      'section',
      { className: 'card narrow' },
      el('h1', { textContent: 'Not found' }),
      el('p', { className: 'muted', textContent: message }),
      el('a', { className: 'btn', href: href(), textContent: 'See all artworks', onclick: e => { e.preventDefault(); go(); } }),
    ),
  );
}

function inquiryLink(w, subjectPrefix) {
  const name = artistName(w);
  const url = `${location.origin}${location.pathname}?art=${w.id}`;
  const subject = `${subjectPrefix}: ${w.title}${name ? ` by ${name}` : ''}`;
  const body = `Hello NXERA,\n\nI'm interested in "${w.title}"${name ? ` by ${name}` : ''}.\n${url}\n\n`;
  return `mailto:${GALLERY_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function renderArtwork(id) {
  const w = works.find(x => x.id === id);
  if (!w) return notFound('This artwork is no longer available.');

  const name = artistName(w);
  document.title = `${w.title}${name ? ` by ${name}` : ''} · NXERA Art Gallery`;
  show('tpl-detail');
  linkTo($('#d-back'), {});

  // images
  const main = $('.detail-main');
  if (w.images.length) {
    const big = el('img', { src: imageUrl(w.images[0]), alt: `${w.title} by ${name}` });
    main.append(big);
    if (w.images.length > 1) {
      const thumbs = w.images.map((path, i) => {
        const b = el('button', { type: 'button', ariaLabel: `Image ${i + 1}`, className: i === 0 ? 'active' : '' },
          el('img', { src: thumbUrl(path), alt: '' }));
        b.onclick = () => {
          big.src = imageUrl(path);
          thumbs.forEach(t => t.classList.toggle('active', t === b));
        };
        return b;
      });
      $('#d-thumbs').append(...thumbs);
    }
  } else {
    main.textContent = 'Image coming soon';
  }

  // text
  const artistLink = $('#d-artist');
  artistLink.textContent = name;
  if (artists.has(w.artist_id)) linkTo(artistLink, { artist: w.artist_id });
  $('#d-title').textContent = w.title;
  $('#d-meta').textContent = [w.year, w.medium, formatSize(w)].filter(Boolean).join(' · ');
  $('#d-desc').textContent = w.description ?? '';

  // price + buttons
  const price = $('#d-price');
  const buttons = $('#d-buttons');
  if (w.status === 'sold') {
    price.append(el('span', { className: 'sold', textContent: 'Sold' }));
    buttons.append(el('a', { className: 'btn ghost', href: inquiryLink(w, 'Similar works'), textContent: 'Ask about similar works' }));
  } else {
    price.textContent = formatPrice(w.price, w.currency);
    if (w.sale_mode === 'checkout' && w.payment_link) {
      buttons.append(
        el('a', { className: 'btn', href: w.payment_link, target: '_blank', rel: 'noopener', textContent: 'Buy now' }),
        el('a', { className: 'btn ghost', href: inquiryLink(w, 'Question'), textContent: 'Ask a question' }),
      );
    } else {
      buttons.append(
        el('a', {
          className: 'btn',
          href: inquiryLink(w, 'Inquiry'),
          textContent: w.price == null ? 'Inquire about price' : 'Inquire to purchase',
        }),
      );
    }
  }
}

/* ----- artist page ----- */

function renderArtist(id) {
  const a = artists.get(id);
  if (!a) return notFound('We couldn’t find this artist.');

  document.title = `${a.display_name} · NXERA Art Gallery`;
  show('tpl-artist');
  linkTo($('#a-back'), {});
  $('#a-name').textContent = a.display_name;
  $('#a-bio').textContent = a.bio ?? '';

  const links = $('#a-links');
  if (a.website) {
    links.append(el('a', { href: a.website, target: '_blank', rel: 'noopener', textContent: a.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }));
  }
  if (a.instagram) {
    links.append(el('a', { href: `https://instagram.com/${encodeURIComponent(a.instagram)}`, target: '_blank', rel: 'noopener', textContent: `@${a.instagram}` }));
  }

  const list = works
    .filter(w => w.artist_id === id)
    .sort((x, y) => (x.status === 'sold') - (y.status === 'sold'));
  $('#a-empty').hidden = list.length > 0;
  $('#a-grid').replaceChildren(...list.map(card));
}

/* ================= embed: keep the Squarespace frame the right height ================= */

if (EMBED) {
  let last = 0;
  const report = () => {
    const h = Math.ceil(document.body.getBoundingClientRect().height); // content height, so the frame can shrink too
    if (h !== last) {
      last = h;
      parent.postMessage({ type: 'nxera-shop-height', height: h }, '*');
    }
  };
  new ResizeObserver(report).observe(document.body);
  window.addEventListener('load', report);
}

/* ================= start ================= */

document.querySelector('[data-home]')?.addEventListener('click', e => {
  e.preventDefault();
  go();
});
window.addEventListener('popstate', render);

try {
  await load();
  render();
} catch (err) {
  console.error(err);
  app.replaceChildren(el('p', { className: 'loading', textContent: 'The shop could not be loaded. Please refresh the page.' }));
}
