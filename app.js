'use strict';

/* ---------- Defaults and storage ---------- */
const DEFAULTS = {
  intervalSec: 5,
  idleMin: 30,
  fontScale: 1,
  nightStart: '21:00',
  nightEnd: '06:00',
  refreshMin: 60,
  appName: '',
  appLink: 'fully://launcher'
};

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  }
};

let device = store.get('kr.device', {}); // { token, owner, repo, branch } — this browser only

const state = {
  data: { settings: { ...DEFAULTS }, recipes: [] },
  screen: 'gallery',
  offline: false,
  lastTouch: Date.now(),
  menuId: null
};

const $ = (id) => document.getElementById(id);

/* ---------- Repo location ---------- */
function repoInfo() {
  let owner = device.owner || '';
  let repo = device.repo || '';
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (m) {
    if (!owner) owner = m[1];
    if (!repo) {
      const first = location.pathname.split('/').filter(Boolean)[0];
      repo = first && !first.includes('.') ? first : `${m[1]}.github.io`;
    }
  }
  return { owner, repo, branch: device.branch || 'main' };
}
const canEdit = () => Boolean(device.token && repoInfo().owner && repoInfo().repo);

/* ---------- GitHub API ---------- */
function b64FromBytes(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const b64FromText = (text) => b64FromBytes(new TextEncoder().encode(text));
const textFromB64 = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

async function gh(path, options = {}) {
  const { owner, repo } = repoInfo();
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${device.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    cache: 'no-store'
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function ghReadData() {
  const { branch } = repoInfo();
  const file = await gh(`recipes.json?ref=${encodeURIComponent(branch)}`);
  return { data: JSON.parse(textFromB64(file.content)), sha: file.sha };
}

async function ghWrite(path, base64, message, sha) {
  const { branch } = repoInfo();
  return gh(path, {
    method: 'PUT',
    body: JSON.stringify({ message, content: base64, branch, ...(sha ? { sha } : {}) })
  });
}

// Read the latest list, apply a change, write it back. Retries if someone else saved in between.
async function saveData(change, message) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, sha } = await ghReadData();
    normalize(data);
    change(data);
    try {
      await ghWrite('recipes.json', b64FromText(JSON.stringify(data, null, 2) + '\n'), message, sha);
      setData(data);
      return data;
    } catch (e) {
      if (e.status !== 409 && e.status !== 422) throw e;
    }
  }
  throw new Error('Could not save after several tries');
}

/* ---------- Data ---------- */
function normalize(d) {
  d.settings = { ...DEFAULTS, ...(d.settings || {}) };
  d.recipes = Array.isArray(d.recipes) ? d.recipes : [];
  return d;
}

function setData(d) {
  state.data = normalize(d);
  store.set('kr.cache', state.data);
  applySettings();
  resetQueue();
  if (state.screen === 'browse') renderList();
}

