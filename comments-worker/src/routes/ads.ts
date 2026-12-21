/* comments-worker/src/routes/ads.ts — live Lérins Press book catalogue sync,
   public catalogue read, same-origin cover/card proxy, and admin refresh.

   Only released, on-sale titles in https://lerinspress.com/rss.xml
   are ever advertised; https://lerinspress.com/schedule/ (and its
   referenced catalogue JSON when present) supplies release-schedule ranking
   and collection metadata. */
import * as Ads from '../../../purescript/output/Domain.Ads/index.js';
import * as Links from '../../../purescript/output/Domain.Links/index.js';
import {
  adminGated,
  adsSettingsFrom,
  getAppSettings,
  json,
  sniffImage,
  throttle,
} from '../lib.ts';
import type { AdsSettings } from '../lib.ts';
import type { Env } from '../env.ts';

const PRESS_ORIGIN = Links.pressOrigin;
const PRESS_UA = 'Mozilla/5.0 (compatible; MereCatholicity/1.0; +https://merecatholicity.com)';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,120}$/;
const CARD_RE = /^\/cards\/[a-z0-9][a-z0-9._-]{0,140}\.jpg$/;
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const MEM_CACHE_SECS = 300;
const ADS_CACHE_KEY = 'ads_catalog_cache';

const COLLECTION_NAMES: Record<string, string> = {
  'lerins-newman': 'Lérins Newman',
  'lerins-fathers': 'Lérins Fathers',
  'lerins-devotions': 'Lérins Devotions',
  'lerins-reformation': 'Lérins Reformation',
  'lerins-america': 'Lérins America',
  'lerins-classics': 'Lérins Classics',
  'lerins-chesterton': 'Lérins Chesterton',
  'lerins-macdonald': 'Lérins MacDonald',
  'lerins-schoolhouse': 'Lérins Schoolhouse',
  'lerins-hidden-books': 'Lérins Hidden Books',
  miscellaneous: 'Lérins Press',
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  rsquo: '\u2019',
  lsquo: '\u2018',
  ldquo: '\u201c',
  rdquo: '\u201d',
  hellip: '\u2026',
  eacute: '\u00e9',
  Eacute: '\u00c9',
};

type CachedAdItem = {
  slug: string;
  title: string;
  author: string;
  collection: string;
  collectionName: string;
  seriesNo: number;
  description: string;
  url: string;
  cover: string;
  released: string;
  scheduleRank: number;
  card: string;
};

type PublicAdItem = {
  slug: string;
  title: string;
  author: string;
  collection: string;
  collectionName: string;
  seriesNo: number;
  description: string;
  url: string;
  cover: string;
  released: string;
  scheduleRank: number;
  hasCard: boolean;
};

type AdsCatalogSnapshot = {
  totalScheduled: number;
  revised: string;
  fetchedAt: number;
  items: CachedAdItem[];
};

type RssEntry = {
  slug: string;
  title: string;
  author: string;
  description: string;
  released: string;
  cover: string;
};

type CatTitleEntry = {
  slug: string;
  title: string;
  author: string;
  hasAuthor: boolean;
  collection: string;
  seriesNo: number;
  cover: string;
  released: string;
  card: string;
};

type CatEnrichment = {
  titles: Map<string, CatTitleEntry>;
  collections: Map<string, string>;
  rankMap: Map<string, number>;
  totalScheduled: number;
  revised: string;
};

const EMPTY_SNAPSHOT: AdsCatalogSnapshot = {
  totalScheduled: 0,
  revised: '',
  fetchedAt: 0,
  items: [],
};

let memSnap: AdsCatalogSnapshot | null = null;
let memAt = 0;
let refreshInFlight: Promise<AdsCatalogSnapshot> | null = null;

export function resetAdsCache(): void {
  memSnap = null;
  memAt = 0;
  refreshInFlight = null;
}

function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return whole;
    }
    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return whole;
    }
    const named = NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : whole;
  });
}

function stripCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function cleanXmlText(raw: string): string {
  return decodeEntities(stripCdata(raw).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIsoDate(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

/* The feed is the press's own, reached by the binding, so a title is known by its path: the host in
   it is whichever address the press was built for (2026-12-21, lerinspress.com). */
function parseRssItems(xml: string): RssEntry[] {
  const out: RssEntry[] = [];
  const seen = new Set<string>();
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1] || '';
    const linkMatch = /<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block);
    const linkText = linkMatch ? stripCdata(linkMatch[1]).trim() : '';
    const slugMatch = /^https:\/\/[^/]+\/titles\/([a-z0-9][a-z0-9-]{0,120})\/?$/i.exec(linkText);
    if (!slugMatch) continue;
    const slug = slugMatch[1].toLowerCase();
    if (!SLUG_RE.test(slug) || seen.has(slug)) continue;
    seen.add(slug);

    const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block);
    const title = titleMatch ? cleanXmlText(titleMatch[1]) : slug;

    const creatorMatch = /<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(block);
    const author = creatorMatch ? cleanXmlText(creatorMatch[1]) : '';

    const descMatch = /<description\b[^>]*>([\s\S]*?)<\/description>/i.exec(block);
    const description = descMatch ? cleanXmlText(descMatch[1]) : '';

    const pubMatch = /<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block);
    const released = pubMatch ? parseIsoDate(cleanXmlText(pubMatch[1])) : '';

    const encMatch = /<enclosure\b[^>]*\burl=["']https:\/\/[^/\"']+\/covers\/([a-z0-9][a-z0-9-]{0,120})\.jpg["']/i.exec(block);
    const coverCandidate = encMatch ? encMatch[1].toLowerCase() : '';
    const cover = SLUG_RE.test(coverCandidate) ? coverCandidate : slug;

    out.push({ slug, title, author, description, released, cover });
  }
  return out;
}

