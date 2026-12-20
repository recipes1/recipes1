// Runs in GitHub Actions. For each recipe marked "pending", reads the recipe page,
// picks its social-share photo, fills in the name and site, and saves the photo in img/.
import { readFile, writeFile, readdir, unlink, mkdir } from 'node:fs/promises';

const DATA = 'recipes.json';
const IMG_DIR = 'img';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-P620) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };
const decode = (s) => String(s || '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&([a-z0-9#]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
  .replace(/\s+/g, ' ')
  .trim();

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? '';
  }
  return out;
}

export function parsePage(html, pageUrl) {
  const meta = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content != null && !(key in meta)) meta[key] = decode(a.content);
  }

  // Recipe structured data (schema.org JSON-LD)
  const recipes = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const type = node['@type'];
    if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) recipes.push(node);
    if (node['@graph']) walk(node['@graph']);
  };
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* ignore malformed blocks */ }
  }
  const recipe = recipes[0] || null;

  const ldImages = [];
  const addLd = (img) => {
    if (!img) return;
    if (typeof img === 'string') ldImages.push(img);
    else if (Array.isArray(img)) img.forEach(addLd);
    else if (typeof img === 'object') addLd(img.url || img.contentUrl);
  };
  if (recipe) addLd(recipe.image);

  const abs = (u) => { try { return new URL(decode(u), pageUrl).href; } catch { return null; } };
  const candidates = [];
  for (const u of [meta['og:image:secure_url'] || meta['og:image'], meta['twitter:image'] || meta['twitter:image:src'], ...ldImages]) {
    const a = u && abs(u);
    if (a && /^https?:/i.test(a) && !candidates.includes(a)) candidates.push(a);
  }

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = decode(recipe?.name) || meta['og:title'] || meta['twitter:title'] || decode(titleTag?.[1]) || '';
  return { title, candidates, siteName: meta['og:site_name'] || '' };
}

const domainOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

async function fetchWithTimeout(url, options = {}, ms = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { ...options, signal: ctrl.signal, redirect: 'follow' }); }
  finally { clearTimeout(t); }
}

function extFor(contentType, url) {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('avif')) return 'avif';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';
  const m = /\.(jpe?g|png|webp|gif|avif)(?:$|\?)/i.exec(url);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

async function downloadImage(url, id, referer) {
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': UA, Referer: referer, Accept: 'image/*' } });
  if (!res.ok) throw new Error(`image HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (type && !type.startsWith('image/')) throw new Error(`not an image (${type})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000) throw new Error('image too small');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('image too large');
  const path = `${IMG_DIR}/${id}-${Date.now().toString(36)}.${extFor(type, url)}`;
  await writeFile(path, buf);
  return path;
}

async function enrich(r) {
  const res = await fetchWithTimeout(r.url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' } });
  if (!res.ok) throw new Error(`page HTTP ${res.status}`);
  const finalUrl = res.url || r.url;
  const page = parsePage(await res.text(), finalUrl);

  if (!r.titleSetByUser && page.title) r.title = page.title;
  r.domain = domainOf(finalUrl) || domainOf(r.url);
  if (page.candidates.length) r.candidates = page.candidates;

  const list = r.candidates || [];
  const start = Math.min(Math.max(0, r.photoIndex || 0), Math.max(0, list.length - 1));
  // Try the chosen photo first, then the others, so one blocked image doesn't leave a blank.
  for (let i = 0; i < list.length; i++) {
    const idx = (start + i) % list.length;
    try {
      r.image = await downloadImage(list[idx], r.id, finalUrl);
      r.photoIndex = idx;
      return;
    } catch (e) {
      console.log(`  photo ${idx + 1} failed: ${e.message}`);
    }
  }
  if (!r.image) throw new Error('no usable photo on the page');
}

async function main() {
  await mkdir(IMG_DIR, { recursive: true }); // web uploads can drop the empty img folder
  const data = JSON.parse(await readFile(DATA, 'utf8'));
  const recipes = Array.isArray(data.recipes) ? data.recipes : [];
  let changed = false;

  for (const r of recipes) {
    if (r.status !== 'pending' || r.customImage) continue;
    console.log(`Reading ${r.url}`);
    const previous = r.image;
    try {
      r.image = '';
      await enrich(r);
      r.status = 'ok';
      delete r.error;
      if (previous && previous.startsWith(IMG_DIR + '/') && previous !== r.image) { await unlink(previous).catch(() => {}); }
    } catch (e) {
      console.log(`  failed: ${e.message}`);
      if (!r.image) r.image = previous || '';
      r.status = r.image ? 'ok' : 'failed';
      r.error = e.message;
      if (!r.domain) r.domain = domainOf(r.url);
    }
    changed = true;
  }

  // Remove photos of recipes that were deleted (file names start with the recipe id)
  const ids = new Set(recipes.map((r) => r.id));
  for (const f of await readdir(IMG_DIR)) {
    if (f.startsWith('.')) continue;
    if (!ids.has(f.split('-')[0])) { await unlink(`${IMG_DIR}/${f}`); console.log(`Removed ${f}`); changed = true; }
  }

  if (changed) await writeFile(DATA, JSON.stringify(data, null, 2) + '\n');
  console.log(changed ? 'Recipe list updated.' : 'Nothing to update.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
