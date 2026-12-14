// Claude: turn a natural-language brief into specific searches, and visually
// check candidate images before any is accepted.
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';
const BETAS = ['server-side-fallback-2026-07-01'];

export const CATEGORIES = ['film_poster', 'band', 'brand', 'car', 'person', 'newspaper', 'saying', 'other'];
const SOURCE_NAMES = ['wikipedia', 'commons', 'openverse', 'loc', 'web'];

const PLAN_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items', 'notes'],
  properties: {
    notes: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['category', 'subject', 'count', 'must_show', 'must_not_show', 'queries', 'sources', 'text_only'],
        properties: {
          category: { type: 'string', enum: CATEGORIES },
          subject: { type: 'string' },
          count: { type: 'integer' },
          must_show: { type: 'string' },
          must_not_show: { type: 'string' },
          queries: { type: 'array', items: { type: 'string' } },
          sources: { type: 'array', items: { type: 'string', enum: SOURCE_NAMES } },
          text_only: { type: 'boolean' }
        }
      }
    }
  }
};

const PLAN_SYSTEM = `You plan image searches for ManCave Industries' Transfer Factory, which prints genuine images (never AI-generated) as A4 image transfers.
Turn the user's brief into one item per specific named subject.
Rules:
- Keep the user's numbers exactly. "20 film posters" means film_poster items whose counts add up to 20. If the user names subjects, use exactly those. If they give only a category and a number, choose that many specific, iconic, well-documented subjects that fit the brief's theme, one image each.
- If the user asks for several images of one subject, set count on that item; otherwise count is 1.
- must_show: what an acceptable image looks like, in the user's terms (e.g. "an actual photograph of George Best playing for Manchester United in the 1960s-70s"; "the official illustrated band characters (2-D, Murdoc, Noodle, Russel), not concert photography"; "a genuine historic newspaper front page reporting the Apollo 11 moon landing, July 1969, with masthead and headline").
- must_not_show: the likely wrong results to reject (e.g. for a band named Oasis: "desert oases"; for a newspaper: "photographs of the Moon, replicas, modern reprints shown as merchandise").
- queries: 3-5 specific search strings, most precise first, each naming the subject unambiguously (add year, film/band/car/brand words). Write them for image search engines.
- sources: which to use, best first: wikipedia (main article image: posters, logos, band art, cars), commons (free-licence photos), openverse (CC photos), loc (US Library of Congress: historic photos and pre-1963 newspapers), web (general web image search: modern photos, newspaper scans, artwork).
- Sayings, slogans and invented mastheads are text_only true (lettering designs), with empty queries and sources.
- notes: one short sentence on any assumption you made.`;

const VERIFY_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['index', 'accept', 'right_subject', 'right_kind', 'composition_ok', 'duplicate', 'quality', 'score', 'reason'],
        properties: {
          index: { type: 'integer' },
          accept: { type: 'boolean' },
          right_subject: { type: 'boolean' },
          right_kind: { type: 'boolean' },
          composition_ok: { type: 'boolean' },
          duplicate: { type: 'boolean' },
          quality: { type: 'string', enum: ['good', 'acceptable', 'poor'] },
          score: { type: 'integer' },
          reason: { type: 'string' }
        }
      }
    }
  }
};

const VERIFY_SYSTEM = `You are the picture editor for ManCave Industries' Transfer Factory. For one requested subject you check candidate images found by search engines, and reject anything that is not exactly right, however highly it was ranked.
For each candidate decide:
- duplicate: true if it is the same picture (same photograph, same poster artwork, same front page) as one of the ALREADY CHOSEN images or as an earlier candidate in this batch, even if cropped, resized, recoloured or a different scan. A duplicate is never accepted; of two copies, accept only the better one.
- right_subject: the image is genuinely of the requested subject. Do NOT identify real people from their facial features. For people, rely on the candidate's caption/title/source text naming the person, plus non-facial visual evidence (era, kit, setting, poster or magazine text). Reject a person image if its text does not name them or names someone else. For posters, newspapers, logos and artwork, read the printed text and check the title, masthead, headline or brand.
- Newspapers: accept only a genuine original front page, shown whole and flat (a scan, or a straight-on photo that fills the frame). Reject framed or mounted pages, 'page prints', commemorative reprints, wall art, mock-ups, inside pages, and pages that are folded in half, partly hidden or mostly surrounded by clutter. A slight angle, curl or creases are fine when the whole front page is readable and fills most of the picture; prefer a flat scan only if one is among these candidates.
- right_kind: it matches must_show and avoids must_not_show (e.g. a poster not a film still, band artwork not a concert photo, a newspaper front page not a photo of the Moon, the car itself not a toy or a dashboard).
- composition_ok: the subject is clear, central and large enough to read on an A4 print; not a tiny crop, a collage of unrelated items, a screenshot with interface clutter, with ANY visible watermark or stock-photo stamp, or mostly empty. Score higher for simple, uncluttered compositions with a plain background and a clean outline around the subject (easy to cut out by hand), and for strong contrast.
- quality: good / acceptable / poor for printing at A4 (sharpness, not tiny, not blurred or heavily compressed). Pixel size is given.
- score: 0-10 overall fitness for this brief.
- accept: true only if right_subject, right_kind and composition_ok are all true and quality is not poor.
- reason: one short sentence a shop owner understands.
Return one result for every candidate index you were shown.`;

