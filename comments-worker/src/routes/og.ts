/* comments-worker/src/routes/og.ts — hardened Open Graph link unfurl & raster image proxy.
   Public posts (forum, feed, member walls) share a D1 metadata cache (`og_cache`),
   AI-screen fetched titles/descriptions/images, and serve images through
   `/api/comments/og/image?h=<urlHash>`. Private E2E DM previews (`ephemeral: true`)
   write nothing to `og_cache`, skip AI screening, and mint a short-lived
   HMAC-signed proxy URL (`/api/comments/og/image?u=...&exp=...&sig=...`). */
import * as Links from '../../../purescript/output/Domain.Links/index.js';
import * as Og from '../../../purescript/output/Domain.Og/index.js';
import { inList } from '../db.ts';
import {
  blockedReason,
  getAppSettings,
  isAdminHash,
  isTrusted,
  json,
  keyFloor,
  mediaScanEnabled,
  screen,
  screenImage,
  sha256hex,
  siteBase,
  sniffImage,
  throttle,
} from '../lib.ts';
import type { Body } from '../lib.ts';
import type { Env } from '../env.ts';

type OgCacheRow = {
  url_hash: string;
  url: string;
  ok: number;
  title: string;
  description: string;
  site_name: string;
  domain: string;
  image_url: string | null;
  image_ok: number;
  fetched_at: number;
};

type OgCard = {
  url: string;
  title: string;
  description: string;
  site_name: string;
  domain: string;
  image: string | null;
};

type SafeFetchResult =
  | { ok: true; finalUrl: string; contentType: string; bytes: Uint8Array }
  | { ok: false };

const OG_UA = 'MereCatholicityLinkPreview/1.0 (+https://merecatholicity.com)';
const HEAD_CLOSE_RE = /<\/head\s*>/i;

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
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  laquo: '\u00ab',
  raquo: '\u00bb',
  bull: '\u2022',
  middot: '\u00b7',
};

function decodeHtmlEntities(raw: string): string {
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
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : whole;
  });
}

function isHtmlContentType(ct: string): boolean {
  return ct === 'text/html' || ct === 'application/xhtml+xml';
}

function concatChunks(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/* SSRF-hardened streaming fetch: validates initial URL and every manual
   redirect hop through Domain.Og.validateFetchUrl, caps redirects and bytes,
   and cancels HTML streams as soon as </head> is seen. */
async function fetchSafeBytes(
  env: Env,
  startUrl: string,
  maxBytes: number,
  accept: string,
  stopOnHeadClose: boolean,
): Promise<SafeFetchResult> {
  const initial = Og.validateFetchUrl(startUrl);
  if (!initial.ok) return { ok: false };
  let curUrl = initial.url;

  for (let hop = 0; hop <= Og.maxRedirects; hop++) {
    let res: Response;
    try {
      const init: RequestInit = {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(4000),
        headers: {
          Accept: accept,
          'User-Agent': OG_UA,
        },
      };
      const isPress = Boolean(env.PRESS) && Links.isPressHost(curUrl);
      res = isPress && env.PRESS
        ? await env.PRESS.fetch(new Request(curUrl, init))
        : await fetch(curUrl, init);
    } catch {
      return { ok: false };
    }

    if (res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      if (hop >= Og.maxRedirects) return { ok: false };
      const loc = res.headers.get('location');
      if (!loc) return { ok: false };
      let nextHref = '';
      try { nextHref = new URL(loc, curUrl).href; } catch { return { ok: false }; }
      const nextV = Og.validateFetchUrl(nextHref);
      if (!nextV.ok) return { ok: false };
      curUrl = nextV.url;
      continue;
    }

    if (res.status !== 200) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      return { ok: false };
    }

    const clRaw = res.headers.get('content-length');
    if (clRaw !== null && !stopOnHeadClose) {
      const cl = Number(clRaw);
      if (Number.isFinite(cl) && cl > maxBytes) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        return { ok: false };
      }
    }

    const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    let bytes: Uint8Array;
    if (res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      const decoder = stopOnHeadClose ? new TextDecoder() : null;
      let tail = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          const remaining = maxBytes - total;
          if (value.byteLength > remaining) {
            if (!stopOnHeadClose) {
              await reader.cancel().catch(() => {});
              return { ok: false };
            }
            const slice = value.subarray(0, remaining);
            chunks.push(slice);
            total += slice.byteLength;
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
          total += value.byteLength;
          if (stopOnHeadClose && decoder) {
            tail += decoder.decode(value, { stream: true });
            if (HEAD_CLOSE_RE.test(tail)) {
              await reader.cancel().catch(() => {});
              break;
            }
            if (tail.length > 64) tail = tail.slice(-64);
          }
          if (total >= maxBytes) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      } catch {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      bytes = concatChunks(chunks, total);
    } else {
      let ab: ArrayBuffer;
      try { ab = await res.arrayBuffer(); } catch { return { ok: false }; }
      if (!stopOnHeadClose && ab.byteLength > maxBytes) return { ok: false };
      bytes = new Uint8Array(ab, 0, Math.min(ab.byteLength, maxBytes));
    }

    return { ok: true, finalUrl: curUrl, contentType, bytes };
  }
  return { ok: false };
}

