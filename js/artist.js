// js/artist.js
// NXERA Artist Portal: sign in, password change, artworks and profile

import { supabase, emailLink, linkType, imageUrl, thumbUrl, thumbPath, formatPrice, formatSize } from './client.js';
import { BUCKET } from './config.js';

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const toastEl = document.getElementById('toast');

const MAX_IMAGES = 8;
const FULL_EDGE = 2400; // px, long edge of the large image
const THUMB_EDGE = 700; // px, long edge of the thumbnail

const STATUS_LABEL = {
  draft: 'Draft',
  pending: 'Awaiting review',
  published: 'Live in shop',
  sold: 'Sold',
  hidden: 'Withdrawn',
};

let user = null;
let profile = null;
let recovering = linkType === 'recovery'; // true after opening a password-reset link
let routeSeq = 0;
let signInNotice = ''; // message shown on the sign-in page (e.g. why an email link failed)

/* ================= helpers ================= */

const $ = sel => app.querySelector(sel);

function show(templateId) {
  app.replaceChildren(document.getElementById(templateId).content.cloneNode(true));
  window.scrollTo(0, 0);
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), isError ? 6000 : 3500);
}

function setBusy(form, busy) {
  for (const field of form.elements) field.disabled = busy;
}

const num = v => (v === '' ? null : Number(v));
const clean = v => (v.trim() === '' ? null : v.trim());

/* ================= routing ================= */

async function route() {
  const seq = ++routeSeq;
  const { data: { session } } = await supabase.auth.getSession();
  if (seq !== routeSeq) return;

  user = session?.user ?? null;
  if (!user) {
    profile = null;
    nav.hidden = true;
    return showSignIn();
  }

  const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).single();
  if (seq !== routeSeq) return;
  if (error) {
    console.error('Profile load failed:', error);
    signInNotice = `We could not load your account. Please contact the gallery. (${error.message})`;
    await supabase.auth.signOut();
    return route();
  }
  profile = data;

  if (recovering || profile.must_change_password) {
    nav.hidden = true;
    const message = recovering
      ? 'Choose a new password for your account.'
      : linkType === 'invite'
        ? 'Welcome to NXERA. Choose a password to activate your account.'
        : undefined; // default: replace your temporary password
    return showSetPassword({ forced: true, message });
  }

  nav.hidden = false;
  const isAdmin = profile.role === 'admin';
  document.getElementById('nav-review').hidden = !isAdmin;
  document.getElementById('nav-artists').hidden = !isAdmin;
  if (isAdmin) showReview();
  else showWorks();
}

// Only react to sign-out and reset links here; sign-in calls route() itself.
// (setTimeout avoids calling Supabase from inside its own callback.)
supabase.auth.onAuthStateChange(event => {
  if (event === 'PASSWORD_RECOVERY') {
    recovering = true;
    setTimeout(route, 0);
  } else if (event === 'SIGNED_OUT') {
    setTimeout(route, 0);
  }
});

nav.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.id === 'signout') return signOut();
  if (btn.dataset.go === 'works') return showWorks();
  if (btn.dataset.go === 'profile') return showProfile();
  if (btn.dataset.go === 'artists') return showArtists();
  if (btn.dataset.go === 'review') return showReview();
});

async function signOut() {
  await supabase.auth.signOut();
  route();
}

/* ================= sign in / password ================= */

function showSignIn() {
  show('tpl-signin');
  if (signInNotice) {
    $('#signin-notice').textContent = signInNotice;
    $('#signin-notice').hidden = false;
    signInNotice = '';
  }
  const f = $('#f-signin');
  $('#to-forgot').onclick = showForgot;

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const email = f.elements.email.value.trim();
    const password = f.elements.password.value;
    setBusy(f, true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(f, false);
    if (error) return toast('Email or password is incorrect.', true);
    route();
  });
}