function parseScheduleHtml(html: string): {
  revised: string;
  rankMap: Map<string, number>;
  totalScheduled: number;
  cataloguePath: string;
} {
  let revised = '';
  const revMatch = /Revised\s+([A-Za-z]+\s+\d{1,2},\s+\d{4}|\d{4}-\d{2}-\d{2})/i.exec(html);
  if (revMatch) {
    const rawRev = revMatch[1].trim();
    revised = parseIsoDate(rawRev + (rawRev.includes('-') ? '' : ' UTC')) || rawRev;
  }

  const rankMap = new Map<string, number>();
  const artMatch = /<article\b[^>]*\bclass=["'][^"']*\bschedule\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/i.exec(html);
  if (artMatch) {
    const hrefRe = /href=["']\/titles\/([a-z0-9][a-z0-9-]{0,120})\/?["']/gi;
    let hm: RegExpExecArray | null;
    while ((hm = hrefRe.exec(artMatch[1])) !== null) {
      const slug = hm[1].toLowerCase();
      if (SLUG_RE.test(slug) && !rankMap.has(slug)) {
        rankMap.set(slug, rankMap.size);
      }
    }
  }

  const catMatch = /data-catalogue=["'](\/assets\/catalogue-[a-f0-9]+\.json)["']/i.exec(html);
  const cataloguePath = catMatch ? catMatch[1] : '';

  return {
    revised,
    rankMap,
    totalScheduled: rankMap.size,
    cataloguePath,
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function extractSlugFromSlot(raw: unknown): string {
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    return SLUG_RE.test(s) ? s : '';
  }
  if (isRecord(raw) && typeof raw.slug === 'string') {
    const s = raw.slug.trim().toLowerCase();
    return SLUG_RE.test(s) ? s : '';
  }
  return '';
}

function parseCatalogueJson(raw: unknown): CatEnrichment | null {
  if (!isRecord(raw)) return null;
  const collections = new Map<string, string>();
  if (isRecord(raw.press)) {
    const rawCols = raw.press.collections;
    if (Array.isArray(rawCols)) {
      for (const c of rawCols) {
        if (!isRecord(c) || typeof c.slug !== 'string') continue;
        const slug = c.slug.trim().toLowerCase();
        const name = typeof c.name === 'string' ? c.name.trim()
          : (typeof c.title === 'string' ? c.title.trim() : '');
        if (slug && name) collections.set(slug, name);
      }
    } else if (isRecord(rawCols)) {
      for (const [k, v] of Object.entries(rawCols)) {
        const slug = k.trim().toLowerCase();
        if (typeof v === 'string' && v.trim()) {
          collections.set(slug, v.trim());
        } else if (isRecord(v)) {
          const name = typeof v.name === 'string' ? v.name.trim()
            : (typeof v.title === 'string' ? v.title.trim() : '');
          if (slug && name) collections.set(slug, name);
        }
      }
    }
  }

  const titles = new Map<string, CatTitleEntry>();
  const addTitle = (t: unknown, keyHint?: string) => {
    if (!isRecord(t)) return;
    const slugRaw = typeof t.slug === 'string' ? t.slug : (keyHint || '');
    const slug = slugRaw.trim().toLowerCase();
    if (!SLUG_RE.test(slug)) return;
    const title = typeof t.title === 'string' ? t.title.trim() : '';
    const hasAuthor = typeof t.author === 'string';
    const author = hasAuthor ? (t.author as string).trim() : '';
    let colSlug = 'miscellaneous';
    let seriesNo = 0;
    if (typeof t.collection === 'string' && t.collection.trim()) {
      colSlug = t.collection.trim().toLowerCase();
    } else if (isRecord(t.collection)) {
      if (typeof t.collection.slug === 'string' && t.collection.slug.trim()) {
        colSlug = t.collection.slug.trim().toLowerCase();
      }
      if (typeof t.collection.no === 'number' && Number.isFinite(t.collection.no)) {
        seriesNo = Math.max(0, Math.floor(t.collection.no));
      }
    }
    const rawCover = typeof t.cover === 'string' ? t.cover.trim().toLowerCase() : '';
    const cover = SLUG_RE.test(rawCover) ? rawCover : '';
    const released = typeof t.released === 'string' ? t.released.trim() : '';
    const rawCard = typeof t.card === 'string' ? t.card.trim() : '';
    const card = CARD_RE.test(rawCard) ? rawCard : '';
    titles.set(slug, { slug, title, author, hasAuthor, collection: colSlug, seriesNo, cover, released, card });
  };

  if (Array.isArray(raw.titles)) {
    for (const t of raw.titles) addTitle(t);
  } else if (isRecord(raw.titles)) {
    for (const [k, t] of Object.entries(raw.titles)) addTitle(t, k);
  }

  const rankMap = new Map<string, number>();
  let revised = '';
  if (isRecord(raw.schedule)) {
    if (typeof raw.schedule.revised === 'string' && raw.schedule.revised.trim()) {
      const r = raw.schedule.revised.trim();
      revised = parseIsoDate(r + (r.includes('-') ? '' : ' UTC')) || r;
    }
    if (Array.isArray(raw.schedule.weeks)) {
      const pushSlot = (slot: unknown) => {
        if (Array.isArray(slot)) {
          for (const entry of slot) {
            const s = extractSlugFromSlot(entry);
            if (s && !rankMap.has(s)) rankMap.set(s, rankMap.size);
          }
        } else {
          const s = extractSlugFromSlot(slot);
          if (s && !rankMap.has(s)) rankMap.set(s, rankMap.size);
        }
      };
      for (const week of raw.schedule.weeks) {
        if (!isRecord(week)) continue;
        pushSlot(week.hardcover);
        pushSlot(week.paper ?? week.paperback);
      }
    }
  }

  return {
    titles,
    collections,
    rankMap,
    totalScheduled: rankMap.size,
    revised,
  };
}

function publicItem(it: CachedAdItem): PublicAdItem {
  return {
    slug: it.slug,
    title: it.title,
    author: it.author,
    collection: it.collection,
    collectionName: it.collectionName,
    seriesNo: it.seriesNo,
    description: it.description,
    url: it.url,
    cover: it.cover,
    released: it.released,
    scheduleRank: it.scheduleRank,
    hasCard: Boolean(it.card),
  };
}

function parseSnapshotJson(raw: string): AdsCatalogSnapshot | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.items)) return null;
    const totalScheduled = typeof parsed.totalScheduled === 'number' && Number.isFinite(parsed.totalScheduled)
      ? Math.max(0, Math.floor(parsed.totalScheduled))
      : 0;
    const revised = typeof parsed.revised === 'string' ? parsed.revised : '';
    const fetchedAt = typeof parsed.fetchedAt === 'number' && Number.isFinite(parsed.fetchedAt)
      ? Math.max(0, Math.floor(parsed.fetchedAt))
      : 0;
    const items: CachedAdItem[] = [];
    for (const el of parsed.items) {
      if (!isRecord(el) || typeof el.slug !== 'string' || !SLUG_RE.test(el.slug)) continue;
      const slug = el.slug.toLowerCase();
      const coverRaw = typeof el.cover === 'string' ? el.cover.toLowerCase() : '';
      const cover = SLUG_RE.test(coverRaw) ? coverRaw : slug;
      const cardRaw = typeof el.card === 'string' ? el.card.trim() : '';
      const card = CARD_RE.test(cardRaw) ? cardRaw : '';
      items.push({
        slug,
        title: typeof el.title === 'string' ? el.title : slug,
        author: typeof el.author === 'string' ? el.author : '',
        collection: typeof el.collection === 'string' ? el.collection : 'miscellaneous',
        collectionName: typeof el.collectionName === 'string' ? el.collectionName : 'Lérins Press',
        seriesNo: typeof el.seriesNo === 'number' && Number.isFinite(el.seriesNo) ? Math.floor(el.seriesNo) : 0,
        description: typeof el.description === 'string' ? el.description : '',
        url: typeof el.url === 'string' ? el.url : `${PRESS_ORIGIN}/titles/${slug}/`,
        cover,
        released: typeof el.released === 'string' ? el.released : '',
        scheduleRank: typeof el.scheduleRank === 'number' && Number.isFinite(el.scheduleRank) ? Math.floor(el.scheduleRank) : -1,
        card,
      });
    }
    return { totalScheduled, revised, fetchedAt, items };
  } catch {
    return null;
  }
}