async function loadData() {
  try {
    let d;
    if (canEdit()) {
      d = (await ghReadData()).data;
    } else {
      const res = await fetch(`recipes.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      d = await res.json();
    }
    state.offline = false;
    setData(d);
  } catch (e) {
    state.offline = true;
    const cached = store.get('kr.cache', null);
    if (cached && !state.data.recipes.length) setData(cached);
  }
  updateNotice();
}

function imageUrl(r) {
  if (!r.image) return '';
  try { return new URL(r.image, document.baseURI).href; } catch { return ''; }
}

function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

const sameUrl = (a, b) => {
  const clean = (u) => { try { const x = new URL(u); x.hash = ''; return x.href.replace(/\/$/, ''); } catch { return u; } };
  return clean(a) === clean(b);
};

/* ---------- Settings applied to the page ---------- */
let slideTimer = null;
let refreshTimer = null;

function applySettings() {
  const s = state.data.settings;
  document.documentElement.style.setProperty('--scale', String(s.fontScale || 1));
  $('btnApp').hidden = !s.appName;
  $('btnApp').textContent = s.appName || 'Recipe app';
  updateNight();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(loadData, Math.max(5, s.refreshMin) * 60000);
  if (state.screen === 'gallery') restartSlides();
}

function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function updateNight() {
  const s = state.data.settings;
  const start = minutesOf(s.nightStart);
  const end = minutesOf(s.nightEnd);
  let night = false;
  if (start != null && end != null && start !== end) {
    const now = new Date();
    const t = now.getHours() * 60 + now.getMinutes();
    night = start < end ? t >= start && t < end : t >= start || t < end;
  }
  document.documentElement.classList.toggle('night', night);
  document.querySelector('meta[name=theme-color]').content = night ? '#1B1D1C' : '#FAF9F6';
}

/* ---------- Screens ---------- */
function show(screen) {
  state.screen = screen;
  for (const id of ['gallery', 'browse', 'add', 'settings']) $(id).hidden = id !== screen;
  window.scrollTo(0, 0);
  if (screen === 'gallery') restartSlides(); else stopSlides();
  if (screen === 'browse') { renderList(); updateNotice(); }
  if (screen === 'settings') fillSettings();
}

/* ---------- Gallery ---------- */
let queue = [];
let currentSlideId = null;
let frontIsA = false;

const featured = () => state.data.recipes.filter((r) => r.featured !== false);

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function resetQueue() { queue = []; }

function nextRecipe() {
  const list = featured();
  if (!list.length) return null;
  for (let tries = 0; tries < 2; tries++) {
    if (!queue.length) {
      queue = shuffle(list.map((r) => r.id));
      if (queue.length > 1 && queue[0] === currentSlideId) queue.push(queue.shift()); // avoid an immediate repeat
    }
    while (queue.length) {
      const id = queue.shift();
      const r = list.find((x) => x.id === id);
      if (r) return r;
    }
  }
  return null;
}

function paint(layer, r) {
  const fallback = layer.querySelector('.card-fallback');
  const t = document.createElement('div'); t.className = 'fb-title'; t.textContent = r.title || 'Recipe';
  const d = document.createElement('div'); d.className = 'fb-domain'; d.textContent = r.domain || domainOf(r.url);
  fallback.replaceChildren(t, d);
  const url = imageUrl(r);
  return new Promise((resolve) => {
    const noPhoto = () => { layer.style.backgroundImage = ''; layer.classList.add('no-photo'); resolve(); };
    if (!url) return noPhoto();
    const img = new Image();
    const timer = setTimeout(noPhoto, 15000);
    img.onload = () => { clearTimeout(timer); layer.classList.remove('no-photo'); layer.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`; resolve(); };
    img.onerror = () => { clearTimeout(timer); noPhoto(); };
    img.src = url;
  });
}

async function showNextSlide() {
  const r = nextRecipe();
  $('galleryEmpty').hidden = Boolean(r);
  if (!r) {
    currentSlideId = null;
    $('caption').hidden = true;
    $('slideA').classList.remove('on');
    $('slideB').classList.remove('on');
    return;
  }
  const incoming = frontIsA ? $('slideB') : $('slideA');
  const outgoing = frontIsA ? $('slideA') : $('slideB');
  await paint(incoming, r);
  if (state.screen !== 'gallery') return;
  incoming.classList.add('on');
  outgoing.classList.remove('on');
  frontIsA = !frontIsA;
  currentSlideId = r.id;
  $('capTitle').textContent = r.title || 'Recipe';
  $('capDomain').textContent = r.domain || domainOf(r.url);
  $('caption').hidden = incoming.classList.contains('no-photo'); // the title card already shows the name
}

function restartSlides() {
  stopSlides();
  showNextSlide();
  const sec = Math.max(2, Number(state.data.settings.intervalSec) || DEFAULTS.intervalSec);
  slideTimer = setInterval(showNextSlide, sec * 1000);
}
function stopSlides() { clearInterval(slideTimer); slideTimer = null; }

function openRecipe(r) {
  if (r && r.url) location.assign(r.url);
}

/* ---------- Clock ---------- */
function tickClock() {
  const now = new Date();
  $('time').textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  $('date').textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}

