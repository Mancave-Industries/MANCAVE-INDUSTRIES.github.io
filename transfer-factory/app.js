/* MCI Transfer Factory (v3)
 * 1. A brief (typed, or generated from a collection) goes to the MCI server, where Claude
 *    turns it into specific subjects, counts and searches.
 * 2. For each subject the server searches several sources and Claude visually checks every
 *    candidate. Wrong subjects, wrong kinds and poor images are rejected and it searches again.
 * 3. Accepted images are drawn here (up to 300 dpi), reviewed, and exported as one A4 PDF
 *    plus a separate source and licence register.
 */
'use strict';

const API = (new URLSearchParams(location.search).get('api') || window.MCI_TF_API || '').replace(/\/$/, '');
const CONCURRENCY = 2;
const PAGE_IN = { w: 8.2677, h: 11.6929 }, MARGIN_IN = 0.236; // A4, 6 mm margin
const MAX_DPI = 300;

const $ = id => document.getElementById(id);
const entries = [];
let plan = null, busy = false, stopFlag = false, serial = 0, renderChain = Promise.resolve();
class UserError extends Error {}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAT_LABEL = { film_poster: 'Film poster', band: 'Band', brand: 'Brand', car: 'Car', person: 'Person', newspaper: 'Newspaper', saying: 'Saying', other: 'Other', own: 'Your file' };
const LIC_LABEL = { pd: 'Public domain', cc: 'Attribution', nf: 'Non-free', unknown: 'Rights unknown', own: 'Your file', text: 'MCI lettering' };

/* ---------- UI helpers ---------- */
function status(s, cls) { $('status').textContent = s; $('status').className = cls || ''; }
function log(s, cls = '') { const d = document.createElement('div'); if (cls) d.className = cls; d.textContent = s; $('log').prepend(d); }
function settings() { return { style: $('style').value, orient: $('orient').value, fit: $('fit').value, rotate: $('rotate').checked }; }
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
  for (const id of ['planBtn', 'reset', 'apply', 'upload', 'brief', 'collection', 'size', 'fillBrief']) $(id).disabled = v;
  $('stop').disabled = !v; drawPlan(); count();
}