function parseOgHtml(
  bytes: Uint8Array,
  finalUrl: string,
  canonicalStartUrl: string,
): { clean: ReturnType<typeof Og.sanitizeMeta>; imageUrl: string | null } {
  const html = new TextDecoder().decode(bytes);
  const headClose = html.search(HEAD_CLOSE_RE);
  const head = headClose !== -1 ? html.slice(0, headClose) : html;

  const meta = new Map<string, string>();
  const metaRe = /<meta\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = metaRe.exec(head)) !== null) {
    const attrText = m[1] || '';
    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(attrText)) !== null) {
      const k = String(a[1] || '').toLowerCase();
      const rawVal = a[2] ?? a[3] ?? a[4] ?? '';
      attrs[k] = decodeHtmlEntities(rawVal);
    }
    const key = String(attrs.property || attrs.name || '').toLowerCase().trim();
    const content = attrs.content != null ? attrs.content : '';
    if (key && content.trim() && !meta.has(key)) {
      meta.set(key, content);
    }
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head);
  const titleTag = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';

  const title = meta.get('og:title') || meta.get('twitter:title') || titleTag || '';
  const description = meta.get('og:description') || meta.get('twitter:description') || meta.get('description') || '';
  const siteName = meta.get('og:site_name') || meta.get('twitter:site') || '';
  const rawImg = meta.get('og:image') || meta.get('og:image:url') || meta.get('twitter:image') || meta.get('twitter:image:src') || '';

  let imageUrl: string | null = null;
  if (rawImg.trim()) {
    try {
      const resolved = new URL(rawImg.trim(), finalUrl).href;
      const imgV = Og.validateFetchUrl(resolved);
      if (imgV.ok) imageUrl = imgV.url;
    } catch { /* ignore malformed og:image */ }
  }

  const clean = Og.sanitizeMeta({
    url: canonicalStartUrl,
    title,
    description,
    siteName,
  });
  return { clean, imageUrl };
}

/* Raster-only sniff (PNG, JPEG, WebP, GIF87a/89a) with minimum 32x32
   dimensions to block SVG XSS and 1x1 tracking pixels. */
function sniffOgImage(bytes: Uint8Array): { mime: string; width: number; height: number } | null {
  const base = sniffImage(bytes);
  if (base) {
    return base.width >= Og.minImgDim && base.height >= Og.minImgDim ? base : null;
  }
  if (
    bytes.length > 10 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    return width >= Og.minImgDim && height >= Og.minImgDim ? { mime: 'image/gif', width, height } : null;
  }
  return null;
}