/* ---------- Browse ---------- */
function statusText(r) {
  if (r.status === 'pending') return 'Getting photo and name…';
  if (r.status === 'failed') return 'Couldn’t read this page. Add a photo with Options.';
  return '';
}

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const items = [...state.data.recipes]
    .sort((a, b) => (b.added || '').localeCompare(a.added || ''))
    .filter((r) => !q || `${r.title} ${r.domain}`.toLowerCase().includes(q));
  const list = $('list');
  list.replaceChildren();
  $('listEmpty').hidden = state.data.recipes.length > 0;
  const editable = canEdit();

  for (const r of items) {
    const li = document.createElement('li');
    li.className = 'item';

    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'thumb';
    thumb.setAttribute('aria-label', `Open ${r.title || 'recipe'}`);
    const url = imageUrl(r);
    if (url) {
      thumb.style.backgroundImage = `url("${url.replace(/"/g, '%22')}")`;
      const probe = new Image();
      probe.onerror = () => { thumb.style.backgroundImage = ''; thumb.classList.add('no-photo'); thumb.textContent = 'No photo yet'; };
      probe.src = url;
    } else {
      thumb.classList.add('no-photo');
      thumb.textContent = 'No photo yet';
    }
    thumb.addEventListener('click', () => openRecipe(r));

    const body = document.createElement('div');
    body.className = 'item-body';
    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = r.title || r.url;
    const domain = document.createElement('div');
    domain.className = 'item-domain';
    domain.textContent = r.domain || domainOf(r.url);
    body.append(title, domain);
    const st = statusText(r);
    if (st) { const s = document.createElement('div'); s.className = 'item-status'; s.textContent = st; body.append(s); }

    const row = document.createElement('div');
    row.className = 'item-row';
    const toggle = document.createElement('label');
    toggle.className = 'toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = r.featured !== false;
    cb.disabled = !editable;
    cb.addEventListener('change', async () => {
      const want = cb.checked;
      cb.disabled = true;
      try {
        await saveData((d) => { const x = d.recipes.find((y) => y.id === r.id); if (x) x.featured = want; },
          `${want ? 'Show' : 'Hide'} on screensaver: ${r.title || r.domain}`);
      } catch (e) { cb.checked = !want; toast(errorText(e)); }
      cb.disabled = !canEdit();
    });
    toggle.append(cb, document.createTextNode('Screensaver'));

    const opts = document.createElement('button');
    opts.type = 'button';
    opts.className = 'btn';
    opts.textContent = 'Options';
    opts.addEventListener('click', () => openMenu(r.id));

    row.append(toggle, opts);
    body.append(row);
    li.append(thumb, body);
    list.append(li);
  }
}

function updateNotice() {
  const n = $('notice');
  let msg = '';
  if (state.offline) msg = 'No connection. Showing the last saved list.';
  else if (!canEdit()) msg = 'Viewing only. To add or change recipes, enter the GitHub access key in Settings.';
  n.textContent = msg;
  n.hidden = !msg;
}

/* ---------- Recipe options ---------- */
const menuRecipe = () => state.data.recipes.find((r) => r.id === state.menuId);

function openMenu(id) {
  state.menuId = id;
  const r = menuRecipe();
  if (!r) return;
  const editable = canEdit();
  $('menuTitle').textContent = r.title || r.domain || 'Recipe';
  $('menuName').value = r.title || '';
  $('menuName').disabled = !editable;
  $('mSaveName').disabled = !editable;
  $('mDelete').disabled = !editable;
  $('mNextPhoto').hidden = !(editable && Array.isArray(r.candidates) && r.candidates.length > 1);
  $('mOwnPhoto').disabled = !editable;
  $('mOwnPhoto').parentElement.hidden = !editable;
  $('menu').showModal();
}

async function menuAction(fn, message, done) {
  const r = menuRecipe();
  if (!r) return;
  try {
    await saveData((d) => { const x = d.recipes.find((y) => y.id === r.id); if (x) fn(x, d); }, `${message}: ${r.title || r.domain}`);
    $('menu').close();
    if (done) toast(done);
  } catch (e) { toast(errorText(e)); }
}