/* ---------- Server calls ---------- */
function accessCode(force) {
  let c = localStorage.getItem('mci-tf-code');
  if (!c || force) { c = (prompt('Enter the MCI Transfer Factory access code:') || '').trim(); localStorage.setItem('mci-tf-code', c); }
  return c;
}
async function call(path, body, tries = 3) {
  if (!API) throw new UserError('The AI image checker is not connected yet (no server address configured), so nothing can be searched.');
  for (let attempt = 1; ; attempt++) {
    let r;
    try { r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mci-code': accessCode() }, body: JSON.stringify(body) }); }
    catch (e) {
      if (!navigator.onLine) throw new UserError('This device is offline. Reconnect and try again: pages found so far are kept.');
      if (attempt < tries) { await new Promise(r => setTimeout(r, 2000 * attempt)); continue; }
      throw new UserError('Could not reach the MCI image server. Check your connection and try again.');
    }
    if (r.status === 401) { accessCode(true); if (attempt < tries) continue; throw new UserError('The access code was not accepted.'); }
    let data = {}; try { data = await r.json(); } catch (_) { if (r.ok) data = { error: 'The connection dropped before the server finished. Try again.', status: 502 }; }
    const st = r.ok && data.error ? (data.status || 500) : r.status; // long jobs report errors inside a 200 response
    if (st === 401) throw new UserError(data.error || 'The server rejected the request.');
    if ((st === 429 || st >= 500) && st !== 503 && attempt < tries) { log(`Server busy (${data.error || 'HTTP ' + r.status}); retrying…`, 'warn'); await new Promise(r => setTimeout(r, 4000 * attempt)); continue; }
    if (!r.ok || data.error) throw new UserError(data.error || `The server returned HTTP ${r.status}`);
    return data;
  }
}

/* ---------- Brief & plan ---------- */
const CAT = window.MCI_CATALOG;
Object.keys(CAT).forEach(k => $('collection').add(new Option(k, k)));
const KIND = { 'Film posters': 'film posters (the original theatrical poster artwork)', 'Bands': 'band images (iconic photographs of the band, or their official artwork for illustrated bands)', 'Brands': 'brand logos', 'Iconic cars': 'photographs of iconic cars', 'People': 'iconic photographs of people', 'Newspapers': 'genuine historic newspaper front pages' };
$('fillBrief').onclick = () => {
  const k = $('collection').value, n = +$('size').value, items = CAT[k].items;
  const text = items.filter(x => x.startsWith('TEXT:')), names = items.filter(x => !x.startsWith('TEXT:'));
  if (!names.length) { const t = text.slice(0, n); $('brief').value = `${t.length} lettering designs of these sayings:\n` + t.map(x => '- ' + x.slice(5)).join('\n'); return; }
  const pick = names.slice(0, n);
  $('brief').value = `${pick.length} ${KIND[k] || k}, one image each:\n` + pick.map(x => '- ' + x).join('\n');
  if (pick.length < n) status(`This collection has ${pick.length} subjects, so the brief asks for ${pick.length}. Add more names or raise counts in the plan.`, 'warn');
};
function drawPlan() {
  const box = $('plan');
  if (!plan) { box.hidden = true; $('build').disabled = true; return; }
  const total = plan.items.reduce((a, i) => a + i.count, 0);
  box.hidden = false;
  box.innerHTML = `<p class="planhead"><b>${total} images</b> from ${plan.items.length} subjects. ${esc(plan.notes || '')}</p>` +
    plan.items.map((it, i) => `<div class="pi" data-i="${i}"><span class="badge">${esc(CAT_LABEL[it.category] || it.category)}</span>
      <span class="ps"><b>${esc(it.subject)}</b><small>${esc(it.text_only ? 'Lettering design' : it.must_show)}</small></span>
      <span class="pc"><button class="secondary" data-a="minus" aria-label="Fewer">−</button><b>${it.count}</b><button class="secondary" data-a="plus" aria-label="More">+</button><button class="danger" data-a="del" aria-label="Remove">✕</button></span></div>`).join('');
  $('build').disabled = busy || !total;
}
$('plan').addEventListener('click', ev => {
  const b = ev.target.closest('[data-a]'); if (!b || busy) return;
  const i = +b.closest('.pi').dataset.i, it = plan.items[i];
  if (b.dataset.a === 'plus') it.count = Math.min(50, it.count + 1);
  if (b.dataset.a === 'minus') it.count = Math.max(1, it.count - 1);
  if (b.dataset.a === 'del') plan.items.splice(i, 1);
  drawPlan();
});
$('planBtn').onclick = async () => {
  const brief = $('brief').value.trim();
  if (!brief) { status('Write a brief first, or pick a collection and tap “Write brief from collection”.', 'warn'); return; }
  setBusy(true); status('Reading your brief and planning the searches… (can take up to a minute for long briefs)');
  try {
    const p = await call('/plan', { brief });
    if (!p.items?.length) throw new UserError('The brief did not produce any subjects. Try naming what you want.');
    plan = p;
    status('Plan ready: check the list and counts, then tap Build.', 'ok');
  } catch (e) { status(e.message, 'err'); }
  finally { setBusy(false); }
};

/* ---------- Image loading ---------- */
async function decode(blob) {
  if (window.createImageBitmap) { try { return await createImageBitmap(blob); } catch (_) {} }
  const url = URL.createObjectURL(blob);
  try { return await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new UserError('The file is not a readable image')); im.src = url; }); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function loadSource(e) {
  if (e.file) return decode(e.file);
  let last = new UserError('No image address');
  for (const u of [e.cand.proxied, e.cand.src].filter(Boolean)) {
    try {
      const r = await fetch(u, { credentials: 'omit' });
      if (!r.ok) { last = new UserError(`Image download failed (HTTP ${r.status})`); continue; }
      const b = await r.blob();
      if (!b.type.startsWith('image/')) { last = new UserError('The download was not an image'); continue; }
      return await decode(b);
    } catch (err) { last = err instanceof UserError ? err : new UserError('The image could not be downloaded'); }
  }
  throw last;
}

