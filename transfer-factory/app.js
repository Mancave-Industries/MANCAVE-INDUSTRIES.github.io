/* MCI Transfer Factory
 * Finds genuine images (Wikimedia Commons; optionally English Wikipedia's
 * non-free lead images), treats them for image transfer and exports one A4 PDF
 * plus a separate source/licence register.
 *
 * The browser fetches Wikimedia directly (it sends CORS headers). If that fails,
 * requests go through the server-side proxy below, when one is configured.
 */
'use strict';

// Server-side retrieval fallback (Cloudflare Worker in /workers/transfer-factory-proxy).
// Leave empty to fetch directly only. Override for testing with ?proxy=https://...
const PROXY = (new URLSearchParams(location.search).get('proxy') || window.MCI_TF_PROXY || '').replace(/\/$/, '');
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const ENWIKI = 'https://en.wikipedia.org/w/api.php';
const CONCURRENCY = 2;
const MAX_PER_SUBJECT = 8;

const $ = id => document.getElementById(id);
const entries = [];            // pages in the pack, in order
const subjectsState = new Map(); // subject key -> {candidates, used:Set}
let busy = false, stopFlag = false, serial = 0, renderChain = Promise.resolve(), rateStrikes = 0;

class UserError extends Error {}
class RateLimitError extends UserError {}
const RATE_MSG = 'Wikimedia is refusing requests from this connection (too many requests). This usually happens with iCloud Private Relay or a VPN. In Safari, tap aA › Show IP Address (or turn off Private Relay or the VPN), or switch between Wi-Fi and mobile data, then tap Build again. Pages already found are kept.';
const wait = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const strip = s => { const d = document.createElement('div'); d.innerHTML = s || ''; return d.textContent.replace(/\s+/g, ' ').trim(); };

/* ---------- UI helpers ---------- */
function status(s, cls) { $('status').textContent = s; $('status').className = cls || ''; }
function log(s, cls = '') {
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = s;
  $('log').prepend(line);
  while ($('log').childNodes.length > 400) $('log').lastChild.remove();
}
function settings() {
  const dpi = +$('dpi').value;
  const W = Math.round(8.2677 * dpi), H = Math.round(11.6929 * dpi);
  return { style: $('style').value, orient: $('orient').value, fit: $('fit').value, policy: $('license').value, dpi, W, H, M: Math.round(dpi * 0.236) /* 6 mm */ };
}
function count() {
  const sel = entries.filter(e => e.selected && e.page);
  $('count').textContent = `${sel.length} page${sel.length === 1 ? '' : 's'} selected · ${entries.length} in pack`;
  $('pdf').disabled = busy || !sel.length || !$('review').checked;
  $('csv').disabled = !entries.length;
  $('exportbar').hidden = !entries.length;
  $('dropoff').disabled = busy || !entries.some(e => !e.selected);
}
function setBusy(v) {
  busy = v;
  for (const id of ['start', 'reset', 'apply', 'upload', 'category', 'size', 'custom']) $(id).disabled = v;
  $('stop').disabled = !v;
  count();
}

/* ---------- Subject lists ---------- */
const CAT = window.MCI_CATALOG;
$('category').add(new Option('Mixed collection', 'Mixed collection'));
Object.keys(CAT).forEach(k => $('category').add(new Option(k, k)));

function parseLine(line, cat) {
  const text = /^TEXT:/i.test(line);
  let name = line.replace(/^TEXT:\s*/i, '').trim(), category = cat || 'Custom';
  if (!cat && !text && /\s+(film )?poster$/i.test(name)) { name = name.replace(/\s+(film )?poster$/i, ''); category = 'Film posters'; }
  return { name, text, masthead: text && cat === 'Newspapers', category };
}
function subjectList() {
  const custom = $('custom').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (custom.length) return custom.map(l => parseLine(l, null));
  const c = $('category').value;
  if (c !== 'Mixed collection') return CAT[c].items.map(l => parseLine(l, c));
  const keys = Object.keys(CAT), out = [], max = Math.max(...keys.map(k => CAT[k].items.length));
  for (let i = 0; i < max; i++) for (const k of keys) if (CAT[k].items[i]) out.push(parseLine(CAT[k].items[i], k));
  return out;
}

/* ---------- Network with retries, clear errors and proxy fallback ---------- */
function viaProxy(url, kind) { return `${PROXY}/${kind}?u=${encodeURIComponent(url)}`; }

