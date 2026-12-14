// MCI Transfer Factory API
//   POST /plan  {brief}                    -> {items:[...], notes}
//   POST /find  {item, want, exclude:[]}   -> {accepted:[...], rejected:[...], queries:[...]}
//   GET  /img?u=&s=                        -> image bytes (signed links only; CORS for canvas use)
//   GET  /health                           -> which keys are configured
import { SOURCES } from './sources.js';
import { planBrief, verifyCandidates, moreQueries } from './ai.js';

const UA = 'MCI-TransferFactory/2.0 (https://mancaveindustries.store/transfer-factory/)';
const BATCH = 8;           // candidates per AI check
const MAX_ROUNDS = 4;      // AI check rounds per request
const MAX_STEPS = 10;      // search + check steps per request
const MIN_SIDE = 900;      // smallest long side accepted for printing (px), when known

function corsHeaders(req, env) {
  const h = new Headers({ 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'content-type, x-mci-code, x-mci-token', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  const o = req.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (o && (allowed.includes(o) || /^http:\/\/localhost(:\d+)?$/.test(o))) h.set('Access-Control-Allow-Origin', o);
  return h;
}
function json(req, env, body, status = 200) {
  const h = corsHeaders(req, env); h.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers: h });
}
const fail = (req, env, status, message) => json(req, env, { error: message }, status);

async function hmac(env, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SIGNING_SECRET || env.ACCESS_CODE || 'mci'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
}
async function signed(env, origin, url) { return `${origin}/img?u=${encodeURIComponent(url)}&s=${await hmac(env, url)}`; }