/* ---------- Treatments (sizes in millimetres, so every dpi looks the same) ---------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function boxBlur(src, w, h, r) {
  if (r < 1) return src;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for (let y = 0; y < h; y++) { let acc = 0; const o = y * w;
    for (let x = -r; x <= r; x++) acc += src[o + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[o + x] = acc / n; acc += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; } }
  for (let x = 0; x < w; x++) { let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = acc / n; acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; } }
  return out;
}
function levels(L) {
  const hist = new Uint32Array(256); for (let i = 0; i < L.length; i++) hist[L[i] | 0]++;
  let lo = 0, hi = 255, c = 0; const n = L.length;
  while (lo < 255 && (c += hist[lo]) < n * 0.01) lo++; c = 0; while (hi > 0 && (c += hist[hi]) < n * 0.01) hi--;
  if (hi - lo < 10) return; const k = 255 / (hi - lo);
  for (let i = 0; i < L.length; i++) L[i] = Math.max(0, Math.min(255, (L[i] - lo) * k));
}
function otsu(L) {
  const hist = new Float64Array(256); for (let i = 0; i < L.length; i++) hist[Math.max(0, Math.min(255, L[i] | 0))]++;
  let sum = 0; const n = L.length; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += t * hist[t];
    const v = wB * wF * ((sB / wB) - (sum - sB) / wF) ** 2; if (v > best) { best = v; thr = t; } }
  return Math.max(60, Math.min(200, thr));
}
function valueNoise(w, h, cell, rand) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2, g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const fy = y / cell, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) { const fx = x / cell, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx), o = iy * gw + ix;
      const a = g[o] + (g[o + 1] - g[o]) * sx, b = g[o + gw] + (g[o + gw + 1] - g[o + gw]) * sx; out[y * w + x] = a + (b - a) * sy; } }
  return out;
}
// Black/white split against the local neighbourhood as well as the whole image, so a face in a dark
// photo (or a dark figure on a bright background) keeps its features instead of going solid.
function adaptiveBW(L, w, h, bias) {
  const T = otsu(L), R = Math.max(6, Math.round(Math.min(w, h) * 0.045)), M = boxBlur(boxBlur(L, w, h, R), w, h, R), out = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) out[i] = L[i] < 0.3 * T + 0.7 * (M[i] - 6) + bias ? 0 : 255;
  return out;
}
function treat(img, mode, seed, dpi, isText) {
  if (mode === 'original') return;
  const { data: d, width: w, height: h } = img, N = w * h, mm = dpi / 25.4;
  const L = new Float32Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) L[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  if (!isText) levels(L);
  const rand = rng(seed); let out;
  if (mode === 'gray') out = L;
  else if (mode === 'contrast') out = L.map(v => Math.max(0, Math.min(255, (v - 128) * 1.7 + 128)));
  else if (mode === 'threshold') out = adaptiveBW(L, w, h, 0);
  else if (mode === 'stencil') { const r = Math.max(1, Math.round(0.5 * mm)); out = adaptiveBW(boxBlur(boxBlur(L, w, h, r), w, h, r), w, h, 0); }
  else if (mode === 'distressed') {
    // Screen-print wear: local threshold (keeps faces in dark or light photos), fine edge grit and a few small worn patches.
    const wear = valueNoise(w, h, Math.max(4, 9 * mm), rand), grit = valueNoise(w, h, Math.max(2, 0.8 * mm), rand);
    out = adaptiveBW(L, w, h, 0);
    for (let i = 0; i < N; i++) if (out[i] === 0 && ((wear[i] > 0.86 && grit[i] > 0.5) || grit[i] > 0.965 || rand() < 0.004)) out[i] = 255;
    for (let k = 0; k < 12; k++) { let x = rand() * w, y = rand() * h; const ang = (rand() - 0.5) * 0.5 + (rand() < 0.5 ? 0 : Math.PI / 2), len = (0.03 + rand() * 0.15) * w;
      for (let s = 0; s < len; s++) { const xi = x | 0, yi = y | 0; if (xi >= 0 && yi >= 0 && xi < w && yi < h) out[yi * w + xi] = 255; x += Math.cos(ang); y += Math.sin(ang); } }
  } else if (mode === 'halftone') {
    const cell = Math.max(4, 1.3 * mm), r2 = Math.SQRT1_2, B = boxBlur(L, w, h, Math.round(cell / 2)); out = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = (x + y) * r2, v = (x - y) * r2, u0 = (Math.floor(u / cell) + 0.5) * cell, v0 = (Math.floor(v / cell) + 0.5) * cell;
      const x0 = Math.min(w - 1, Math.max(0, ((u0 + v0) * r2) | 0)), y0 = Math.min(h - 1, Math.max(0, ((u0 - v0) * r2) | 0));
      const rad = cell * 0.74 * Math.sqrt(Math.max(0, 1 - B[y0 * w + x0] / 255));
      out[y * w + x] = (u - u0) ** 2 + (v - v0) ** 2 < rad * rad ? 0 : 255;
    }
  }
  for (let i = 0, p = 0; i < N; i++, p += 4) { const v = out[i]; d[p] = d[p + 1] = d[p + 2] = v; }
}
function negateAndMirror(img, negative, mirror) {
  const { data: d, width: w, height: h } = img;
  if (negative) for (let p = 0; p < d.length; p += 4) { d[p] = 255 - d[p]; d[p + 1] = 255 - d[p + 1]; d[p + 2] = 255 - d[p + 2]; }
  if (mirror) { const u = new Uint32Array(d.buffer, d.byteOffset, w * h);
    for (let y = 0; y < h; y++) { let a = y * w, b = a + w - 1; while (a < b) { const t = u[a]; u[a++] = u[b]; u[b--] = t; } } }
}

/* ---------- Page rendering: only the image area, at up to 300 dpi ---------- */
const canvas = document.createElement('canvas'), thumbCanvas = document.createElement('canvas');
const toBlob = (c, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new UserError('This device ran out of memory drawing the page. Try a smaller pack.')), 'image/jpeg', q));
function fitText(g, text, family, maxW, maxH) {
  const words = text.toUpperCase().split(/\s+/).filter(Boolean);
  for (let size = Math.min(maxH * 0.3, maxW * 0.35); size > 10; size *= 0.95) {
    g.font = `400 ${size}px ${family}`;
    const lines = []; let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (!cur || g.measureText(t).width <= maxW) cur = t; else { lines.push(cur); cur = w; } }
    if (cur) lines.push(cur);
    if (lines.every(l => g.measureText(l).width <= maxW) && lines.length * size * 1.1 <= maxH) return { lines, size };
  }
  return { lines: [text.toUpperCase()], size: 10 };
}
async function renderPage(e) {
  const s = settings(), boxW = PAGE_IN.w - 2 * MARGIN_IN, boxH = PAGE_IN.h - 2 * MARGIN_IN;
  const mode = e.category === 'newspaper' && s.style !== 'gray' ? 'original' : s.style; // newspapers keep their colours
  let dpi, rot = false, im = null, placeW, placeH, srcPx = 0;
  if (e.text) { dpi = MAX_DPI; placeW = boxW; placeH = boxH; }
  else {
    im = await loadSource(e);
    rot = s.rotate && im.width > im.height * 1.15; // landscape images turn to fill the portrait page
    const iw = rot ? im.height : im.width, ih = rot ? im.width : im.height;
    const cover = s.fit === 'cover', k = (cover ? Math.max : Math.min)(boxW / iw, boxH / ih); // inches per source pixel
    placeW = Math.min(boxW, iw * k); placeH = Math.min(boxH, ih * k);
    srcPx = Math.round(1 / k); // the source's own resolution at this print size
    dpi = Math.max(100, Math.min(MAX_DPI, srcPx));
  }
  const cw = Math.round(placeW * dpi), ch = Math.round(placeH * dpi);
  canvas.width = cw; canvas.height = ch;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  if (e.text) {
    const family = e.masthead ? '"UnifrakturMaguntia", Georgia, serif' : '"Anton", Impact, "Helvetica Neue", sans-serif';
    try { await document.fonts.load(`80px ${family}`); } catch (_) {}
    const { lines, size } = fitText(g, e.name, family, cw * 0.88, ch * 0.8);
    g.fillStyle = '#000'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `400 ${size}px ${family}`;
    lines.forEach((l, i) => g.fillText(l, cw / 2, ch / 2 + (i - (lines.length - 1) / 2) * size * 1.1));
  } else {
    const iw = rot ? im.height : im.width, ih = rot ? im.width : im.height;
    const k = (s.fit === 'cover' ? Math.max : Math.min)(cw / iw, ch / ih), dw = iw * k, dh = ih * k;
    g.save(); g.translate(cw / 2, ch / 2); if (rot) g.rotate(-Math.PI / 2);
    const w0 = rot ? dh : dw, h0 = rot ? dw : dh;
    g.drawImage(im, -w0 / 2, -h0 / 2, w0, h0); g.restore();
    if (im.close) im.close();
  }
  const data = g.getImageData(0, 0, cw, ch);
  treat(data, mode, e.id * 7919 + 13, dpi, e.text);
  negateAndMirror(data, s.orient.includes('negative'), s.orient.includes('mirror'));
  g.putImageData(data, 0, 0);
  const page = await toBlob(canvas, 0.88);
  const tw = 220, th = Math.round(tw * PAGE_IN.h / PAGE_IN.w), sc = tw / PAGE_IN.w;
  thumbCanvas.width = tw; thumbCanvas.height = th;
  const t = thumbCanvas.getContext('2d'); t.fillStyle = '#fff'; t.fillRect(0, 0, tw, th);
  t.drawImage(canvas, (PAGE_IN.w - placeW) / 2 * sc, (PAGE_IN.h - placeH) / 2 * sc, placeW * sc, placeH * sc);
  const thumb = await toBlob(thumbCanvas, 0.75);
  canvas.width = canvas.height = 1;
  if (e.thumbUrl) URL.revokeObjectURL(e.thumbUrl);
  if (e.pageUrl) { URL.revokeObjectURL(e.pageUrl); e.pageUrl = null; }
  Object.assign(e, { page, thumbUrl: URL.createObjectURL(thumb), px: cw, py: ch, placeW, placeH, dpi, srcPx,
    treatment: `${mode}${e.category === 'newspaper' && mode === 'original' ? ' (newspaper colours kept)' : ''}, ${s.orient}${rot ? ', rotated to fill page' : ''}, ${dpi} dpi` });
}
function render(e) { const p = renderChain.then(() => renderPage(e)); renderChain = p.catch(() => {}); return p; }