async function robustFetch(url, label, kind) {
  let lastErr, direct = true;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (stopFlag && kind === 'api') throw new UserError('Stopped');
    const target = direct ? url : viaProxy(url, kind);
    let r;
    try {
      r = await fetch(target, { signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined, credentials: 'omit' });
    } catch (e) {
      if (!navigator.onLine) throw new UserError('This device is offline. Reconnect and tap Build again: pages found so far are kept.');
      lastErr = e.name === 'TimeoutError' ? `${label} took longer than 30 s to answer` : `${label} could not be reached (network error or content blocker)`;
      if (direct && PROXY) { direct = false; log(`${lastErr}; retrying via MCI server`, 'warn'); continue; }
      await wait(1000 * (attempt + 1));
      continue;
    }
    if (r.status === 429 && ++rateStrikes >= 6) throw new RateLimitError(RATE_MSG);
    if (r.status === 429 || r.status >= 500) {
      const s = Math.min(15, +r.headers.get('retry-after') || 2 ** attempt * 2);
      lastErr = `${label} is busy (HTTP ${r.status})`;
      log(`${lastErr}; waiting ${s}s before retrying`, 'warn');
      await wait(s * 1000);
      continue;
    }
    if ((r.status === 403 || r.status === 0) && direct && PROXY) { direct = false; log(`${label} refused the browser (HTTP ${r.status}); retrying via MCI server`, 'warn'); continue; }
    if (!r.ok) throw new UserError(`${label} returned HTTP ${r.status}`);
    if (kind === 'api') rateStrikes = 0;
    return r;
  }
  throw new UserError(`${lastErr || label + ' failed'}. Gave up after 5 attempts. Try a smaller batch, or try again in a minute.`);
}
async function api(base, params, label) {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params });
  const r = await robustFetch(`${base}?${q}`, label, 'api');
  const data = await r.json();
  if (data.error) throw new UserError(`${label} error: ${data.error.info || data.error.code}`);
  return data;
}

/* ---------- Licence classification ---------- */
function classify(lic, nonfreeFlag) {
  const l = lic || '';
  if (nonfreeFlag || /fair use|non-free|copyrighted/i.test(l)) return 'nf';
  if (/public domain|^pd\b|^pd-|cc0|no restrictions/i.test(l)) return 'pd';
  if (/^cc[ -]by(-sa)?([ -]\d|$)|^attribution\b|gfdl/i.test(l)) return 'cc';
  return 'other';
}
const LIC_LABEL = { pd: 'Public domain', cc: 'Attribution', nf: 'Non-free', other: 'Check licence', own: 'Your file', text: 'MCI typography' };
function allowed(cls, policy) {
  if (policy === 'all') return true;
  if (policy === 'pd') return cls === 'pd';
  return cls === 'pd' || cls === 'cc';
}

/* ---------- Image retrieval ----------
 * 1. Find the subject's English Wikipedia article. Its main image is the real
 *    poster / logo / car / band / person (pilicense=any keeps non-free posters).
 * 2. Only if more pages are needed: that subject's Wikimedia Commons category
 *    (every file in it is of that subject), then a quoted Commons search.
 * Newspapers are file-based: Commons search for genuine front pages.
 */