async function ogHmacKey(env: Env): Promise<CryptoKey> {
  const material = 'mc-og-img-v1:' + (env.PUBLIC_ID_PEPPER || env.TURNSTILE_SECRET || 'mc-local-og');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(material),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

async function signOgImg(env: Env, imageUrl: string, exp: number): Promise<string> {
  const key = await ogHmacKey(env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(imageUrl + '|' + exp));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length !== 64) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function ogImageResponse(bytes: Uint8Array, mime: string, cacheControl: string): Response {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': mime,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

async function warmEdgeCache(cacheUrl: string, resp: Response, ctx?: ExecutionContext): Promise<void> {
  try {
    if (typeof caches === 'undefined' || !caches || !caches.default || typeof caches.default.put !== 'function') return;
    const p = Promise.resolve().then(() => caches.default.put(cacheUrl, resp.clone())).catch(() => {});
    if (ctx) ctx.waitUntil(p);
    else await p;
  } catch { /* cache is best-effort */ }
}

function originFromRequest(request: Request, env: Env): string {
  try {
    const o = new URL(request.url).origin;
    if (o && o !== 'null') return o;
  } catch { /* fall back */ }
  return siteBase(env);
}

function rowToCard(row: OgCacheRow): OgCard {
  return {
    url: row.url,
    title: row.title,
    description: row.description,
    site_name: row.site_name,
    domain: row.domain,
    image: row.image_ok ? ('/api/comments/og/image?h=' + row.url_hash) : null,
  };
}

async function warmOgUrl(
  env: Env,
  canonicalUrl: string,
  urlHash: string,
  now: number,
  origin?: string,
  ctx?: ExecutionContext,
  bypassAi = false,
): Promise<OgCacheRow> {
  const row: OgCacheRow = {
    url_hash: urlHash,
    url: canonicalUrl,
    ok: 0,
    title: '',
    description: '',
    site_name: '',
    domain: '',
    image_url: null,
    image_ok: 0,
    fetched_at: now,
  };

  const htmlRes = await fetchSafeBytes(env, canonicalUrl, Og.maxHtmlBytes, 'text/html,application/xhtml+xml', true);
  if (htmlRes.ok && isHtmlContentType(htmlRes.contentType)) {
    const parsed = parseOgHtml(htmlRes.bytes, htmlRes.finalUrl, canonicalUrl);
    if (parsed.clean.ok) {
      const screenText = [parsed.clean.title, parsed.clean.description, parsed.clean.siteName].filter(Boolean).join('\n');
      const { status, verdict } = await screen(env, screenText, bypassAi);
      if (status === 'live' || verdict === 'ai-error') {
        row.ok = 1;
        row.title = parsed.clean.title;
        row.description = parsed.clean.description;
        row.site_name = parsed.clean.siteName;
        row.domain = parsed.clean.domain;

        if (parsed.imageUrl) {
          row.image_url = parsed.imageUrl;
          const imgRes = await fetchSafeBytes(env, parsed.imageUrl, Og.maxImgBytes, 'image/*', false);
          if (imgRes.ok) {
            const img = sniffOgImage(imgRes.bytes);
            if (img) {
              const settings = await getAppSettings(env);
              const scanImg = !bypassAi && (mediaScanEnabled(settings, 'wall') || mediaScanEnabled(settings, 'board'));
              const safeImg = !scanImg || (await screenImage(env, imgRes.bytes));
              if (safeImg) {
                row.image_ok = 1;
                const resp = ogImageResponse(imgRes.bytes, img.mime, 'public, max-age=86400');
                const base = origin || siteBase(env);
                await warmEdgeCache(base + '/api/comments/og/image?h=' + urlHash, resp, ctx);
              }
            }
          }
        }
      }
    }
  }

  await env.DB.prepare(
    'INSERT OR REPLACE INTO og_cache (url_hash, url, ok, title, description, site_name, domain, image_url, image_ok, fetched_at) ' +
    'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)',
  ).bind(
    row.url_hash,
    row.url,
    row.ok,
    row.title,
    row.description,
    row.site_name,
    row.domain,
    row.image_url,
    row.image_ok,
    row.fetched_at,
  ).run();

  return row;
}

/* Parse an author's link-preview preference from a post/edit payload:
   - null: automatic best-card resolution across URLs in body
   - "": explicitly dismissed via × (display no link preview)
   - "https://...": canonical URL validated to exist in Og.extractUrls(body) */
export function parseOgChoiceInput(body: string, rawOgUrl: unknown): string | null {
  const res = Og.sanitizeOgChoice({
    body: String(body || ''),
    hasChoice: rawOgUrl !== undefined && rawOgUrl !== null,
    choice: typeof rawOgUrl === 'string' ? rawOgUrl : '',
  });
  return res.explicit ? res.url : null;
}

/* Best-effort background cache pre-warmer called on live public posts/edits. */
export async function warmOgForBody(
  env: Env,
  body: string,
  origin?: string,
  ctx?: ExecutionContext,
  authorTrusted = false,
  ogChoice: string | null = null,
): Promise<void> {
  try {
    if (ogChoice === '') return;
    const urls = ogChoice ? [ogChoice] : Og.extractUrls(String(body || ''));
    if (!urls.length) return;
    const now = Math.floor(Date.now() / 1000);
    for (const rawUrl of urls) {
      const v = Og.validateFetchUrl(rawUrl);
      if (!v.ok) continue;
      const bypassAi = v.ownHost || authorTrusted;
      const urlHash = await sha256hex(v.url);
      const existing = await env.DB.prepare(
        'SELECT ok, fetched_at FROM og_cache WHERE url_hash = ?1',
      ).bind(urlHash).first<{ ok: number; fetched_at: number }>();
      if (existing) {
        if (existing.ok) {
          if (now - existing.fetched_at < Og.cacheTtlSecs) continue;
        } else {
          if (!bypassAi && now - existing.fetched_at < Og.negTtlSecs) continue;
        }
      }
      await warmOgUrl(env, v.url, urlHash, now, origin, ctx, bypassAi);
    }
  } catch { /* background warm never fails a post */ }
}

/* POST /api/comments/og — batch link-preview metadata lookup/unfurl. */
export async function handleOg(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
  let data: Body;
  try {
    data = await request.json<Body>();
  } catch {
    return json({ ok: false, error: 'Bad request.' }, 400);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json({ ok: false, error: 'Bad request.' }, 400);
  }

  const ip = request.headers.get('CF-Connecting-IP') || '';
  const rawKey = data.key == null ? '' : String(data.key);
  if (!(await throttle(env, 'READ_LIMIT', ip, { key: rawKey }))) {
    return json({ ok: false, error: 'Too many requests. Slow down.' }, 429);
  }
  if (rawKey) {
    const floor = await keyFloor(env, 'READ_LIMIT', rawKey);
    if (floor) return floor;
  }

  const me = rawKey ? await sha256hex(rawKey) : '';
  const hasProfile = !!me && !!(await env.DB.prepare('SELECT 1 AS v FROM profiles WHERE hash = ?1').bind(me).first<{ v: number }>());
  const isAllowedMember = hasProfile && !(await blockedReason(env, me, ip));
  const requesterTrusted = isAllowedMember && ((await isTrusted(env, me)) || (await isAdminHash(env, me)));

  if (!Array.isArray(data.urls)) {
    return json({ ok: false, error: 'Bad request.' }, 400);
  }

  const validUrls: Array<{ url: string; ownHost: boolean }> = [];
  const seenUrls = new Set<string>();
  for (const raw of data.urls) {
    if (typeof raw !== 'string') continue;
    const v = Og.validateFetchUrl(raw);
    if (!v.ok || seenUrls.has(v.url)) continue;
    seenUrls.add(v.url);
    validUrls.push({ url: v.url, ownHost: v.ownHost });
    if (validUrls.length >= Og.maxBatch) break;
  }

  const reqOrigin = originFromRequest(request, env);
  const now = Math.floor(Date.now() / 1000);

  if (data.ephemeral === true) {
    if (!rawKey || !isAllowedMember) {
      return json({ ok: false, error: 'An identity is required.' }, 403);
    }
    if (!(await throttle(env, 'POST_LIMIT', ip, { key: rawKey }))) {
      return json({ ok: false, error: 'Too many requests. Slow down.' }, 429);
    }
    const postFloor = await keyFloor(env, 'POST_LIMIT', rawKey);
    if (postFloor) return postFloor;
    if (!validUrls.length) return json({ ok: true, cards: [] }, 200);

    const settled = await Promise.all(validUrls.map(async (target): Promise<OgCard | null> => {
      const htmlRes = await fetchSafeBytes(env, target.url, Og.maxHtmlBytes, 'text/html,application/xhtml+xml', true);
      if (!htmlRes.ok || !isHtmlContentType(htmlRes.contentType)) {
        return null;
      }
      const parsed = parseOgHtml(htmlRes.bytes, htmlRes.finalUrl, target.url);
      if (!parsed.clean.ok) {
        return null;
      }

      let proxyPath: string | null = null;
      if (parsed.imageUrl) {
        const imgRes = await fetchSafeBytes(env, parsed.imageUrl, Og.maxImgBytes, 'image/*', false);
        if (imgRes.ok) {
          const img = sniffOgImage(imgRes.bytes);
          if (img) {
            const exp = now + 300;
            const sig = await signOgImg(env, parsed.imageUrl, exp);
            proxyPath = '/api/comments/og/image?u=' + encodeURIComponent(parsed.imageUrl) + '&exp=' + exp + '&sig=' + sig;
            const resp = ogImageResponse(imgRes.bytes, img.mime, 'private, max-age=300');
            await warmEdgeCache(reqOrigin + proxyPath, resp, ctx);
          }
        }
      }

      return {
        url: parsed.clean.url,
        title: parsed.clean.title,
        description: parsed.clean.description,
        site_name: parsed.clean.siteName,
        domain: parsed.clean.domain,
        image: proxyPath,
      };
    }));

    const cards = settled.filter((c): c is OgCard => c !== null);
    return json({ ok: true, cards }, 200);
  }

  if (!validUrls.length) return json({ ok: true, cards: [] }, 200);

  const hashes = await Promise.all(validUrls.map((u) => sha256hex(u.url)));
  const ph = inList(hashes.length);
  const cachedRes = await env.DB.prepare(
    'SELECT url_hash, url, ok, title, description, site_name, domain, image_url, image_ok, fetched_at ' +
    'FROM og_cache WHERE url_hash IN (' + ph + ')',
  ).bind(...hashes).all<OgCacheRow>();

  const byHash = new Map<string, OgCacheRow>();
  for (const r of (cachedRes.results || [])) {
    byHash.set(r.url_hash, r);
  }

  let coldCount = 0;
  let coldThrottled = false;
  const cards: OgCard[] = [];
  for (let i = 0; i < validUrls.length; i++) {
    const item = validUrls[i];
    const h = hashes[i];
    let row = byHash.get(h);
    const bypassAi = item.ownHost || requesterTrusted;
    const fresh = !!row && (row.ok ? (now - row.fetched_at < Og.cacheTtlSecs) : (!bypassAi && now - row.fetched_at < Og.negTtlSecs));
    if (!fresh && coldCount < Og.maxColdPerCall && (isAllowedMember || item.ownHost)) {
      if (!item.ownHost && !coldThrottled) {
        coldThrottled = true;
        if (await keyFloor(env, 'POST_LIMIT', rawKey)) break;
        if (!(await throttle(env, 'POST_LIMIT', ip, { key: rawKey }))) break;
      }
      coldCount++;
      row = await warmOgUrl(env, item.url, h, now, reqOrigin, ctx, bypassAi);
    }
    if (row && row.ok === 1) {
      cards.push(rowToCard(row));
    }
  }

  return json({ ok: true, cards }, 200);
}

/* GET /api/comments/og/image — raster-only image proxy (cached by hash or
   short-lived HMAC-signed ephemeral preview URL). */
export async function handleOgImage(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
): Promise<Response> {
  const ip = request.headers.get('CF-Connecting-IP') || '';
  if (!(await throttle(env, 'READ_LIMIT', ip))) {
    return new Response('Too many requests.', { status: 429 });
  }

  if (typeof caches !== 'undefined' && caches && caches.default && typeof caches.default.match === 'function') {
    try {
      const hit = await caches.default.match(request);
      if (hit) return hit;
    } catch { /* cache is best-effort */ }
  }

  const h = String(url.searchParams.get('h') || '');
  if (/^[0-9a-f]{64}$/.test(h)) {
    const notFound = () => new Response('not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
    const row = await env.DB.prepare(
      'SELECT image_url FROM og_cache WHERE url_hash = ?1 AND ok = 1 AND image_ok = 1',
    ).bind(h).first<{ image_url: string | null }>();
    if (!row || !row.image_url) return notFound();
    const imgRes = await fetchSafeBytes(env, row.image_url, Og.maxImgBytes, 'image/*', false);
    if (!imgRes.ok) return notFound();
    const img = sniffOgImage(imgRes.bytes);
    if (!img) return notFound();
    const resp = ogImageResponse(imgRes.bytes, img.mime, 'public, max-age=86400');
    await warmEdgeCache(request.url, resp, ctx);
    return resp;
  }

  const u = url.searchParams.get('u');
  const expRaw = url.searchParams.get('exp');
  const sig = url.searchParams.get('sig');
  if (u !== null || expRaw !== null || sig !== null) {
    const exp = Number(expRaw || '');
    const now = Math.floor(Date.now() / 1000);
    if (!u || !sig || !Number.isInteger(exp) || now > exp || exp > now + 600) {
      return new Response('forbidden', { status: 403 });
    }
    const v = Og.validateFetchUrl(u);
    if (!v.ok) return new Response('forbidden', { status: 403 });
    const expected = await signOgImg(env, u, exp);
    if (!timingSafeEqualHex(sig.toLowerCase(), expected)) {
      return new Response('forbidden', { status: 403 });
    }
    const imgRes = await fetchSafeBytes(env, v.url, Og.maxImgBytes, 'image/*', false);
    if (!imgRes.ok) return new Response('not found', { status: 404 });
    const img = sniffOgImage(imgRes.bytes);
    if (!img) return new Response('not found', { status: 404 });
    return ogImageResponse(imgRes.bytes, img.mime, 'private, max-age=300');
  }

  return new Response('bad request', { status: 400 });
}