async function pressFetch(env: Env, path: string, accept: string, timeoutMs: number): Promise<Response> {
  let curUrl = `${PRESS_ORIGIN}${path}`;
  for (let hop = 0; hop <= 2; hop++) {
    const init: RequestInit = {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: accept, 'User-Agent': PRESS_UA },
    };
    const res = env.PRESS
      ? await env.PRESS.fetch(new Request(curUrl, init))
      : await fetch(curUrl, init);
    if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308) {
      if (hop >= 2) return res;
      const loc = res.headers.get('location');
      if (!loc) return res;
      let nextUrl: URL;
      try { nextUrl = new URL(loc, curUrl); } catch { return res; }
      if (nextUrl.origin !== PRESS_ORIGIN) return res;
      try { await res.body?.cancel(); } catch { /* ignore */ }
      curUrl = nextUrl.href;
      continue;
    }
    return res;
  }
  throw new Error(`Too many redirects for ${path}`);
}

async function fetchPressText(env: Env, path: string, accept: string): Promise<string> {
  const res = await pressFetch(env, path, accept, 8000);
  if (!res.ok) throw new Error(`Upstream ${path} returned ${res.status}`);
  return await res.text();
}

async function runPressSync(env: Env): Promise<AdsCatalogSnapshot> {
  const [rssXml, scheduleHtml] = await Promise.all([
    fetchPressText(env, '/rss.xml', 'application/rss+xml, application/xml, text/xml'),
    fetchPressText(env, '/schedule/', 'text/html, application/xhtml+xml'),
  ]);

  const rssItems = parseRssItems(rssXml);
  const sched = parseScheduleHtml(scheduleHtml);

  let cat: CatEnrichment | null = null;
  if (sched.cataloguePath) {
    try {
      const catText = await fetchPressText(env, sched.cataloguePath, 'application/json');
      cat = parseCatalogueJson(JSON.parse(catText) as unknown);
    } catch {
      cat = null;
    }
  }

  const rankMap = cat && cat.rankMap.size > 0 ? cat.rankMap : sched.rankMap;
  const totalScheduled = cat && cat.totalScheduled > 0 ? cat.totalScheduled : sched.totalScheduled;
  const revised = (cat && cat.revised) || sched.revised;
  const now = Math.floor(Date.now() / 1000);

  /* CRITICAL: rss.xml is the sole authority on released books. Never include a
     catalogue/schedule entry that is not present in rssItems. */
  const items: CachedAdItem[] = rssItems.map((rss) => {
    const rich = cat ? cat.titles.get(rss.slug) : undefined;
    const scheduleRank = rankMap.has(rss.slug) ? (rankMap.get(rss.slug) as number) : -1;
    if (rich) {
      const colSlug = rich.collection || 'miscellaneous';
      const collectionName = cat?.collections.get(colSlug) || 'Originals';
      return {
        slug: rss.slug,
        title: rich.title || rss.title,
        author: rich.hasAuthor ? rich.author : rss.author,
        collection: colSlug,
        collectionName,
        seriesNo: rich.seriesNo,
        description: rss.description,
        url: `${PRESS_ORIGIN}/titles/${rss.slug}/`,
        cover: rich.cover || rss.cover,
        released: rich.released || rss.released,
        scheduleRank,
        card: rich.card,
      };
    }
    const collection = Ads.inferCollection({
      slug: rss.slug,
      author: rss.author,
      title: rss.title,
      description: rss.description,
    });
    return {
      slug: rss.slug,
      title: rss.title,
      author: rss.author,
      collection,
      collectionName: COLLECTION_NAMES[collection] || 'Lérins Press',
      seriesNo: 0,
      description: rss.description,
      url: `${PRESS_ORIGIN}/titles/${rss.slug}/`,
      cover: rss.cover,
      released: rss.released,
      scheduleRank,
      card: '',
    };
  });

  const snap: AdsCatalogSnapshot = { totalScheduled, revised, fetchedAt: now, items };
  await env.DB.prepare(
    "INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES (?1, ?2, ?3, 'ads-sync') " +
    "ON CONFLICT(k) DO UPDATE SET v = ?2, updated_at = ?3, updated_by = 'ads-sync'",
  ).bind(ADS_CACHE_KEY, JSON.stringify(snap), now).run();

  memSnap = snap;
  memAt = now;
  return snap;
}