const MODES = {
  'Film posters': { kind: 'film' },
  'Bands': { kind: 'article', hint: ' band' },
  'Brands': { kind: 'article', hint: ' company', extraQ: ' logo' },
  'Iconic cars': { kind: 'article', hint: ' car' },
  'People': { kind: 'article', hint: '' },
  'Newspapers': { kind: 'files' },
  'Custom': { kind: 'article', hint: '' }
};
const IIP = { prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Credit|NonFree|DateTimeOriginal' };
const thumbW = s => String(s.W <= 1280 ? 1280 : 1920); // Wikimedia only serves standard thumbnail widths
const modeOf = sub => MODES[sub.category] || MODES.Custom;
const hasProp = (p, k) => !!p.pageprops && Object.prototype.hasOwnProperty.call(p.pageprops, k);

function toCand(p, source) {
  const i = p.imageinfo?.[0];
  if (!i || !/^image\//.test(i.mime) || !i.thumburl) return null;
  if (Math.max(i.width, i.height) < 300) return null;
  const local = /\/wikipedia\/en\//.test(i.url), m = i.extmetadata || {};
  const license = strip(m.LicenseShortName?.value) || (local ? 'Non-free (see file page)' : 'See file page');
  return { source, title: p.title.replace(/^File:/, ''), src: i.thumburl, page: i.descriptionurl, license, licenseUrl: m.LicenseUrl?.value || '',
    cls: classify(license, m.NonFree?.value === 'true' || (local && !m.LicenseShortName)), creator: strip(m.Artist?.value), credit: strip(m.Credit?.value),
    date: strip(m.DateTimeOriginal?.value), width: i.width, height: i.height };
}
async function findArticle(sub) {
  const m = modeOf(sub), name = sub.name, y = name.match(/^(.*?)\s+((?:18|19|20)\d\d)$/);
  const tries = m.kind === 'film' ? (y ? [`${y[1]} (${y[2]} film)`, `${y[1]} (film)`, y[1]] : [`${name} (film)`, name]) : [name];
  const common = { prop: 'pageimages|pageprops', piprop: 'name', pilicense: 'any', ppprop: 'disambiguation', redirects: '1' };
  const d = await api(ENWIKI, { action: 'query', titles: tries.join('|'), ...common }, 'Wikipedia');
  const resolve = t => { for (const n of d.query?.normalized || []) if (n.from === t) t = n.to; for (const r of d.query?.redirects || []) if (r.from === t) t = r.to; return t; };
  const pages = d.query?.pages || [];
  for (const t of tries) {
    const p = pages.find(p => p.title === resolve(t));
    if (p && !p.missing && !p.invalid && !hasProp(p, 'disambiguation') && p.pageimage) return p;
  }
  const q = m.kind === 'film' ? (y ? `${y[1]} ${y[2]} film` : `${name} film`) : name + (m.hint || '');
  const s = await api(ENWIKI, { action: 'query', generator: 'search', gsrsearch: q, gsrlimit: '5', ...common }, 'Wikipedia');
  return (s.query?.pages || []).sort((a, b) => a.index - b.index).find(p => !hasProp(p, 'disambiguation') && p.pageimage) || null;
}
async function leadImage(art, s) {
  const d = await api(ENWIKI, { action: 'query', titles: 'File:' + art.pageimage, ...IIP, iiurlwidth: thumbW(s) }, 'Wikipedia');
  return (d.query?.pages || []).map(p => toCand(p, `Wikipedia: main image of “${art.title}”`)).filter(Boolean);
}
async function commonsCategory(cat, s) {
  const d = await api(COMMONS, { action: 'query', generator: 'categorymembers', gcmtitle: 'Category:' + cat, gcmtype: 'file', gcmlimit: '40', ...IIP, iiurlwidth: thumbW(s) }, 'Wikimedia Commons');
  return (d.query?.pages || []).map(p => toCand(p, `Wikimedia Commons: category “${cat}”`)).filter(Boolean);
}
async function commonsSearch(q, s) {
  const d = await api(COMMONS, { action: 'query', generator: 'search', gsrsearch: q, gsrnamespace: '6', gsrlimit: '20', ...IIP, iiurlwidth: thumbW(s) }, 'Wikimedia Commons');
  return (d.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99)).map(p => toCand(p, 'Wikimedia Commons search')).filter(Boolean);
}
const stateKey = (sub, s) => [sub.category, sub.name, s.policy, s.W].join('|');
function addCands(st, list, s) {
  for (const c of list) {
    if (st.candidates.some(x => x.src === c.src)) continue;
    if (!allowed(c.cls, s.policy)) { st.excluded++; continue; }
    st.candidates.push(c);
  }
}
const usedSrc = src => entries.some(e => e.cand?.src === src);
function takeNext(st) {
  while (st.next < st.candidates.length) { const c = st.candidates[st.next++]; if (!usedSrc(c.src)) return c; }
  return null;
}
async function candidatesFor(sub, s) {
  const key = stateKey(sub, s);
  if (subjectsState.has(key)) return subjectsState.get(key);
  const st = { sub, candidates: [], excluded: 0, next: 0, extrasDone: false, article: null };
  const m = modeOf(sub);
  if (m.kind === 'files') { addCands(st, await commonsSearch(sub.name, s), s); st.extrasDone = true; }
  else {
    st.article = await findArticle(sub);
    if (st.article) addCands(st, await leadImage(st.article, s), s);
    else { addCands(st, await commonsSearch(sub.name + (m.extraQ || ''), s), s); st.extrasDone = true; st.noArticle = true; }
  }
  subjectsState.set(key, st);
  return st;
}
async function ensureExtras(st, s) {
  if (st.extrasDone) return;
  st.extrasDone = true;
  const m = modeOf(st.sub), t = st.article.title;
  if (m.kind === 'film') {
    const list = await commonsSearch(`"${t.replace(/ \(.*\)$/, '')}" poster`, s);
    addCands(st, list.filter(c => /poster|affiche|plakat|lobby card/i.test(c.title)), s);
    return;
  }
  const before = st.candidates.length;
  try { addCands(st, await commonsCategory(t, s), s); } catch (e) { log(`${st.sub.name}: Commons category unavailable (${e.message})`, 'warn'); }
  if (st.candidates.length - before < 4) addCands(st, await commonsSearch(`"${t.replace(/ \(.*\)$/, '')}"${m.extraQ || ''}`, s), s);
}

/* ---------- Image loading ---------- */
async function decode(blob) {
  if (window.createImageBitmap) { try { return await createImageBitmap(blob); } catch (_) { /* fall through, e.g. SVG */ } }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new UserError('The downloaded file is not a readable image')); im.src = url; });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function loadSource(e) {
  if (e.file) return decode(e.file);
  const r = await robustFetch(e.cand.src, 'Image download', 'image');
  const blob = await r.blob();
  if (!blob.type.startsWith('image/')) throw new UserError(`Image download returned ${blob.type || 'unknown data'} instead of an image`);
  return decode(blob);
}