function showForgot() {
  show('tpl-forgot');
  const f = $('#f-forgot');
  $('#to-signin').onclick = showSignIn;

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const email = f.elements.email.value.trim();
    setBusy(f, true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: location.origin + location.pathname,
    });
    setBusy(f, false);
    if (error) return toast(error.message, true);
    toast('If that email belongs to an NXERA artist, a reset link is on its way.');
    showSignIn();
  });
}

function showSetPassword({ forced = false, message } = {}) {
  show('tpl-setpw');
  if (message) $('#setpw-msg').textContent = message;
  $('#setpw-cancel').hidden = forced;
  $('#setpw-cancel').onclick = showProfile;
  $('#setpw-signout').hidden = !forced;
  $('#setpw-signout').onclick = signOut;

  const f = $('#f-setpw');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const pw = f.elements.pw.value;
    if (pw !== f.elements.pw2.value) return toast('The two passwords don’t match.', true);

    setBusy(f, true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) {
      setBusy(f, false);
      return toast(error.message, true);
    }
    if (profile.must_change_password) {
      await supabase.from('profiles').update({ must_change_password: false }).eq('id', user.id);
    }
    recovering = false;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    toast('Password saved.');
    route();
  });
}

/* ================= artworks list ================= */

async function showWorks() {
  show('tpl-works');
  $('#hello').textContent = `Welcome, ${profile.display_name || user.email}.`;
  $('#new-work').onclick = () => showEditor(null);

  const grid = $('#grid');
  const { data, error } = await supabase
    .from('artworks')
    .select('*')
    .eq('artist_id', user.id)
    .order('created_at', { ascending: false });
  if (!grid.isConnected) return; // moved to another view meanwhile
  if (error) return toast(error.message, true);

  $('#empty').hidden = data.length > 0;
  const tpl = document.getElementById('tpl-card');

  for (const w of data) {
    const card = tpl.content.firstElementChild.cloneNode(true);
    const thumb = card.querySelector('.thumb');
    if (w.images.length) {
      thumb.append(el('img', { src: thumbUrl(w.images[0]), alt: w.title, loading: 'lazy' }));
    } else {
      thumb.textContent = 'No image';
    }
    const badge = card.querySelector('.badge');
    const changesRequested = w.status === 'draft' && w.review_note;
    badge.textContent = changesRequested ? 'Changes requested' : (STATUS_LABEL[w.status] ?? w.status);
    badge.classList.add(changesRequested ? 's-pending' : `s-${w.status}`);
    card.querySelector('h3').textContent = w.title;
    card.querySelector('.meta').textContent = [w.year, w.medium, formatSize(w)].filter(Boolean).join(' · ');
    card.querySelector('.price').textContent = formatPrice(w.price, w.currency);

    card.addEventListener('click', () => showEditor(w));
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        showEditor(w);
      }
    });
    grid.append(card);
  }
}

/* ================= images ================= */

function toJpeg(bitmap, maxEdge, quality) {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not process an image.'))), 'image/jpeg', quality),
  );
}

// Resizes in the browser, uploads large + thumbnail, returns the large image's path
async function uploadImage(file, artId) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`“${file.name}” could not be read. Please use a JPG, PNG or WebP image.`);
  }
  const full = await toJpeg(bitmap, FULL_EDGE, 0.88);
  const thumb = await toJpeg(bitmap, THUMB_EDGE, 0.82);
  bitmap.close();

  const path = `${user.id}/${artId}/${crypto.randomUUID()}.jpg`;
  const opts = { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false };
  const bucket = supabase.storage.from(BUCKET);

  let { error } = await bucket.upload(path, full, opts);
  if (error) throw error;
  ({ error } = await bucket.upload(thumbPath(path), thumb, opts));
  if (error) throw error;
  return path;
}