/* ---------- Cards ---------- */
function draw(e) {
  let el = document.getElementById('c' + e.id);
  if (!el) { el = document.createElement('article'); el.className = 'card'; el.id = 'c' + e.id; el.dataset.id = e.id; $('cards').append(el); }
  el.classList.toggle('off', !e.selected);
  const c = e.cand || {}, cls = e.text ? 'text' : e.file ? 'own' : c.cls;
  const dpiCls = e.dpi >= 250 ? 'pd' : e.dpi >= 150 ? 'cc' : 'nf';
  el.innerHTML = `
    ${e.thumbUrl ? `<button class="thumb" data-act="view" aria-label="Enlarge ${esc(e.name)}"><img alt="" src="${e.thumbUrl}"></button>` : `<p class="err">${esc(e.error || 'Not drawn')}</p>`}
    <h3>${esc(e.name)}</h3>
    <p><span class="badge ${cls}">${esc(LIC_LABEL[cls] || 'Check licence')}</span> ${e.dpi && !e.text ? `<span class="badge ${dpiCls}" title="Print resolution at this size">${e.dpi} dpi</span>` : ''}</p>
    ${c.verdict ? `<p class="ok">AI check: ${esc(c.verdict.reason)}</p>` : ''}
    ${c.title ? `<p>${esc(c.source)}: ${esc(String(c.title).slice(0, 90))}</p>` : ''}
    ${c.page ? `<p><a href="${esc(c.page)}" target="_blank" rel="noopener">Source page ↗</a></p>` : ''}
    ${e.error && e.thumbUrl ? `<p class="err">${esc(e.error)}</p>` : ''}
    <label class="check"><input type="checkbox" data-act="toggle" ${e.selected ? 'checked' : ''} ${e.page ? '' : 'disabled'}><span>Include</span></label>
    <div class="acts">${e.item ? '<button class="secondary" data-act="next">Find another</button>' : ''}<button class="danger" data-act="remove">Remove</button></div>`;
}
function removeEntry(e) {
  const i = entries.indexOf(e); if (i >= 0) entries.splice(i, 1);
  if (e.thumbUrl) URL.revokeObjectURL(e.thumbUrl); if (e.pageUrl) URL.revokeObjectURL(e.pageUrl);
  document.getElementById('c' + e.id)?.remove(); $('review').checked = false; count();
}
const haveThumbs = it => entries.filter(x => x.cand?.thumb && x.item && x.item.subject === it.subject && x.item.category === it.category).map(x => x.cand.thumb).slice(-6);
const failedUrls = new Set(); // accepted images that would not download: never offer them again
const usedUrls = () => [...entries.flatMap(x => [x.cand?.src, ...(x.rejectedUrls || [])]), ...failedUrls].filter(Boolean);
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
    btn.disabled = true; btn.textContent = 'Searching + checking…';
    try {
      const r = await call('/find', { item: e.item, want: 1, exclude: usedUrls(), have: haveThumbs(e.item) });
      if (!r.accepted.length) status(`No other image of ${e.name} passed the AI check (${r.rejected.length} rejected).`, 'warn');
      else { e.rejectedUrls = [...(e.rejectedUrls || []), e.cand.src]; e.cand = r.accepted[0]; await render(e); e.error = null; e.selected = true; status(`${e.name}: swapped.`, 'ok'); }
    } catch (err) { status(`${e.name}: ${err.message}`, 'err'); }
    $('review').checked = false; draw(e); count();
  }
});
$('vclose').onclick = () => $('viewer').close();
$('viewer').addEventListener('click', ev => { if (ev.target === $('viewer')) $('viewer').close(); });