/* ---------- Treatments ---------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function boxBlur(src, w, h, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0; const o = y * w;
    for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[o + x] = acc / n; acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = acc / n; acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
  return out;
}
function levels(L, mask) { // stretch 1st-99th percentile of the image area to 0-255
  const hist = new Uint32Array(256); let n = 0;
  for (let i = 0; i < L.length; i++) if (mask[i]) { hist[L[i] | 0]++; n++; }
  if (!n) return;
  let lo = 0, hi = 255, c = 0;
  while (lo < 255 && (c += hist[lo]) < n * 0.01) lo++;
  c = 0; while (hi > 0 && (c += hist[hi]) < n * 0.01) hi--;
  if (hi - lo < 10) return;
  const k = 255 / (hi - lo);
  for (let i = 0; i < L.length; i++) L[i] = Math.max(0, Math.min(255, (L[i] - lo) * k));
}
function otsu(L, mask) {
  const hist = new Float64Array(256); let n = 0;
  for (let i = 0; i < L.length; i++) if (mask[i]) { hist[Math.max(0, Math.min(255, L[i] | 0))]++; n++; }
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
    sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  return Math.max(60, Math.min(200, thr));
}
function valueNoise(w, h, cell, rand) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2, g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cell, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx), o = iy * gw + ix;
      const a = g[o] + (g[o + 1] - g[o]) * sx, b = g[o + gw] + (g[o + gw + 1] - g[o + gw]) * sx;
      out[y * w + x] = a + (b - a) * sy;
    }
  }
  return out;
}
function treat(img, mode, seed, isText) {
  const { data: d, width: w, height: h } = img, N = w * h;
  if (mode === 'original') return;
  let L = new Float32Array(N); const mask = new Uint8Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
    mask[i] = d[p] < 250 || d[p + 1] < 250 || d[p + 2] < 250 ? 1 : 0;
  }
  if (!isText) levels(L, mask);
  const rand = rng(seed);
  const unit = Math.max(1, Math.round(w / 300));
  let out;
  if (mode === 'gray') out = L;
  else if (mode === 'contrast') { out = L.map(v => Math.max(0, Math.min(255, (v - 128) * 1.8 + 128))); }
  else if (mode === 'threshold') { const t = otsu(L, mask); out = L.map(v => v < t ? 0 : 255); }
  else if (mode === 'stencil') {
    const b = boxBlur(boxBlur(L, w, h, unit * 2), w, h, unit * 2), t = otsu(b, mask);
    out = b.map(v => v < t ? 0 : 255);
  } else if (mode === 'distressed') {
    const c = L.map(v => Math.max(0, Math.min(255, (v - 128) * 1.6 + 128))), t = otsu(c, mask);
    const wear = valueNoise(w, h, unit * 22, rand), grit = valueNoise(w, h, unit * 3, rand);
    out = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let v = c[i] < t ? 0 : 255;
      if (v === 0 && (wear[i] > 0.74 && grit[i] > 0.45 || grit[i] > 0.93 || rand() < 0.012)) v = 255;
      else if (v === 255 && mask[i] && rand() < 0.0015) v = 0;
      out[i] = v;
    }
    for (let k = 0; k < 40; k++) { // fine scratches
      let x = rand() * w, y = rand() * h; const ang = (rand() - 0.5) * 0.6 + (rand() < 0.5 ? 0 : Math.PI / 2), len = (0.05 + rand() * 0.25) * w;
      for (let s = 0; s < len; s++) { const xi = x | 0, yi = y | 0; if (xi >= 0 && yi >= 0 && xi < w && yi < h) out[yi * w + xi] = 255; x += Math.cos(ang); y += Math.sin(ang); }
    }
  } else if (mode === 'halftone') {
    const cell = unit * 7, r2 = Math.SQRT1_2, B = boxBlur(L, w, h, Math.round(cell / 2));
    out = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = (x + y) * r2, v = (x - y) * r2, cu = Math.floor(u / cell), cv = Math.floor(v / cell);
      const u0 = (cu + 0.5) * cell, v0 = (cv + 0.5) * cell;
      const x0 = Math.min(w - 1, Math.max(0, ((u0 + v0) * r2) | 0)), y0 = Math.min(h - 1, Math.max(0, ((u0 - v0) * r2) | 0));
      const dark = 1 - B[y0 * w + x0] / 255, rad = cell * 0.74 * Math.sqrt(Math.max(0, dark));
      out[y * w + x] = (u - u0) ** 2 + (v - v0) ** 2 < rad * rad ? 0 : 255;
    }
  }
  for (let i = 0, p = 0; i < N; i++, p += 4) { const v = out[i]; d[p] = d[p + 1] = d[p + 2] = v; }
}
function invertAndMirror(img, negative, mirror, rect) {
  const { data: d, width: w, height: h } = img;
  if (negative) {
    const x0 = Math.max(0, rect.x | 0), y0 = Math.max(0, rect.y | 0), x1 = Math.min(w, Math.ceil(rect.x + rect.w)), y1 = Math.min(h, Math.ceil(rect.y + rect.h));
    for (let y = y0; y < y1; y++) for (let x = x0, p = (y * w + x0) * 4; x < x1; x++, p += 4) { d[p] = 255 - d[p]; d[p + 1] = 255 - d[p + 1]; d[p + 2] = 255 - d[p + 2]; }
  }
  if (mirror) {
    const u = new Uint32Array(d.buffer, d.byteOffset, w * h);
    for (let y = 0; y < h; y++) { let a = y * w, b = a + w - 1; while (a < b) { const t = u[a]; u[a++] = u[b]; u[b--] = t; } }
  }
}

/* ---------- Page rendering ---------- */
const canvas = document.createElement('canvas');
const thumbCanvas = document.createElement('canvas');
function toBlob(c, type, q) { return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new UserError('This device ran out of memory while drawing the page. Try 150 dpi or a smaller batch.')), type, q)); }