async function removeImages(paths) {
  if (!paths.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(paths.flatMap(p => [p, thumbPath(p)]));
  if (error) console.warn('Some images could not be removed:', error);
}

/* ================= add / edit artwork ================= */

function showEditor(work) {
  show('tpl-editor');
  const isNew = !work;
  const artId = work?.id ?? crypto.randomUUID();
  const locked = work?.status === 'sold';
  const f = $('#f-work');

  // images: saved ones have a path; new ones have a file until uploaded
  const items = (work?.images ?? []).map(path => ({ path, src: thumbUrl(path) }));
  const removed = [];

  $('#back').onclick = () => {
    items.forEach(it => it.file && URL.revokeObjectURL(it.src));
    showWorks();
  };
  $('#ed-title').textContent = isNew ? 'Add artwork' : 'Edit artwork';

  for (const name of ['title', 'year', 'medium', 'height', 'width', 'depth', 'description', 'price']) {
    f.elements[name].value = work?.[name] ?? '';
  }
  f.elements.unit.value = work?.unit ?? 'in';

  const notices = {
    pending: 'Awaiting gallery review. You can still make changes.',
    published: 'This artwork is live in the shop. If you save changes, it leaves the shop until the gallery approves it again.',
    sold: 'This artwork is sold. Please contact the gallery if anything needs to change.',
    hidden: 'Withdrawn from the shop. Submit it for review to bring it back.',
  };
  const notice =
    work?.status === 'draft' && work.review_note
      ? `Note from the gallery: ${work.review_note}`
      : work && notices[work.status];
  if (notice) {
    $('#ed-notice').textContent = notice;
    $('#ed-notice').hidden = false;
  }

  if (locked) {
    setBusy(f, true);
    $('#ed-actions').hidden = true;
  }
  $('#withdraw').hidden = isNew || !['pending', 'published'].includes(work.status);
  $('#delete').hidden = isNew || locked;

  /* ----- image list ----- */
  function renderImages() {
    const tool = (label, title, disabled, onClick) =>
      el('button', { type: 'button', textContent: label, title, ariaLabel: title, disabled, onclick: onClick });

    $('#img-list').replaceChildren(
      ...items.map((it, i) => {
        const tile = el('div', { className: 'img-tile' }, el('img', { src: it.src, alt: '' }));
        if (i === 0) tile.append(el('span', { className: 'cover', textContent: 'Cover' }));
        if (!locked) {
          tile.append(
            el(
              'div',
              { className: 'img-tools' },
              tool('←', 'Move left', i === 0, () => move(i, -1)),
              tool('✕', 'Remove image', false, () => removeAt(i)),
              tool('→', 'Move right', i === items.length - 1, () => move(i, 1)),
            ),
          );
        }
        return tile;
      }),
    );
    $('#add-img').hidden = locked || items.length >= MAX_IMAGES;
  }

  function move(i, dir) {
    [items[i], items[i + dir]] = [items[i + dir], items[i]];
    renderImages();
  }

  function removeAt(i) {
    const [it] = items.splice(i, 1);
    if (it.path) removed.push(it.path);
    if (it.file) URL.revokeObjectURL(it.src);
    renderImages();
  }

  $('#img-input').addEventListener('change', e => {
    const files = [...e.target.files];
    const room = MAX_IMAGES - items.length;
    if (files.length > room) toast(`Only ${MAX_IMAGES} images per artwork. Extra images were skipped.`, true);
    for (const file of files.slice(0, room)) {
      items.push({ file, src: URL.createObjectURL(file) });
    }
    e.target.value = '';
    renderImages();
  });

  renderImages();

  /* ----- save ----- */
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.submitter;
    const status = btn?.dataset.status ?? 'draft';

    if (status === 'pending' && items.length === 0) {
      return toast('Please add at least one image before submitting.', true);
    }
    if (
      work?.status === 'published' &&
      !confirm('This artwork is live. Saving changes takes it out of the shop until the gallery approves it again. Continue?')
    ) {
      return;
    }

    const v = name => f.elements[name].value;
    const row = {
      title: v('title').trim(),
      year: num(v('year')),
      medium: clean(v('medium')),
      height: num(v('height')),
      width: num(v('width')),
      depth: num(v('depth')),
      unit: v('unit'),
      description: clean(v('description')),
      price: num(v('price')),
      status,
    };

    const label = btn.textContent;
    setBusy(f, true);
    try {
      const newCount = items.filter(it => it.file).length;
      let n = 0;
      for (const it of items) {
        if (!it.file) continue;
        btn.textContent = `Uploading image ${++n} of ${newCount}…`;
        it.path = await uploadImage(it.file, artId);
        URL.revokeObjectURL(it.src);
        it.src = thumbUrl(it.path);
        it.file = null; // uploaded: a retry won't upload it again
      }
      row.images = items.map(it => it.path);

      btn.textContent = 'Saving…';
      const { error } = isNew
        ? await supabase.from('artworks').insert({ id: artId, ...row })
        : await supabase.from('artworks').update(row).eq('id', artId);
      if (error) throw error;

      await removeImages(removed);
      toast(status === 'pending' ? 'Submitted. The gallery will review it soon.' : 'Draft saved.');
      showWorks();
    } catch (err) {
      console.error(err);
      toast(err.message || 'Something went wrong. Please try again.', true);
      btn.textContent = label;
      setBusy(f, false);
    }
  });

  /* ----- withdraw / delete ----- */
  $('#withdraw').onclick = async () => {
    if (!confirm('Withdraw this artwork from the shop? You can submit it again later.')) return;
    const { error } = await supabase.from('artworks').update({ status: 'hidden' }).eq('id', artId);
    if (error) return toast(error.message, true);
    toast('Artwork withdrawn.');
    showWorks();
  };

  $('#delete').onclick = async () => {
    if (!confirm('Delete this artwork and its images permanently? This cannot be undone.')) return;
    const { data, error } = await supabase.from('artworks').delete().eq('id', artId).select('id');
    if (error) return toast(error.message, true);
    if (!data.length) return toast('This artwork could not be deleted. Please contact the gallery.', true);
    await removeImages([...(work.images ?? []), ...removed]);
    toast('Artwork deleted.');
    showWorks();
  };
}