async function gather(env, item, queries, seen, errors) {
  const order = item.sources?.length ? item.sources : ['wikipedia', 'web', 'commons', 'openverse'];
  const jobs = [];
  for (const s of order) {
    const fn = SOURCES[s]; if (!fn) continue;
    const qs = s === 'wikipedia' ? queries.slice(0, 1) : queries.slice(0, s === 'web' ? 2 : 1);
    for (const q of qs) jobs.push(fn(q, ...(s === 'web' ? [env.BRAVE_API_KEY] : [])).then(list => list.map(c => ({ ...c, _q: q, _s: s }))).catch(e => { errors.push(`${s}: ${e.message}`); return []; }));
  }
  const lists = await Promise.all(jobs);
  // Interleave so every source gets a look, in the plan's order of preference.
  const out = [], max = Math.max(0, ...lists.map(l => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) {
    const c = l[i];
    if (!c || seen.has(c.src)) continue;
    if (c.width && c.height && Math.max(c.width, c.height) < MIN_SIDE) continue;
    seen.add(c.src); out.push(c);
  }
  return out;
}

async function find(env, origin, item, want, exclude, have = []) {
  const seen = new Set(exclude || []), accepted = [], rejected = [], errors = [];
  let queries = [...(item.queries || [item.subject])], tried = [], pool = [], round = 0, steps = 0, asked = 0;
  while (accepted.length < want && round < MAX_ROUNDS && steps++ < MAX_STEPS) {
    if (!pool.length) {
      const fresh = queries.filter(q => !tried.includes(q));
      if (!fresh.length) {
        if (asked++ >= 2) break;
        const extra = await moreQueries(env, item, tried, rejected.map(r => r.reason));
        if (!extra.length) break;
        queries = extra; continue;
      }
      tried.push(...fresh.slice(0, 2));
      pool = await gather(env, item, fresh.slice(0, 2), seen, errors);
      if (!pool.length) { queries = queries.filter(q => !tried.includes(q)); continue; }
    }
    round++;
    const batch = pool.splice(0, BATCH);
    const verdicts = await verifyCandidates(env, item, batch, [...have, ...accepted.map(a => a.thumb)].filter(Boolean));
    for (const v of verdicts) {
      const c = batch[v.index]; if (!c) continue;
      const rec = { title: c.title, source: c.source, page: c.page, thumb: c.thumb, reason: v.reason, score: v.score };
      if (v.duplicate) { v.accept = false; rec.reason = 'Duplicate: ' + rec.reason; }
      if (v.accept) accepted.push({ ...c, verdict: v }); else rejected.push(rec);
    }
  }
  accepted.sort((a, b) => b.verdict.score - a.verdict.score || (b.width * b.height) - (a.width * a.height));
  const chosen = accepted.slice(0, want);
  for (const c of chosen) { c.proxied = await signed(env, origin, c.src); c.proxiedThumb = await signed(env, origin, c.thumb); delete c._q; delete c._s; }
  return { accepted: chosen, spare: accepted.length - chosen.length, rejected, queries: tried, errors };
}

async function proxyImage(req, env, url) {
  const u = url.searchParams.get('u') || '', s = url.searchParams.get('s') || '';
  if (!u || s !== await hmac(env, u)) return fail(req, env, 403, 'Invalid image link');
  let up;
  try { up = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'image/*' }, cf: { cacheTtl: 2592000, cacheEverything: true } }); }
  catch { return fail(req, env, 502, 'The image host could not be reached'); }
  if (!up.ok) return fail(req, env, up.status, `The image host returned HTTP ${up.status}`);
  const type = up.headers.get('content-type') || '';
  if (!type.startsWith('image/')) return fail(req, env, 415, 'The link did not return an image');
  const h = corsHeaders(req, env); h.set('Access-Control-Allow-Origin', '*'); h.set('content-type', type); h.set('cache-control', 'public, max-age=2592000');
  return new Response(up.body, { headers: h });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/transfer-factory-api/, '');
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    if (path === '/img' && req.method === 'GET') return proxyImage(req, env, url);
    if (path === '/health') return json(req, env, { ok: true, ai: !!env.ANTHROPIC_API_KEY, web: !!env.BRAVE_API_KEY, access_code: !!env.ACCESS_CODE });
    if (req.method !== 'POST') return fail(req, env, 404, 'Not found');
    if (!env.ACCESS_CODE) return fail(req, env, 503, 'The server has no ACCESS_CODE set, so it is locked.');
    if (!env.ANTHROPIC_API_KEY) return fail(req, env, 503, 'The server has no ANTHROPIC_API_KEY set, so images cannot be checked.');
    if ((req.headers.get('x-mci-code') || req.headers.get('x-mci-token')) !== env.ACCESS_CODE) return fail(req, env, 401, 'Wrong or missing access code.');
    let body;
    try { body = await req.json(); } catch { return fail(req, env, 400, 'Request body must be JSON'); }
    // Long AI jobs: answer at once and keep the connection busy with spaces (JSON ignores leading
    // whitespace), so phones that drop quiet connections after ~60 s keep waiting.
    let job;
    if (path === '/plan') {
      const brief = String(body.brief || '').trim();
      if (!brief) return fail(req, env, 400, 'The brief is empty.');
      if (brief.length > 20000) return fail(req, env, 400, 'The brief is too long (20,000 characters max).');
      job = () => planBrief(env, brief);
    } else if (path === '/find') {
      const item = body.item; if (!item?.subject) return fail(req, env, 400, 'Missing item.');
      const want = Math.max(1, Math.min(8, +body.want || 1));
      job = () => find(env, url.origin, item, want, body.exclude, Array.isArray(body.have) ? body.have.slice(0, 6) : []);
    } else return fail(req, env, 404, 'Not found');
    const { readable, writable } = new TransformStream(), w = writable.getWriter(), enc = new TextEncoder();
    const h = corsHeaders(req, env); h.set('content-type', 'application/json'); h.set('cache-control', 'no-store');
        const work = (async () => {
      await w.write(enc.encode(' '));
      const beat = setInterval(() => w.write(enc.encode(' ')).catch(() => {}), 5000);
      let out;
      try { out = await job(); }
      catch (e) {
        const msg = e.status === 401 ? 'The Anthropic API key on the server was rejected (' + String(e.message).slice(0, 200) + ')' : e.status === 429 ? 'The AI service is rate-limiting; wait a minute and retry.' : e.message;
        out = { error: msg, status: e.status || 500 };
      }
      clearInterval(beat);
      await w.write(enc.encode(JSON.stringify(out))); await w.close();
    })();
    if (ctx?.waitUntil) ctx.waitUntil(work);
    return new Response(readable, { status: 200, headers: h });
  }
};