function wrapText(g, text, maxW, fontFor, maxLines) {
  const words = text.toUpperCase().split(/\s+/);
  for (let lines = 1; lines <= Math.min(maxLines, words.length); lines++) {
    const per = Math.ceil(words.length / lines), out = [];
    for (let i = 0; i < words.length; i += per) out.push(words.slice(i, i + per).join(' '));
    if (out.length === lines || lines === words.length) return out;
  }
  return [text.toUpperCase()];
}
async function drawText(g, e, s) {
  const family = e.masthead ? '"UnifrakturMaguntia", Georgia, serif' : '"Anton", Impact, "Helvetica Neue", sans-serif';
  try { await document.fonts.load(`80px ${family}`); } catch (_) {}
  const aw = s.W - s.M * 4, ah = s.H - s.M * 4, words = e.name.split(/\s+/).length;
  const lines = e.masthead ? [e.name] : wrapText(g, e.name, aw, null, Math.max(1, Math.round(Math.sqrt(words * 1.6))));
  const lh = Math.min(s.H * 0.2, ah / lines.length);
  g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let y = s.H / 2 - (lh * (lines.length - 1)) / 2;
  for (const line of lines) {
    let size = lh * 0.92;
    do { g.font = `${e.masthead ? '400' : '400'} ${size}px ${family}`; if (g.measureText(line).width <= aw) break; size *= 0.95; } while (size > 12);
    g.fillText(e.masthead ? line : line, s.W / 2, y);
    y += lh;
  }
}
async function renderPage(e) {
  const s = settings();
  canvas.width = s.W; canvas.height = s.H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, s.W, s.H);
  const aw = s.W - s.M * 2, ah = s.H - s.M * 2;
  let rect = { x: 0, y: 0, w: aw, h: ah }; // area to invert for "negative", relative to the content region
  if (e.text) await drawText(g, e, s);
  else {
    const im = await loadSource(e);
    const iw = im.width, ih = im.height;
    const k = (s.fit === 'cover' ? Math.max : Math.min)(aw / iw, ah / ih), dw = iw * k, dh = ih * k;
    g.save(); g.beginPath(); g.rect(s.M, s.M, aw, ah); g.clip();
    g.drawImage(im, (s.W - dw) / 2, (s.H - dh) / 2, dw, dh); g.restore();
    rect = { x: (aw - dw) / 2, y: (ah - dh) / 2, w: dw, h: dh };
    if (im.close) im.close();
  }
  const region = g.getImageData(s.M, s.M, aw, ah);
  treat(region, s.style, e.id * 7919 + 13, e.text);
  invertAndMirror(region, s.orient.includes('negative'), s.orient.includes('mirror'), rect);
  g.putImageData(region, s.M, s.M);
  const page = await toBlob(canvas, 'image/jpeg', 0.85);
  thumbCanvas.width = 240; thumbCanvas.height = Math.round(240 * s.H / s.W);
  thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumb = await toBlob(thumbCanvas, 'image/jpeg', 0.75);
  canvas.width = canvas.height = 1; // release memory (iOS canvas budget)
  if (e.thumbUrl) URL.revokeObjectURL(e.thumbUrl);
  if (e.pageUrl) { URL.revokeObjectURL(e.pageUrl); e.pageUrl = null; }
  e.page = page; e.thumbUrl = URL.createObjectURL(thumb);
  e.pw = s.W; e.ph = s.H; e.treatment = `${s.style}, ${s.orient}, ${s.fit}, ${s.dpi} dpi`;
}
function render(e) { const p = renderChain.then(() => renderPage(e)); renderChain = p.catch(() => {}); return p; }

