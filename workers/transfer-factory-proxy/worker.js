// MCI Transfer Factory: server-side image retrieval fallback.
// Used by /transfer-factory/ only when the browser can't fetch Wikimedia directly.
// Only proxies the Wikimedia API endpoints and upload.wikimedia.org images.
const ALLOWED_ORIGINS = ['https://mancaveindustries.store', 'https://www.mancaveindustries.store'];
const API_PREFIXES = ['https://commons.wikimedia.org/w/api.php?', 'https://en.wikipedia.org/w/api.php?'];
const UA = 'MCI-TransferFactory/1.0 (https://mancaveindustries.store/transfer-factory/)';

function cors(req, h = new Headers()) {
  const o = req.headers.get('Origin');
  if (o && ALLOWED_ORIGINS.includes(o)) h.set('Access-Control-Allow-Origin', o);
  h.set('Vary', 'Origin');
  h.set('Access-Control-Expose-Headers', 'Retry-After');
  return h;
}
const fail = (req, status, msg) => new Response(JSON.stringify({ error: { code: status, info: msg } }), { status, headers: cors(req, new Headers({ 'content-type': 'application/json' })) });

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    if (req.method !== 'GET') return fail(req, 405, 'GET only');
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/transfer-factory-proxy/, '');
    const target = url.searchParams.get('u') || '';
    let ttl;
    if (path === '/api') {
      if (!API_PREFIXES.some(p => target.startsWith(p))) return fail(req, 400, 'Only Wikimedia API searches are allowed');
      ttl = 86400;
    } else if (path === '/image') {
      let t; try { t = new URL(target); } catch { return fail(req, 400, 'Bad image URL'); }
      if (t.protocol !== 'https:' || t.hostname !== 'upload.wikimedia.org') return fail(req, 400, 'Only upload.wikimedia.org images are allowed');
      ttl = 2592000;
    } else if (path === '/health') {
      return new Response('ok', { headers: cors(req) });
    } else return fail(req, 404, 'Not found');

    const cache = caches.default, key = new Request(url.origin + path + '?u=' + encodeURIComponent(target));
    let res = await cache.match(key);
    if (!res) {
      let up;
      try { up = await fetch(target, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA } }); }
      catch (e) { return fail(req, 502, 'Wikimedia could not be reached from the MCI server'); }
      if (!up.ok) {
        const h = cors(req, new Headers({ 'content-type': 'text/plain' }));
        if (up.headers.get('retry-after')) h.set('Retry-After', up.headers.get('retry-after'));
        return new Response(`Wikimedia returned HTTP ${up.status}`, { status: up.status, headers: h });
      }
      res = new Response(up.body, { headers: { 'content-type': up.headers.get('content-type') || 'application/octet-stream', 'cache-control': `public, max-age=${ttl}` } });
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    const out = new Response(res.body, res);
    cors(req, out.headers);
    return out;
  }
};