/* ================= profile ================= */

function showProfile() {
  show('tpl-profile');
  const f = $('#f-profile');
  for (const name of ['display_name', 'bio', 'website', 'instagram']) {
    f.elements[name].value = profile[name] ?? '';
  }
  if (profile.instagram) f.elements.instagram.value = `@${profile.instagram}`;
  $('#change-pw').onclick = () => showSetPassword({ message: 'Choose a new password.' });

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const v = name => f.elements[name].value;
    const instagram = clean(
      v('instagram')
        .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
        .replace(/^@/, '')
        .replace(/\/.*$/, ''),
    );
    const row = {
      display_name: v('display_name').trim(),
      bio: clean(v('bio')),
      website: clean(v('website')),
      instagram,
    };

    setBusy(f, true);
    const { error } = await supabase.from('profiles').update(row).eq('id', user.id);
    setBusy(f, false);
    if (error) return toast(error.message, true);
    profile = { ...profile, ...row };
    toast('Profile saved.');
  });
}

/* ================= admin: artists ================= */

async function functionError(error) {
  try {
    const body = await error.context.json();
    if (body?.error) return body.error;
  } catch {
    /* no JSON body */
  }
  return error.message || 'Something went wrong. Please try again.';
}

function showArtists() {
  if (profile?.role !== 'admin') return showWorks();
  show('tpl-artists');
  const f = $('#f-invite');

  f.addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      name: f.elements.name.value.trim(),
      email: f.elements.email.value.trim(),
      phone: f.elements.phone.value.trim(),
    };
    const btn = f.querySelector('button[type="submit"]');
    setBusy(f, true);
    btn.textContent = 'Sending…';
    const { data, error } = await supabase.functions.invoke('invite-artist', { body });
    btn.textContent = 'Send invitation';
    setBusy(f, false);

    if (error) return toast(await functionError(error), true);
    f.reset();
    if (data?.warning) toast(data.warning, true);
    else toast(`Invitation sent to ${body.name}.`);
    loadArtists();
  });

  loadArtists();
}