/* ---------- Cards ---------- */
function badge(e) {
  const cls = e.text ? 'own' : e.file ? 'own' : e.cand?.cls;
  return `<span class="badge ${cls}">${esc(e.text ? LIC_LABEL.text : e.file ? LIC_LABEL.own : LIC_LABEL[cls])}</span>`;
}
function draw(e) {
  let el = document.getElementById('c' + e.id);
  if (!el) { el = document.createElement('article'); el.className = 'card'; el.id = 'c' + e.id; el.dataset.id = e.id; $('cards').append(el); }
  el.classList.toggle('off', !e.selected);
  const c = e.cand, st = e.stateKey && subjectsState.get(e.stateKey);
  const more = st && (!st.extrasDone || st.candidates.slice(st.next).some(c => !usedSrc(c.src)));
  el.innerHTML = `
    ${e.thumbUrl ? `<button class="thumb" data-act="view" aria-label="Enlarge ${esc(e.name)}"><img alt="" src="${e.thumbUrl}"></button>` : `<p class="err">${esc(e.error || 'Not rendered')}</p>`}
    <h3>${esc(e.name)}</h3>
    <p>${badge(e)} ${c ? esc(c.license) : ''}</p>
    ${c ? `<p>${esc(c.title)}${c.creator ? ' · ' + esc(c.creator) : ''}</p>` : ''}
    ${c?.page ? `<p><a href="${esc(c.page)}" target="_blank" rel="noopener">Source page ↗</a></p>` : ''}
    ${e.error && e.thumbUrl ? `<p class="err">${esc(e.error)}</p>` : ''}
    <label class="check"><input type="checkbox" data-act="toggle" ${e.selected ? 'checked' : ''} ${e.page ? '' : 'disabled'}><span>Include</span></label>
    <div class="acts">${more ? '<button class="secondary" data-act="next">Next image</button>' : ''}<button class="danger" data-act="remove">Remove</button></div>`;
}
function removeEntry(e) {
  const i = entries.indexOf(e); if (i >= 0) entries.splice(i, 1);
  if (e.thumbUrl) URL.revokeObjectURL(e.thumbUrl); if (e.pageUrl) URL.revokeObjectURL(e.pageUrl);
  document.getElementById('c' + e.id)?.remove();
  $('review').checked = false; count();
}
$('cards').addEventListener('click', async ev => {
  const btn = ev.target.closest('[data-act]'); if (!btn) return;
  const e = entries.find(x => x.id === +btn.closest('.card').dataset.id); if (!e) return;
  const act = btn.dataset.act;
  if (act === 'toggle') { e.selected = btn.checked; $('review').checked = false; draw(e); count(); }
  else if (act === 'remove') removeEntry(e);
  else if (act === 'view') {
    if (!e.pageUrl) e.pageUrl = URL.createObjectURL(e.page);
    $('viewer').querySelector('img').src = e.pageUrl; $('vtitle').textContent = e.name;
    $('viewer').showModal ? $('viewer').showModal() : window.open(e.pageUrl);
  } else if (act === 'next') {
    const st = subjectsState.get(e.stateKey); if (!st) return;
    btn.disabled = true; btn.textContent = 'Finding…';
    const prev = e.cand;
    try {
      for (;;) {
        let c = takeNext(st);
        if (!c && !st.extrasDone) { await ensureExtras(st, settings()); c = takeNext(st); }
        if (!c) { status(`No more genuine images found for ${e.name}.`, 'warn'); break; }
        e.cand = c;
        try { await render(e); e.error = null; e.selected = true; break; }
        catch (err) { log(`${e.name}: ${err.message}; trying another`, 'warn'); e.cand = prev; }
      }
    } catch (err) { status(`${e.name}: ${err.message}`, 'err'); }
    $('review').checked = false; draw(e); count();
  }
});
$('vclose').onclick = () => $('viewer').close();
$('viewer').addEventListener('click', ev => { if (ev.target === $('viewer')) $('viewer').close(); });

/* ---------- Batch ---------- */
async function addPage(fields) {
  const e = { id: ++serial, selected: false, retrieved: new Date().toISOString(), ...fields };
  try { await render(e); e.selected = true; }
  catch (err) { e.error = err.message; throw err; }
  entries.push(e); draw(e); count();
  return e;
}
async function runBatch() {
  stopFlag = false; rateStrikes = 0; setBusy(true); $('review').checked = false; $('log').textContent = '';
  const s = settings(), target = +$('size').value, subs = subjectList();
  const have = new Set(entries.map(e => e.category + '|' + e.name));
  const todo = subs.filter(x => !have.has(x.category + '|' + x.name));
  if (!todo.length) { status('Everything in this list is already in your pack. Tap “Clear pack” to start again.', 'warn'); setBusy(false); return; }
  const imageSubs = todo.filter(x => !x.text).length;
  // One image per subject when there are enough subjects; otherwise spread extra genuine photos across them.
  const perSubject = Math.min(MAX_PER_SUBJECT, Math.max(1, Math.ceil(Math.max(0, target - (todo.length - imageSubs)) / Math.max(1, imageSubs))));
  let made = 0, searched = 0, idx = 0, fatal = null; const misses = [];
  $('progress').max = target; $('progress').value = 0;
  const upd = cur => { $('progress').value = made; status(`${made} of ${target} pages ready · checked ${searched} of ${todo.length}${cur ? ' · now: ' + cur : ''}`); };
  async function fill(sub, st, want) {
    let got = 0;
    while (got < want && made < target && !stopFlag) {
      let cand = takeNext(st);
      if (!cand && !st.extrasDone) { await ensureExtras(st, s); cand = takeNext(st); }
      if (!cand) break;
      made++;
      try { await addPage({ name: sub.name, cand, stateKey: stateKey(sub, s), category: sub.category }); got++; }
      catch (err) { made--; log(`${sub.name}: skipped “${cand.title}”: ${err.message}`, 'warn'); if (/^This device/.test(err.message)) throw err; }
      upd(sub.name);
    }
    return got;
  }
  async function worker() {
    while (!stopFlag && made < target && idx < todo.length) {
      const sub = todo[idx++]; upd(sub.name);
      try {
        if (sub.text) { made++; try { await addPage({ name: sub.name, text: true, masthead: sub.masthead, category: sub.category }); } catch (e) { made--; throw e; } }
        else {
          const st = await candidatesFor(sub, s);
          const got = await fill(sub, st, perSubject);
          if (!got && !stopFlag && made < target) {
            const why = st.excluded ? `found ${st.excluded} image(s), but your licence setting excludes them` : st.noArticle ? 'no Wikipedia article or Wikimedia image found: check the spelling' : 'no usable image found';
            misses.push(sub.name); log(`✗ ${sub.name}: ${why}`, 'err');
          }
        }
      } catch (err) {
        if (err.message === 'Stopped') break;
        if (err instanceof RateLimitError || /offline|out of memory/.test(err.message)) { fatal = err.message; stopFlag = true; break; }
        misses.push(sub.name); log(`✗ ${sub.name}: ${err.message}`, 'err');
      }
      searched++; upd();
    }
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    // Still short? Add more genuine photos of the subjects already found, round-robin.
    let progressed = true;
    while (!stopFlag && made < target && progressed) {
      progressed = false;
      for (const sub of todo) {
        if (stopFlag || made >= target || sub.text) continue;
        const st = subjectsState.get(stateKey(sub, s));
        if (!st || (st.next >= st.candidates.length && st.extrasDone)) continue;
        try { if (await fill(sub, st, 1)) progressed = true; else if (!st.extrasDone || st.next < st.candidates.length) progressed = true; }
        catch (err) { if (err instanceof RateLimitError) { fatal = err.message; stopFlag = true; } else log(`${sub.name}: ${err.message}`, 'warn'); }
      }
    }
  } finally {
    setBusy(false); upd();
    if (fatal) status(`${made} pages kept. ${fatal}`, 'err');
    else if (stopFlag) status(`Stopped. ${made} pages kept.`, 'warn');
    else if (made < target) {
      const textOnly = todo.every(x => x.text);
      status(`${made} of ${target} pages: ` + (textOnly ? `this collection only has ${todo.length} designs.` : `there weren't enough genuine images for this list${s.policy !== 'all' ? ' with your licence setting (try “Any genuine image” under More options)' : ''}. Add more subjects or pick another collection.`) + (misses.length ? ` ${misses.length} subject(s) found nothing; see the list below.` : ''), 'warn');
    } else status(`Done: ${made} pages ready. Check them below, untick or remove any you don't want, then tick the box and export the PDF.`, 'ok');
  }
}
$('start').onclick = runBatch;
$('stop').onclick = () => { stopFlag = true; status('Stopping after the current downloads…'); };
$('reset').onclick = () => { [...entries].forEach(removeEntry); subjectsState.clear(); $('log').textContent = ''; status('Ready.'); $('progress').value = 0; };
$('dropoff').onclick = () => { entries.filter(e => !e.selected).forEach(removeEntry); };
$('review').onchange = count;

