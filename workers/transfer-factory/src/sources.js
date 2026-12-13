// Image sources. Each returns candidates in one shape:
// { source, title, page, src, thumb, width, height, license, licenseUrl, creator, cls, context }
// `context` is the caption/description text the verifier uses to confirm identity.
// cls: pd | cc | nf (non-free) | unknown (web result; rights clearance needed)

const UA = 'MCI-TransferFactory/2.0 (https://mancaveindustries.store/transfer-factory/)';
const strip = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

export function classify(license, nonfree) {
  const l = license || '';
  if (nonfree || /fair use|non-free|copyrighted/i.test(l)) return 'nf';
  if (/public domain|^pd\b|^pd-|cc0|no restrictions|no known copyright/i.test(l)) return 'pd';
  if (/^cc[ -]?by(-sa)?([ -]\d|$)|^by(-sa)?\b|^attribution\b|gfdl/i.test(l)) return 'cc';
  return 'unknown';
}

async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA, Accept: 'application/json', ...headers } });
  if (!r.ok) throw new Error(`${new URL(url).hostname} HTTP ${r.status}`);
  return r.json();
}

const IIP = 'prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=500&iiextmetadatafilter=LicenseShortName|LicenseUrl|Artist|ImageDescription|ObjectName|NonFree|DateTimeOriginal';

function fromImageinfo(p, source, extraContext = '') {
  const i = p.imageinfo?.[0];
  if (!i || !/^image\//.test(i.mime) || !i.thumburl) return null;
  const m = i.extmetadata || {}, local = /\/wikipedia\/en\//.test(i.url);
  const license = strip(m.LicenseShortName?.value) || (local ? 'Non-free (see file page)' : 'See file page');
  return {
    source, title: p.title.replace(/^File:/, ''), page: i.descriptionurl, src: i.url, thumb: i.thumburl,
    width: i.width, height: i.height, license, licenseUrl: m.LicenseUrl?.value || '',
    creator: strip(m.Artist?.value).slice(0, 200), cls: classify(license, m.NonFree?.value === 'true' || (local && !m.LicenseShortName)),
    context: [extraContext, strip(m.ObjectName?.value), strip(m.ImageDescription?.value).slice(0, 600), strip(m.DateTimeOriginal?.value)].filter(Boolean).join(' | ')
  };
}

// Main image of the best-matching English Wikipedia article (the real poster / logo / band art / car).
export async function wikipediaLead(query) {
  const base = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&';
  const s = await getJSON(base + `action=query&generator=search&gsrlimit=3&gsrsearch=${encodeURIComponent(query)}&prop=pageimages|pageprops|description&piprop=name&pilicense=any&ppprop=disambiguation`);
  const pages = (s.query?.pages || []).sort((a, b) => a.index - b.index).filter(p => p.pageimage && !(p.pageprops && 'disambiguation' in p.pageprops));
  const out = [];
  for (const p of pages.slice(0, 2)) {
    const f = await getJSON(base + `action=query&titles=${encodeURIComponent('File:' + p.pageimage)}&${IIP}`);
    const c = fromImageinfo(f.query?.pages?.[0] || {}, 'Wikipedia', `Main image of the Wikipedia article "${p.title}"${p.description ? ' (' + p.description + ')' : ''}`);
    if (c) out.push(c);
  }
  return out;
}

export async function commons(query, limit = 12) {
  const d = await getJSON(`https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&action=query&generator=search&gsrnamespace=6&gsrlimit=${limit}&gsrsearch=${encodeURIComponent(query)}&${IIP}`);
  return (d.query?.pages || []).sort((a, b) => (a.index || 99) - (b.index || 99)).map(p => fromImageinfo(p, 'Wikimedia Commons')).filter(Boolean);
}

export async function openverse(query, limit = 12) {
  const d = await getJSON(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${limit}&mature=false`);
  return (d.results || []).map(r => {
    const license = `${r.license === 'pdm' ? 'Public domain' : r.license === 'cc0' ? 'CC0' : 'CC ' + String(r.license).toUpperCase()} ${r.license_version || ''}`.trim();
    return { source: `Openverse (${r.source || r.provider})`, title: r.title || '', page: r.foreign_landing_url, src: r.url, thumb: r.thumbnail || r.url,
      width: r.width, height: r.height, license, licenseUrl: r.license_url || '', creator: r.creator || '', cls: classify(license),
      context: [r.title, (r.tags || []).map(t => t.name).slice(0, 12).join(', ')].filter(Boolean).join(' | ') };
  }).filter(c => c.src && !/nc|nd/i.test(c.license));
}

export async function libraryOfCongress(query, limit = 10) {
  const d = await getJSON(`https://www.loc.gov/photos/?q=${encodeURIComponent(query)}&fo=json&c=${limit}`);
  return (d.results || []).map(r => {
    const imgs = (r.image_url || []).map(u => u.split('#')[0]);
    const big = imgs[imgs.length - 1], small = imgs.find(u => /_150px|pct:12|\/150/.test(u)) || imgs[0];
    if (!big) return null;
    const rights = Array.isArray(r.rights) ? r.rights.join(' ') : String(r.rights || r.rights_advisory || '');
    const license = /no known restrictions/i.test(rights) ? 'No known restrictions (Library of Congress)' : 'See Library of Congress rights statement';
    return { source: 'Library of Congress', title: r.title || '', page: r.url || r.id, src: big.startsWith('//') ? 'https:' + big : big, thumb: (small || big).startsWith('//') ? 'https:' + (small || big) : (small || big),
      width: 0, height: 0, license, licenseUrl: r.url || '', creator: (r.contributor || []).join(', '), cls: classify(license),
      context: [r.title, (r.subject || []).slice(0, 8).join(', '), r.date].filter(Boolean).join(' | ') };
  }).filter(Boolean);
}

export async function brave(query, key, limit = 15) {
  if (!key) return [];
  const d = await getJSON(`https://api.search.brave.com/res/v1/images/search?q=${encodeURIComponent(query)}&count=${limit}&safesearch=strict`, { 'X-Subscription-Token': key });
  return (d.results || []).map(r => ({
    source: `Web: ${r.source || r.meta_url?.hostname || 'unknown site'}`, title: r.title || '', page: r.url, src: r.properties?.url, thumb: r.thumbnail?.src || r.properties?.url,
    width: r.properties?.width || 0, height: r.properties?.height || 0, license: 'Unknown (web image): rights clearance required', licenseUrl: '', creator: '', cls: 'unknown',
    context: [r.title, r.source || r.meta_url?.hostname, r.url].filter(Boolean).join(' | ')
  })).filter(c => c.src && c.thumb);
}

export const SOURCES = { wikipedia: wikipediaLead, commons, openverse, loc: libraryOfCongress, web: brave };