/* ---------- Build ---------- */
async function addPage(fields) {
  const e = { id: ++serial, selected: false, retrieved: new Date().toISOString(), ...fields };
  await render(e); e.selected = true;
  entries.push(e); draw(e); count(); return e;
}
const sameItem = (a, b) => a && b && a.subject === b.subject && a.category === b.category;
async function runBuild() {
  if (!plan?.items.length) return;
  stopFlag = false; setBusy(true); $('review').checked = false; $('log').textContent = '';
  const items = plan.items.map(it => ({ it, have: entries.filter(e => sameItem(e.item, it)).length }));
  const target = plan.items.reduce((a, i) => a + i.count, 0);
  let made = items.reduce((a, x) => a + Math.min(x.have, x.it.count), 0), idx = 0, done = 0, rejectedTotal = 0;
  const short = [];
  $('progress').max = target; $('progress').value = made;
  const upd = cur => { $('progress').value = made; status(`${made} of ${target} images accepted · ${done}/${items.length} subjects done · ${rejectedTotal} candidates rejected by the AI check${cur ? ' · now: ' + cur : ''}`); };
  async function worker() {
    while (!stopFlag && idx < items.length) {
      const { it, have } = items[idx++]; let need = it.count - have;
      upd(it.subject);
      try {
        if (need > 0 && (it.text_only || it.category === 'saying')) {
          while (need-- > 0) { await addPage({ name: it.subject, text: true, masthead: /masthead/i.test(it.must_show || ''), category: it.category, item: null, textItem: it }); made++; }
        } else {
          let rounds = 0;
          while (need > 0 && rounds++ < 4 && !stopFlag) {
            const r = await call('/find', { item: it, want: Math.min(need, 8), exclude: usedUrls(), have: haveThumbs(it) });
            rejectedTotal += r.rejected.length;
            r.rejected.slice(0, 5).forEach(x => log(`✗ ${it.subject}: rejected “${String(x.title).slice(0, 60)}” (${x.source}): ${x.reason}`, 'muted'));
            if (r.errors?.length) log(`${it.subject}: some sources failed (${r.errors.join('; ')})`, 'warn');
            for (const cand of r.accepted) {
              try { await addPage({ name: it.subject, cand, item: it, category: it.category }); made++; need--; upd(it.subject); }
              catch (err) { failedUrls.add(cand.src); log(`${it.subject}: an accepted image could not be drawn (${err.message}); trying another`, 'warn'); }
            }
            if (!r.accepted.length) break; // nothing passed: further rounds would repeat the same search
          }
          if (need > 0) { short.push(`${it.subject} (${it.count - need}/${it.count})`); log(`✗ ${it.subject}: only ${it.count - need} of ${it.count} passed the AI check.`, 'err'); }
        }
      } catch (err) {
        short.push(it.subject); log(`✗ ${it.subject}: ${err.message}`, 'err');
        if (err instanceof UserError && /offline|not connected|access code|out of memory|no ACCESS_CODE|no ANTHROPIC|API key/i.test(err.message)) { stopFlag = true; status(err.message, 'err'); }
      }
      done++; upd();
    }
  }
  try { await Promise.all(Array.from({ length: CONCURRENCY }, worker)); }
  finally {
    setBusy(false); $('progress').value = made;
    if (made >= target) status(`Done: all ${target} images passed the AI check. Look through them, untick or remove any you don't want, then export.`, 'ok');
    else if (stopFlag) { if ($('status').className !== 'err') status(`Stopped with ${made} of ${target} images. Tap Build to carry on.`, 'warn'); }
    else status(`${made} of ${target} images passed the AI check. Short: ${short.join(', ')}. Tap Build again to retry those, or edit the plan.`, 'warn');
  }
}
$('build').onclick = runBuild;
$('stop').onclick = () => { stopFlag = true; status('Stopping after the subjects in progress…'); };
$('reset').onclick = () => { [...entries].forEach(removeEntry); $('log').textContent = ''; status('Pack cleared.'); $('progress').value = 0; };
$('dropoff').onclick = () => entries.filter(e => !e.selected).forEach(removeEntry);
$('review').onchange = count;
$('upload').onchange = async ev => {
  const files = [...ev.target.files]; if (!files.length) return;
  setBusy(true); let ok = 0;
  for (const f of files) {
    try { await addPage({ name: f.name.replace(/\.[^.]+$/, ''), file: f, category: 'own', cand: { source: 'Your file', title: f.name, license: 'User-supplied: verify rights', cls: 'own' } }); ok++; }
    catch (err) { log(`✗ ${f.name}: ${err.message}`, 'err'); }
  }
  ev.target.value = ''; setBusy(false); status(`${ok} of ${files.length} file(s) added.`, ok === files.length ? 'ok' : 'warn');
};
$('apply').onclick = async () => {
  if (!entries.length) { status('There are no pages yet.', 'warn'); return; }
  setBusy(true); let n = 0, failed = 0; $('progress').max = entries.length;
  for (const e of entries) { status(`Re-drawing ${++n}/${entries.length}: ${e.name}`); try { await render(e); e.error = null; } catch (err) { failed++; e.error = err.message; e.selected = false; } draw(e); $('progress').value = n; }
  setBusy(false); status(failed ? `Re-drawn with ${failed} failure(s).` : 'Settings applied to every page.', failed ? 'warn' : 'ok');
};