$('upload').onchange = async ev => {
  const files = [...ev.target.files]; if (!files.length) return;
  setBusy(true); $('review').checked = false;
  let ok = 0;
  $('progress').max = files.length; $('progress').value = 0;
  for (const f of files) {
    status(`Adding ${f.name}…`);
    try { await addPage({ name: f.name.replace(/\.[^.]+$/, ''), file: f, category: 'Own file', cand: { source: 'User-supplied file', title: f.name, license: 'User-supplied: verify rights', cls: 'own', page: '', src: '' } }); ok++; }
    catch (err) { log(`✗ ${f.name}: ${err.message}`, 'err'); }
    $('progress').value++;
  }
  ev.target.value = ''; setBusy(false); status(`${ok} of ${files.length} file(s) added.`, ok === files.length ? 'ok' : 'warn');
};
$('apply').onclick = async () => {
  setBusy(true); $('review').checked = false;
  $('progress').max = entries.length; $('progress').value = 0; let n = 0, failed = 0;
  for (const e of entries) {
    status(`Re-rendering ${++n}/${entries.length}: ${e.name}`);
    try { await render(e); e.error = null; } catch (err) { failed++; e.error = err.message; e.selected = false; log(`✗ ${e.name}: ${err.message}`, 'err'); }
    draw(e); $('progress').value = n;
  }
  setBusy(false); status(failed ? `Re-applied with ${failed} failure(s); see log.` : 'Treatment applied to every page.', failed ? 'warn' : 'ok');
};