async function loadArtists() {
  const tbody = $('#artist-rows');
  if (!tbody) return;

  const [{ data: artists, error }, { data: works }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, display_name, must_change_password, created_at')
      .eq('role', 'artist')
      .order('display_name'),
    supabase.from('artworks').select('artist_id, status'),
  ]);
  if (!tbody.isConnected) return;
  if (error) return toast(error.message, true);

  const count = (id, status) => (works ?? []).filter(w => w.artist_id === id && w.status === status).length;
  const added = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  $('#no-artists').hidden = artists.length > 0;
  tbody.replaceChildren(
    ...artists.map(a =>
      el(
        'tr',
        {},
        el('td', { textContent: a.display_name || '—' }),
        el(
          'td',
          {},
          el('span', {
            className: `badge ${a.must_change_password ? 's-pending' : 's-published'}`,
            textContent: a.must_change_password ? 'Invited' : 'Active',
          }),
        ),
        el('td', { textContent: String(count(a.id, 'published')) }),
        el('td', { textContent: String(count(a.id, 'pending')) }),
        el('td', { textContent: added(a.created_at) }),
      ),
    ),
  );
}

/* ================= admin: review artworks ================= */

let reviewFilter = 'pending';

async function showReview(filter = reviewFilter, keepScroll = false) {
  if (profile?.role !== 'admin') return showWorks();
  reviewFilter = filter;
  const y = window.scrollY;
  show('tpl-review');
  const list = $('#review-list');

  const { data, error } = await supabase
    .from('artworks')
    .select('*, artist:profiles(display_name)')
    .order('updated_at', { ascending: false });
  if (!list.isConnected) return;
  if (error) return toast(error.message, true);

  const counts = { all: data.length };
  for (const w of data) counts[w.status] = (counts[w.status] ?? 0) + 1;
  for (const tab of $('#review-tabs').querySelectorAll('button')) {
    tab.classList.toggle('active', tab.dataset.filter === filter);
    tab.querySelector('span').textContent = counts[tab.dataset.filter] ?? 0;
    tab.onclick = () => showReview(tab.dataset.filter);
  }

  const rows = filter === 'all' ? data : data.filter(w => w.status === filter);
  $('#review-empty').hidden = rows.length > 0;
  list.replaceChildren(...rows.map(reviewItem));
  if (keepScroll) window.scrollTo(0, y);
}

async function updateArtwork(id, changes, message) {
  const { error } = await supabase.from('artworks').update(changes).eq('id', id);
  if (error) return toast(error.message, true);
  toast(message);
  showReview(reviewFilter, true);
}