/* ---------- PDF: each image placed centred on its A4 page at its print size ---------- */
function buildPDF(pages) {
  const enc = new TextEncoder(), parts = [], offs = [0]; let pos = 0;
  const push = v => { const a = typeof v === 'string' ? enc.encode(v) : v; parts.push(a); pos += a.size ?? a.length; };
  const obj = (n, body) => { offs[n] = pos; push(`${n} 0 obj\n${body}\nendobj\n`); };
  const PW = 595.276, PH = 841.89;
  push('%PDF-1.4\n'); push(new Uint8Array([37, 226, 227, 207, 211, 10]));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach((e, i) => {
    const n = 3 + i * 3, w = e.placeW * 72, h = e.placeH * 72, x = (PW - w) / 2, y = (PH - h) / 2;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    offs[n + 1] = pos;
    push(`${n + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${e.px} /Height ${e.py} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${e.page.size} >>\nstream\n`);
    push(e.page); push('\nendstream\nendobj\n');
    const c = `q\n${w.toFixed(3)} 0 0 ${h.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)} cm\n/Im0 Do\nQ\n`;
    obj(n + 2, `<< /Length ${c.length} >>\nstream\n${c}endstream`);
  });
  const info = 3 + pages.length * 3;
  obj(info, `<< /Title (MCI Transfer Pack - ${pages.length} pages) /Producer (MCI Transfer Factory) >>`);
  const x = pos; push(`xref\n0 ${offs.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offs.length; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${offs.length} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
async function save(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (/iP(hone|ad|od)/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000);
}

/* ---------- Source register (kept separate from the PDF) ---------- */
function registerRows(list) {
  let n = 0;
  return list.map(e => {
    const c = e.cand || {}, cls = e.text ? 'text' : c.cls;
    return {
      pdf_page: e.selected && e.page ? ++n : '', subject: e.name, category: CAT_LABEL[e.category] || e.category,
      source: e.text ? 'MCI original lettering' : c.source, title: c.title || '', source_page: c.page || '', image_url: c.src || '',
      licence: e.text ? 'MCI original' : c.license, licence_url: c.licenseUrl || '', licence_class: LIC_LABEL[cls] || '', creator: c.creator || '',
      ai_check: c.verdict ? `Accepted (score ${c.verdict.score}/10): ${c.verdict.reason}` : e.text ? 'n/a (lettering)' : 'Not checked (your file)',
      rights_note: cls === 'nf' ? 'Non-free: get rights holder permission before commercial use' : cls === 'unknown' ? 'Web image, licence unknown: clear rights before commercial use' : cls === 'cc' ? 'Credit the creator and licence' : cls === 'own' ? 'User-supplied: verify rights' : '',
      source_px: c.width && c.height ? `${c.width}x${c.height}` : '', print_dpi: e.dpi || '', treatment: e.treatment || '',
      status: e.selected && e.page ? 'Included' : (e.error || 'Excluded'), retrieved_at: e.retrieved || ''
    };
  });
}
function toCSV(rows) { if (!rows.length) return ''; const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"', k = Object.keys(rows[0]); return '﻿' + [k.map(q).join(','), ...rows.map(r => k.map(x => q(r[x])).join(','))].join('\r\n'); }
const HKEY = 'mci-tf-registers';
function history() { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (_) { return []; } }
function storeRegister(rec) { let h = [rec, ...history()]; while (h.length) { try { localStorage.setItem(HKEY, JSON.stringify(h)); break; } catch (_) { h.pop(); } } drawHistory(); }
function drawHistory() {
  const h = history();
  $('hist').innerHTML = h.length ? h.map((r, i) => `<li>${esc(new Date(r.at).toLocaleString('en-GB'))}: ${esc(r.name)} (${r.rows.length} rows) <button class="secondary" data-h="${i}" data-f="csv">CSV</button><button class="secondary" data-h="${i}" data-f="json">JSON</button></li>`).join('') : '<li class="muted">No exports yet.</li>';
}
$('hist').addEventListener('click', ev => {
  const b = ev.target.closest('[data-h]'); if (!b) return; const r = history()[+b.dataset.h]; if (!r) return;
  const base = r.name.replace(/\.pdf$/, '') + '_sources';
  if (b.dataset.f === 'csv') save(new Blob([toCSV(r.rows)], { type: 'text/csv;charset=utf-8' }), base + '.csv');
  else save(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), base + '.json');
});
$('pdf').onclick = async () => {
  const pages = entries.filter(e => e.selected && e.page); if (!pages.length || !$('review').checked) return;
  try {
    const pdf = buildPDF(pages), name = `MCI_Transfer_Pack_${pages.length}p_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.pdf`;
    storeRegister({ at: Date.now(), name, brief: $('brief').value, rows: registerRows(pages) });
    status(`PDF ready (${(pdf.size / 1048576).toFixed(1)} MB, ${pages.length} A4 pages). The source register is saved in section 04: download it and keep it with the PDF.`, 'ok');
    await save(pdf, name);
  } catch (err) { status('PDF export failed: ' + err.message, 'err'); }
};
$('csv').onclick = () => save(new Blob([toCSV(registerRows(entries))], { type: 'text/csv;charset=utf-8' }), 'MCI_Source_Register.csv');

drawHistory(); drawPlan(); count();
if (!API) status('The AI image checker is not connected yet, so searching is switched off until the server is set up. You can still add your own images in section 03.', 'warn');
window.addEventListener('beforeunload', ev => { if (entries.length) { ev.preventDefault(); ev.returnValue = ''; } });
window.__tf = { entries, buildPDF, registerRows };