function client(env) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('The AI checker is not configured: add the ANTHROPIC_API_KEY secret to the Cloudflare Worker.');
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
}

async function structured(env, { system, content, schema, effort, maxTokens = 16000 }) {
  const res = await client(env).beta.messages.stream({
    model: MODEL, max_tokens: maxTokens, betas: BETAS, fallbacks: 'default',
    system, output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }]
  }).finalMessage();
  if (res.stop_reason === 'refusal') throw new Error('The AI declined to assess this request.');
  if (res.stop_reason === 'max_tokens') throw new Error('The AI response was cut off; try a shorter brief.');
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(text);
}

export async function planBrief(env, brief) {
  const plan = await structured(env, {
    system: PLAN_SYSTEM, schema: PLAN_SCHEMA, effort: 'medium', maxTokens: 32000,
    content: [{ type: 'text', text: `Brief:\n${brief}` }]
  });
  plan.items = plan.items
    .filter(i => i.subject && i.count > 0)
    .map(i => ({ ...i, count: Math.min(50, Math.round(i.count)), sources: i.sources.filter(s => SOURCE_NAMES.includes(s)) }));
  return plan;
}

// candidates: [{title, context, source, width, height, thumb}] (max ~8). Images go by URL; any
// that Claude can't fetch are retried one at a time so one bad link doesn't sink the batch.
export async function verifyCandidates(env, item, candidates, chosen = []) {
  const header = { type: 'text', text:
    `Requested subject: ${item.subject}\nCategory: ${item.category}\nmust_show: ${item.must_show}\nmust_not_show: ${item.must_not_show}\n\nCandidates follow. Each image is preceded by its index and metadata.` };
  const blocks = c => [
    { type: 'text', text: `Candidate ${c._i}: title "${c.title}". Source: ${c.source}. Size: ${c.width || '?'}x${c.height || '?'} px. Caption/context: ${c.context || 'none'}` },
    { type: 'image', source: { type: 'url', url: c.thumb } }
  ];
  const prior = chosen.slice(0, 6).flatMap((u, k) => [{ type: 'text', text: `ALREADY CHOSEN image ${k + 1} (for duplicate checking only, do not score it):` }, { type: 'image', source: { type: 'url', url: u } }]);
  const run = (list, withPrior = true) => structured(env, { system: VERIFY_SYSTEM, schema: VERIFY_SCHEMA, effort: 'low', content: [header, ...(withPrior ? prior : []), ...list.flatMap(blocks)] });
  const indexed = candidates.map((c, i) => ({ ...c, _i: i }));
  try {
    return (await run(indexed)).results;
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    const out = [];
    for (const c of indexed) {
      try { out.push(...(await run([c], false)).results); }
      catch (e2) { out.push({ index: c._i, accept: false, right_subject: false, right_kind: false, composition_ok: false, duplicate: false, quality: 'poor', score: 0, reason: 'The image could not be opened for checking.' }); }
    }
    return out;
  }
}

export async function moreQueries(env, item, tried, rejectedReasons) {
  const r = await structured(env, {
    system: 'You write image search queries. Return 3 new, different, specific queries for the subject that avoid the problems listed.',
    schema: { type: 'object', additionalProperties: false, required: ['queries'], properties: { queries: { type: 'array', items: { type: 'string' } } } },
    effort: 'low', maxTokens: 4000,
    content: [{ type: 'text', text: `Subject: ${item.subject}\nmust_show: ${item.must_show}\nmust_not_show: ${item.must_not_show}\nAlready tried: ${tried.join(' ; ')}\nWhy results were rejected: ${rejectedReasons.slice(0, 8).join(' ; ')}` }]
  });
  return r.queries.filter(q => !tried.includes(q)).slice(0, 3);
}