function reviewItem(w) {
  const item = document.getElementById('tpl-review-item').content.firstElementChild.cloneNode(true);
  const q = sel => item.querySelector(sel);
  const changesRequested = w.status === 'draft' && w.review_note;

  // images: click opens the full-size photo
  const imgs = q('.review-images');
  if (w.images.length) {
    imgs.append(
      ...w.images.map(path =>
        el(
          'a',
          { href: imageUrl(path), target: '_blank', rel: 'noopener', title: 'Open full size' },
          el('img', { src: thumbUrl(path), alt: w.title, loading: 'lazy' }),
        ),
      ),
    );
  } else {
    imgs.append(el('div', { className: 'thumb', textContent: 'No image' }));
  }

  const badge = q('.badge');
  badge.textContent = changesRequested ? 'Changes requested' : (STATUS_LABEL[w.status] ?? w.status);
  badge.classList.add(changesRequested ? 's-pending' : `s-${w.status}`);
  q('.when').textContent = `Updated ${new Date(w.updated_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  q('h3').textContent = w.title;
  q('.by').textContent = `by ${w.artist?.display_name || 'Unknown artist'}`;
  q('.meta').textContent = [w.year, w.medium, formatSize(w)].filter(Boolean).join(' · ');
  q('.price').textContent = formatPrice(w.price, w.currency);
  q('.desc').textContent = w.description ?? '';
  if (w.review_note) {
    q('.note').textContent = `Note sent to the artist: ${w.review_note}`;
    q('.note').hidden = false;
  }

  // sale settings
  q('.sale summary').textContent = `Sale settings · ${w.sale_mode === 'checkout' ? 'Checkout' : 'Inquiry'}`;
  const modeSel = q('select[name="sale_mode"]');
  const linkInput = q('input[name="payment_link"]');
  modeSel.value = w.sale_mode;
  linkInput.value = w.payment_link ?? '';
  q('[data-act="save-sale"]').onclick = () => {
    const mode = modeSel.value;
    const link = linkInput.value.trim();
    if (mode === 'checkout' && !/^https:\/\/\S+$/.test(link)) {
      return toast('For checkout, add the Stripe payment link (starting with https://).', true);
    }
    updateArtwork(w.id, { sale_mode: mode, payment_link: link || null }, 'Sale settings saved.');
  };

  // actions depend on the status
  const act = (label, style, onClick) =>
    el('button', { type: 'button', className: `btn ${style}`.trim(), textContent: label, onclick: onClick });
  const actions = q('.review-actions');
  const title = `“${w.title}”`;

  switch (w.status) {
    case 'pending':
      actions.append(
        act('Approve', '', () =>
          updateArtwork(w.id, { status: 'published', review_note: null }, `${title} is now live in the shop.`),
        ),
        act('Send back to artist', 'ghost', () => {
          const note = prompt('What should the artist change? They will see this note.', w.review_note ?? '');
          if (note === null) return;
          updateArtwork(w.id, { status: 'draft', review_note: note.trim() || null }, `${title} was sent back to the artist.`);
        }),
      );
      break;
    case 'published':
      actions.append(
        act('Mark as sold', '', () => {
          if (confirm(`Mark ${title} as sold?`)) updateArtwork(w.id, { status: 'sold' }, `${title} is marked as sold.`);
        }),
        act('Unpublish', 'ghost', () => {
          if (confirm(`Take ${title} out of the shop?`)) updateArtwork(w.id, { status: 'hidden' }, `${title} was unpublished.`);
        }),
      );
      break;
    case 'sold':
      actions.append(
        act('Mark as available', 'ghost', () => {
          if (confirm(`Put ${title} back on sale?`)) updateArtwork(w.id, { status: 'published' }, `${title} is available again.`);
        }),
      );
      break;
    case 'hidden':
      actions.append(
        act('Publish', 'ghost', () => {
          if (confirm(`Put ${title} back in the shop?`)) updateArtwork(w.id, { status: 'published', review_note: null }, `${title} is live again.`);
        }),
      );
      break;
    default: // draft
      actions.append(
        el('p', {
          className: 'muted small',
          textContent: changesRequested
            ? 'Waiting for the artist to make changes and resubmit.'
            : 'Draft: the artist hasn’t submitted this yet.',
        }),
      );
  }

  return item;
}

/* ================= start ================= */

async function start() {
  if (emailLink.tokenHash || emailLink.error) {
    let reason = emailLink.error ?? '';
    if (emailLink.tokenHash) {
      const { error } = await supabase.auth.verifyOtp({
        token_hash: emailLink.tokenHash,
        type: emailLink.type,
      });
      if (error) {
        console.error('Email link failed:', error);
        reason = error.message || 'unknown error';
      }
    }
    history.replaceState(null, '', location.pathname); // clean the address bar
    if (reason) {
      recovering = false;
      signInNotice =
        'This link has expired or was already used. Use “Forgot your password?” or ask the gallery for a new invitation.' +
        ` (${reason})`;
    }
  }
  route();
}

start();