export async function syncPressCatalog(env: Env): Promise<AdsCatalogSnapshot> {
  if (refreshInFlight) return await refreshInFlight;
  const p = runPressSync(env).finally(() => {
    refreshInFlight = null;
  });
  refreshInFlight = p;
  return await p;
}

async function readCachedSnapshot(env: Env): Promise<AdsCatalogSnapshot | null> {
  const now = Math.floor(Date.now() / 1000);
  if (memSnap && now - memAt < MEM_CACHE_SECS) {
    return memSnap;
  }
  try {
    const row = await env.DB.prepare('SELECT v FROM app_settings WHERE k = ?1')
      .bind(ADS_CACHE_KEY)
      .first<{ v: string | null }>();
    if (row && row.v) {
      const parsed = parseSnapshotJson(row.v);
      if (parsed) {
        memSnap = parsed;
        memAt = now;
        return parsed;
      }
    }
  } catch { /* fall through */ }
  return null;
}

async function fetchCoverImage(env: Env, path: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  try {
    const res = await pressFetch(env, path, 'image/webp,image/jpeg,image/png,*/*', 5000);
    if (!res.ok) return null;
    const clRaw = res.headers.get('content-length');
    if (clRaw !== null) {
      const cl = Number(clRaw);
      if (Number.isFinite(cl) && cl > MAX_COVER_BYTES) return null;
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > MAX_COVER_BYTES) return null;
    const bytes = new Uint8Array(ab);
    const sniffed = sniffImage(bytes);
    if (!sniffed) return null;
    if (sniffed.mime !== 'image/webp' && sniffed.mime !== 'image/jpeg' && sniffed.mime !== 'image/png') {
      return null;
    }
    return { bytes, mime: sniffed.mime };
  } catch {
    return null;
  }
}