async function resizeToJpeg(file, maxSide = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = url; });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- Add ---------- */
function extractUrl(...texts) {
  for (const t of texts) {
    const m = /https?:\/\/[^\s<>"']+/i.exec(t || '');
    if (m) return m[0].replace(/[).,;]+$/, '');
  }
  return '';
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

async function addRecipe() {
  const url = extractUrl($('addUrl').value.trim());
  const title = $('addTitle').value.trim();
  if (!url) { toast('Enter a link that starts with http:// or https://'); return; }
  if (!canEdit()) { toast('Enter the GitHub access key in Settings first.'); return; }
  if (state.data.recipes.some((r) => sameUrl(r.url, url))) { toast('That recipe is already in the list.'); return; }
  $('addSave').disabled = true;
  try {
    await saveData((d) => {
      if (d.recipes.some((r) => sameUrl(r.url, url))) return;
      d.recipes.push({
        id: newId(), url, title, titleSetByUser: Boolean(title), domain: domainOf(url),
        image: '', featured: true, status: 'pending', added: new Date().toISOString()
      });
    }, `Add recipe: ${title || domainOf(url)}`);
    $('addUrl').value = '';
    $('addTitle').value = '';
    show('browse');
    toast('Added. The photo and name appear in about a minute.');
    setTimeout(loadData, 60000);
    setTimeout(loadData, 150000);
  } catch (e) { toast(errorText(e)); }
  $('addSave').disabled = false;
}

function handleShare() {
  const p = new URLSearchParams(location.search);
  if (!p.has('text') && !p.has('url') && !p.has('title')) return false;
  const url = extractUrl(p.get('url'), p.get('text'), p.get('title'));
  const sharedTitle = (p.get('title') || '').trim();
  history.replaceState(null, '', location.pathname);
  $('addUrl').value = url;
  $('addTitle').value = sharedTitle && !/^https?:/i.test(sharedTitle) ? sharedTitle : '';
  show('add');
  return true;
}

/* ---------- Settings ---------- */
function fillSettings() {
  const s = state.data.settings;
  $('sInterval').value = s.intervalSec;
  $('sIdle').value = s.idleMin;
  $('sScale').value = s.fontScale;
  $('sScaleOut').textContent = `${Math.round(s.fontScale * 100)}%`;
  $('sNightStart').value = s.nightStart;
  $('sNightEnd').value = s.nightEnd;
  $('sAppName').value = s.appName;
  $('sAppLink').value = s.appLink;
  const info = repoInfo();
  $('sToken').value = device.token || '';
  $('sOwner').value = info.owner;
  $('sRepo').value = info.repo;
  $('sBranch').value = info.branch;
  $('saveDisplay').disabled = !canEdit();
}

async function saveDisplay() {
  const num = (id, min, max, fallback) => { const v = Number($(id).value); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback; };
  const next = {
    intervalSec: num('sInterval', 2, 600, DEFAULTS.intervalSec),
    idleMin: num('sIdle', 1, 720, DEFAULTS.idleMin),
    fontScale: num('sScale', 0.8, 1.8, 1),
    nightStart: $('sNightStart').value || DEFAULTS.nightStart,
    nightEnd: $('sNightEnd').value || DEFAULTS.nightEnd,
    appName: $('sAppName').value.trim(),
    appLink: $('sAppLink').value.trim() || DEFAULTS.appLink
  };
  try {
    await saveData((d) => { d.settings = { ...d.settings, ...next }; }, 'Update display settings');
    toast('Display settings saved.');
  } catch (e) { toast(errorText(e)); }
}

async function saveDevice() {
  device = {
    token: $('sToken').value.trim(),
    owner: $('sOwner').value.trim(),
    repo: $('sRepo').value.trim(),
    branch: $('sBranch').value.trim() || 'main'
  };
  store.set('kr.device', device);
  if (!device.token) { toast('Saved without a key. This device can view only.'); updateNotice(); return; }
  try {
    const { data } = await ghReadData();
    setData(data);
    state.offline = false;
    toast('Connected. This device can now change recipes.');
  } catch (e) { toast(errorText(e)); }
  fillSettings();
  updateNotice();
}

function backup() {
  const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `recipes-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function restore(file) {
  if (!canEdit()) { toast('Enter the GitHub access key first.'); return; }
  try {
    const incoming = normalize(JSON.parse(await file.text()));
    if (!confirm(`Replace the current list with ${incoming.recipes.length} recipes from this backup?`)) return;
    await saveData((d) => { d.settings = incoming.settings; d.recipes = incoming.recipes; }, 'Restore from backup');
    toast('Backup restored.');
  } catch (e) { toast(e instanceof SyntaxError ? 'That file isn’t a recipe backup.' : errorText(e)); }
}

/* ---------- Recipe app button ---------- */
function openRecipeApp() {
  const link = state.data.settings.appLink || DEFAULTS.appLink;
  location.assign(link);
}

/* ---------- Messages ---------- */
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 5000);
}

function errorText(e) {
  if (e && e.status === 401) return 'The GitHub access key was rejected. Check it in Settings.';
  if (e && e.status === 403) return 'The access key can’t change this repository. It needs Contents read and write.';
  if (e && e.status === 404) return 'Repository or recipes.json not found. Check the account and repository in Settings.';
  if (!navigator.onLine) return 'No connection. Try again when online.';
  return 'Couldn’t save. Try again in a moment.';
}

/* ---------- Wiring ---------- */
function wire() {
  // Gallery: tap the photo or caption to open that recipe
  $('gallery').addEventListener('click', (e) => {
    if (e.target.closest('#toBrowse')) return;
    const r = state.data.recipes.find((x) => x.id === currentSlideId);
    if (r) openRecipe(r); else show('browse');
  });
  $('toBrowse').addEventListener('click', () => show('browse'));

  $('btnAdd').addEventListener('click', () => show('add'));
  $('btnSettings').addEventListener('click', () => show('settings'));
  $('btnGallery').addEventListener('click', () => show('gallery'));
  $('btnApp').addEventListener('click', openRecipeApp);
  document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go)));
  $('search').addEventListener('input', renderList);

  $('addSave').addEventListener('click', addRecipe);
  $('addUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') addRecipe(); });

  $('sScale').addEventListener('input', () => {
    $('sScaleOut').textContent = `${Math.round(Number($('sScale').value) * 100)}%`;
    document.documentElement.style.setProperty('--scale', $('sScale').value);
  });
  $('saveDisplay').addEventListener('click', saveDisplay);
  $('saveDevice').addEventListener('click', saveDevice);
  $('clearDevice').addEventListener('click', () => {
    device = { ...device, token: '' };
    store.set('kr.device', device);
    fillSettings();
    updateNotice();
    toast('Key removed from this device.');
  });
  $('backup').addEventListener('click', backup);
  $('restore').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); });

  $('mClose').addEventListener('click', () => $('menu').close());
  $('mOpen').addEventListener('click', () => { const r = menuRecipe(); $('menu').close(); openRecipe(r); });
  $('mSaveName').addEventListener('click', () => {
    const name = $('menuName').value.trim();
    menuAction((x) => { x.title = name; x.titleSetByUser = Boolean(name); }, 'Rename recipe', 'Name saved.');
  });
  $('mNextPhoto').addEventListener('click', () => menuAction((x) => {
    const n = (x.candidates || []).length;
    x.photoIndex = n ? ((x.photoIndex || 0) + 1) % n : 0;
    x.customImage = false;
    x.status = 'pending';
  }, 'Try another photo', 'The new photo appears in about a minute.'));
  $('mOwnPhoto').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    const r = menuRecipe();
    if (!file || !r) return;
    try {
      toast('Uploading photo…');
      const bytes = await resizeToJpeg(file);
      const path = `img/${r.id}-own-${Date.now()}.jpg`;
      await ghWrite(path, b64FromBytes(bytes), `Add own photo: ${r.title || r.domain}`);
      await menuAction((x) => { x.image = path; x.customImage = true; x.status = 'ok'; }, 'Use own photo', 'Photo saved. It may take a minute to appear.');
    } catch (err) { toast(errorText(err)); }
  });
  $('mDelete').addEventListener('click', () => {
    const r = menuRecipe();
    if (!r || !confirm(`Delete “${r.title || r.domain}”?`)) return;
    menuAction((x, d) => { d.recipes = d.recipes.filter((y) => y.id !== x.id); }, 'Delete recipe', 'Recipe deleted.');
  });

  // Idle: return to the screensaver after the set number of minutes without a touch
  const touched = () => { state.lastTouch = Date.now(); };
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, touched, { passive: true }));
  setInterval(() => {
    const idleMs = Math.max(1, Number(state.data.settings.idleMin) || DEFAULTS.idleMin) * 60000;
    if (state.screen !== 'gallery' && Date.now() - state.lastTouch > idleMs) {
      if ($('menu').open) $('menu').close();
      show('gallery');
    }
  }, 15000);

  // Clock and night look
  tickClock();
  setInterval(() => { tickClock(); updateNight(); }, 15000);

  // Refresh when the page comes back into view (e.g., returning from a recipe site)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadData(); });
  window.addEventListener('online', loadData);
}

/* ---------- Start ---------- */
(function start() {
  wire();
  const cached = store.get('kr.cache', null);
  if (cached) setData(cached);
  else applySettings();
  if (!handleShare()) show('gallery');
  loadData();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