/* ---------- PDF (streams page JPEGs as Blob parts: low memory on iPhone) ---------- */
function buildPDF(pages) {
  const enc = new TextEncoder(), parts = [], offs = [0]; let pos = 0;
  const push = v => { const a = typeof v === 'string' ? enc.encode(v) : v; parts.push(a); pos += a.size ?? a.length; };
  const obj = (n, body) => { offs[n] = pos; push(`${n} 0 obj\n${body}\nendobj\n`); };
  push('%PDF-1.4\n'); push(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const n0 = 3 + pages.length * 3;
  obj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((e, i) => {
    const n = 3 + i * 3;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    offs[n + 1] = pos;
    push(`${n + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${e.pw} /Height ${e.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${e.page.size} >>\nstream\n`);
    push(e.page); push('\nendstream\nendobj\n');
    const c = 'q\n595.276 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n';
    obj(n + 2, `<< /Length ${c.length} >>\nstream\n${c}endstream`);
  });
  const date = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  obj(n0, `<< /Title (MCI Transfer Pack - ${pages.length} pages) /Producer (MCI Transfer Factory) /CreationDate (D:${date}Z) >>`);
  const x = pos;
  push(`xref\n0 ${offs.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offs.length; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${offs.length} /Root 1 0 R /Info ${n0} 0 R >>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
async function save(blob, name) {
  // iOS Safari: the share sheet is the most reliable way to put a file into Files / AirDrop / print.
  const file = new File([blob], name, { type: blob.type });
  if (/iP(hone|ad|od)/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/* ---------- Source register (kept separately from the PDF) ---------- */
function registerRows(list) {
  let n = 0;
  return list.map(e => {
    const c = e.cand || {};
    return {
      pdf_page: e.selected && e.page ? ++n : '', subject: e.name, collection: e.category || '',
      source: e.text ? 'MCI original typography' : c.source, file_title: e.text ? '' : c.title, source_page: c.page || '', image_url: c.src || '',
      licence: e.text ? 'MCI original' : c.license, licence_url: c.licenseUrl || '', licence_class: e.text ? 'MCI original' : LIC_LABEL[c.cls] || '',
      creator: c.creator || '', credit: c.credit || '',
      attribution_required: c.cls === 'cc' ? 'Yes: credit creator + licence' : 'No',
      rights_note: c.cls === 'nf' ? 'Non-free: get rights holder permission before commercial use' : c.cls === 'own' ? 'User-supplied: verify rights' : (/logo/i.test(e.category + ' ' + (c.title || '')) || e.category === 'Brands') ? 'Trademark: free licence covers copyright, not trademark use' : '',
      treatment: e.treatment || '', status: e.selected && e.page ? 'Included' : (e.error || 'Excluded'), retrieved_at: e.retrieved || ''
    };
  });
}
function toCSV(rows) {
  if (!rows.length) return '';
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"', keys = Object.keys(rows[0]);
  return '﻿' + [keys.map(q).join(','), ...rows.map(r => keys.map(k => q(r[k])).join(','))].join('\r\n');
}
const HKEY = 'mci-tf-registers';
function history() { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (_) { return []; } }
function storeRegister(rec) {
  let h = [rec, ...history()];
  while (h.length) { try { localStorage.setItem(HKEY, JSON.stringify(h)); break; } catch (_) { h.pop(); } }
  drawHistory();
}
function drawHistory() {
  const h = history();
  $('hist').innerHTML = h.length ? h.map((r, i) => `<li>${esc(new Date(r.at).toLocaleString('en-GB'))}: ${esc(r.name)} (${r.rows.length} rows) <button class="secondary" data-h="${i}" data-f="csv">CSV</button><button class="secondary" data-h="${i}" data-f="json">JSON</button></li>`).join('') : '<li class="muted">No exports yet.</li>';
}
$('hist').addEventListener('click', ev => {
  const b = ev.target.closest('[data-h]'); if (!b) return;
  const r = history()[+b.dataset.h]; if (!r) return;
  const base = r.name.replace(/\.pdf$/, '') + '_sources';
  if (b.dataset.f === 'csv') save(new Blob([toCSV(r.rows)], { type: 'text/csv;charset=utf-8' }), base + '.csv');
  else save(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), base + '.json');
});

$('pdf').onclick = async () => {
  const pages = entries.filter(e => e.selected && e.page);
  if (!pages.length || !$('review').checked) return;
  status(`Assembling ${pages.length}-page PDF…`);
  try {
    const pdf = buildPDF(pages), stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const name = `MCI_Transfer_Pack_${pages.length}p_${stamp}.pdf`;
    storeRegister({ at: Date.now(), name, rows: registerRows(pages) });
    status(`PDF ready (${(pdf.size / 1048576).toFixed(1)} MB, ${pages.length} A4 pages). Source register saved below; download it and keep it with the PDF.`, 'ok');
    await save(pdf, name);
  } catch (err) { status('PDF export failed: ' + err.message, 'err'); }
};
$('csv').onclick = () => save(new Blob([toCSV(registerRows(entries))], { type: 'text/csv;charset=utf-8' }), 'MCI_Source_Register.csv');

function plan() {
  const subs = subjectList(), n = +$('size').value, custom = $('custom').value.trim().length > 0;
  const textN = subs.filter(x => x.text).length, imgN = subs.length - textN, c = $('category').value;
  let msg, warn = false;
  const what = custom ? `your own list (${subs.length} line${subs.length === 1 ? '' : 's'}; the collection menu is ignored)` : c === 'Mixed collection' ? 'a mix of every collection' : c;
  if (!imgN) { msg = `You'll get ${Math.min(n, textN)} lettering design${textN === 1 ? '' : 's'} from ${what}.`; if (n > textN) { msg += ` This list only has ${textN}, so you can't get ${n}.`; warn = true; } }
  else if (c === 'Film posters' && !custom) msg = `You'll get ${n} film posters: the real poster of ${Math.min(n, imgN)} different films (${imgN} in the list).`;
  else if (imgN >= n) msg = `You'll get ${n} pages: one real image each of ${n} subjects from ${what}.`;
  else msg = `You'll get up to ${n} pages from ${what}: ${imgN} subjects, so about ${Math.ceil(n / imgN)} different real photos of each.`;
  $('plan').textContent = msg; $('plan').classList.toggle('warn', warn);
  if (custom) $('customBox').open = true;
}
['category', 'size', 'custom'].forEach(id => $(id).addEventListener('input', plan));
plan(); drawHistory(); count();
window.addEventListener('beforeunload', ev => { if (entries.length) { ev.preventDefault(); ev.returnValue = ''; } });
// test hook
window.__tf = { entries, buildPDF, settings };