/* GET /api/comments/ads — public released-books catalogue & ad settings. */
export async function handleAdsGet(
  request: Request,
  env: Env,
  ctx?: ExecutionContext,
): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!(await throttle(env, 'READ_LIMIT', ip))) {
    return json({ ok: false, error: 'Too many requests. Slow down.' }, 429);
  }

  const s = await getAppSettings(env);
  const settings: AdsSettings = adsSettingsFrom(s);
  const now = Math.floor(Date.now() / 1000);

  let snap = await readCachedSnapshot(env);
  if (!snap) {
    try {
      snap = await syncPressCatalog(env);
    } catch {
      snap = EMPTY_SNAPSHOT;
    }
  } else if (now - snap.fetchedAt >= settings.refreshMins * 60 && !refreshInFlight) {
    const bg = syncPressCatalog(env).catch(() => {});
    if (ctx) ctx.waitUntil(bg);
  }

  return json({
    ok: true,
    settings,
    totalScheduled: snap.totalScheduled,
    revised: snap.revised,
    fetchedAt: snap.fetchedAt,
    items: settings.enabled ? snap.items.map(publicItem) : [],
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

/* GET /api/comments/ads/cover — same-origin proxy for released book covers
   (or 1200x630 OG social cards when ?kind=card). */
export async function handleAdsCover(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!(await throttle(env, 'READ_LIMIT', ip))) {
    return new Response('Too many requests.', { status: 429 });
  }

  const slug = (url.searchParams.get('slug') || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) {
    return new Response('Not found.', { status: 404 });
  }

  const edgeCache = typeof caches !== 'undefined' && caches && caches.default ? caches.default : null;
  if (edgeCache && typeof edgeCache.match === 'function') {
    try {
      const hit = await edgeCache.match(request);
      if (hit) return hit;
    } catch { /* cache is best-effort */ }
  }

  let snap = await readCachedSnapshot(env);
  if (!snap) {
    try {
      snap = await syncPressCatalog(env);
    } catch {
      snap = EMPTY_SNAPSHOT;
    }
  }

  const item = snap.items.find((it) => it.slug === slug);
  if (!item || !SLUG_RE.test(item.cover)) {
    return new Response('Not found.', { status: 404 });
  }

  const kind = (url.searchParams.get('kind') || '').trim().toLowerCase();
  let img: { bytes: Uint8Array; mime: string } | null = null;
  if (kind === 'card' && item.card && CARD_RE.test(item.card)) {
    img = await fetchCoverImage(env, item.card);
  }
  if (!img) {
    img = await fetchCoverImage(env, `/covers/${item.cover}-360.webp`);
  }
  if (!img) {
    img = await fetchCoverImage(env, `/covers/${item.cover}.jpg`);
  }
  if (!img) {
    return new Response('Not found.', { status: 404 });
  }

  const resp = new Response(img.bytes, {
    status: 200,
    headers: {
      'Content-Type': img.mime,
      'Cache-Control': 'public, max-age=604800, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });

  if (edgeCache && typeof edgeCache.put === 'function') {
    const p = Promise.resolve().then(() => edgeCache.put(request, resp.clone())).catch(() => {});
    if (ctx) ctx.waitUntil(p);
    else await p;
  }

  return resp;
}

/* POST /api/comments/admin/ads/refresh — admin-gated live sync from press. */
export async function handleAdminAdsRefresh(
  request: Request,
  env: Env,
): Promise<Response> {
  const pre = await adminGated(request, env, { bucket: 'POST_LIMIT' });
  if (pre instanceof Response) return pre;

  let snap: AdsCatalogSnapshot;
  try {
    snap = await syncPressCatalog(env);
  } catch {
    return json({ ok: false, error: 'Could not sync from lerinspress.com.' }, 502);
  }

  const settings = adsSettingsFrom(await getAppSettings(env));
  const topTierCount = snap.items.filter((it) =>
    Ads.isTopTierRank(it.scheduleRank)(snap.totalScheduled)(settings.topSchedulePct),
  ).length;

  return json({
    ok: true,
    count: snap.items.length,
    topTierCount,
    totalScheduled: snap.totalScheduled,
    revised: snap.revised,
    fetchedAt: snap.fetchedAt,
    items: snap.items.map(publicItem),
  }, 200);
}
