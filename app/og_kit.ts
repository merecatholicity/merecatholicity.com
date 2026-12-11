/* OpenGraph link-preview membrane, batcher, card renderer, and E2E DM sender
   thumbnail builder (Domain.Og + Domain.Links). Imported ONLY via dynamic
   `import('../app/og_kit.ts')` from client/comments.ts so cold-open bundles
   (`chrome.js`, `app.js`, `app-chunks`) gain zero bytes and pages without
   shared links never download this chunk. */

import * as Og from '../purescript/output/Domain.Og/index.js';
import * as Links from '../purescript/output/Domain.Links/index.js';

export interface OgCard {
  url: string;
  title: string;
  description: string;
  site_name: string;
  domain: string;
  image: string | null;
}

export interface DmOgEnvelope {
  url: string;
  title: string;
  desc: string;
  site: string;
  domain: string;
  thumb?: string;
}

type HostWithOg = HTMLElement & { __mcOgSeq?: number };

const ogStr = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export const ogExtractUrls = (body: unknown): string[] => Og.extractUrls(ogStr(body));

export const ogExtractFirstUrl = (body: unknown): string => Og.extractFirstUrl(ogStr(body)) || '';

export function ogPickBestCard<T extends {
  url: string;
  title: string;
  description?: string;
  desc?: string;
  site_name?: string;
  site?: string;
  domain: string;
  image?: string | null;
  thumb?: string | null;
}>(cards: T[]): T | null {
  if (!cards.length) return null;
  const scoreables = cards.map((c) => ({
    url: c.url,
    title: c.title,
    description: ogStr(c.description != null ? c.description : c.desc),
    siteName: ogStr(c.site_name != null ? c.site_name : c.site),
    domain: c.domain,
    hasImage: Boolean(safeCardImageSrc(c)),
  }));
  const idx = Og.pickBestIndex(scoreables);
  return idx >= 0 ? cards[idx] : null;
}

export const ogValidateUrl = (raw: unknown): { ok: boolean; url: string; host: string; path: string; ownHost: boolean; error: string } =>
  Og.validateFetchUrl(ogStr(raw));

export const ogCleanDmEnvelope = (raw: unknown): DmOgEnvelope | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const clean = Og.sanitizeMeta({
    url: ogStr(r.url),
    title: ogStr(r.title),
    description: ogStr(r.desc != null ? r.desc : r.description),
    siteName: ogStr(r.site != null ? r.site : r.site_name),
  });
  if (!clean.ok) return null;
  const rawThumb = ogStr(r.thumb);
  const out: DmOgEnvelope = {
    url: clean.url,
    title: clean.title,
    desc: clean.description,
    site: clean.siteName,
    domain: clean.domain,
  };
  if (rawThumb && Og.isSafeInlineThumb(rawThumb)) out.thumb = rawThumb;
  return out;
};

const PUB_IMG_RE = /^\/api\/comments\/og\/image\?h=[0-9a-f]{64}$/;

function safeCardImageSrc(card: { image?: string | null; thumb?: string | null }): string {
  if (card.thumb && Og.isSafeInlineThumb(card.thumb)) return card.thumb;
  if (card.image && PUB_IMG_RE.test(card.image)) return card.image;
  return '';
}

export function ogRenderCard(card: {
  url: string;
  title: string;
  description?: string;
  desc?: string;
  site_name?: string;
  site?: string;
  domain: string;
  image?: string | null;
  thumb?: string | null;
}, opts?: { inComposer?: boolean }): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'mc-og';
  if (Links.isOwnHost(card.url)) {
    a.href = card.url;
    if (opts && opts.inComposer) a.rel = 'noopener';
  } else {
    a.href = 'away.html?url=' + encodeURIComponent(card.url);
    a.rel = 'nofollow ugc noopener';
  }
  if (opts && opts.inComposer) {
    a.target = '_blank';
  }

  const imgSrc = safeCardImageSrc(card);
  if (imgSrc) {
    const imgWrap = document.createElement('div');
    imgWrap.className = 'mc-og-img';
    const img = document.createElement('img');
    img.className = 'mc-og-pic';
    img.src = imgSrc;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => { imgWrap.remove(); });
    imgWrap.appendChild(img);
    a.appendChild(imgWrap);
  }

  const body = document.createElement('div');
  body.className = 'mc-og-body';

  const siteLine = document.createElement('div');
  siteLine.className = 'mc-og-site';
  const dom = document.createElement('span');
  dom.className = 'mc-og-dom';
  dom.textContent = card.domain;
  siteLine.appendChild(dom);
  const siteName = ogStr(card.site_name != null ? card.site_name : card.site).trim();
  if (siteName && siteName.toLowerCase() !== card.domain.toLowerCase()) {
    const sn = document.createElement('span');
    sn.className = 'mc-og-name';
    sn.textContent = siteName;
    siteLine.appendChild(sn);
  }
  body.appendChild(siteLine);

  const titleEl = document.createElement('div');
  titleEl.className = 'mc-og-title';
  titleEl.textContent = card.title;
  body.appendChild(titleEl);

  const desc = ogStr(card.description != null ? card.description : card.desc).trim();
  if (desc) {
    const descEl = document.createElement('div');
    descEl.className = 'mc-og-desc';
    descEl.textContent = desc;
    body.appendChild(descEl);
  }

  a.appendChild(body);
  return a;
}

/* Session-scoped public card cache + microtask batcher so a 20-post Feed or
   Topic screen coalesces up to Domain.Og.maxBatch (5) URLs per POST. */
const pubCache = new Map<string, OgCard | null>();
const inflight = new Map<string, Promise<OgCard | null>>();
let batchQueue: Array<{ url: string; api: string; key: string; resolve: (c: OgCard | null) => void }> = [];
let batchTimer: ReturnType<typeof setTimeout> | null = null;

function flushBatch(): void {
  batchTimer = null;
  const items = batchQueue;
  batchQueue = [];
  if (!items.length) return;
  const api = items[0].api;
  const key = items.find((x) => x.key)?.key || '';
  const step = Og.maxBatch;
  for (let i = 0; i < items.length; i += step) {
    const slice = items.slice(i, i + step);
    const urls = slice.map((x) => x.url);
    const payload: Record<string, unknown> = { urls };
    if (key) payload.key = key;
    fetch(api + '/og', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: unknown) => {
        const byUrl = new Map<string, OgCard>();
        const rec = d && typeof d === 'object' ? (d as { ok?: boolean; cards?: unknown[] }) : null;
        if (rec && rec.ok && Array.isArray(rec.cards)) {
          for (const raw of rec.cards) {
            if (!raw || typeof raw !== 'object') continue;
            const c = raw as Record<string, unknown>;
            const clean = Og.sanitizeMeta({
              url: ogStr(c.url),
              title: ogStr(c.title),
              description: ogStr(c.description),
              siteName: ogStr(c.site_name),
            });
            if (!clean.ok) continue;
            const img = typeof c.image === 'string' && PUB_IMG_RE.test(c.image) ? c.image : null;
            byUrl.set(clean.url, {
              url: clean.url,
              title: clean.title,
              description: clean.description,
              site_name: clean.siteName,
              domain: clean.domain,
              image: img,
            });
          }
        }
        for (const item of slice) {
          const found = byUrl.get(item.url) || null;
          if (found || key || Links.isOwnHost(item.url)) pubCache.set(item.url, found);
          inflight.delete(item.url);
          item.resolve(found);
        }
      })
      .catch(() => {
        for (const item of slice) {
          inflight.delete(item.url);
          item.resolve(null);
        }
      });
  }
}

function requestPublicOg(api: string, key: string, url: string): Promise<OgCard | null> {
  if (pubCache.has(url)) return Promise.resolve(pubCache.get(url) || null);
  const cur = inflight.get(url);
  if (cur) return cur;
  const p = new Promise<OgCard | null>((resolve) => {
    batchQueue.push({ url, api, key, resolve });
    if (!batchTimer) batchTimer = setTimeout(flushBatch, 16);
  });
  inflight.set(url, p);
  return p;
}

export function requestPublicOgBatch(api: string, key: string, urls: string[]): Promise<OgCard[]> {
  return Promise.all(urls.map((u) => requestPublicOg(api, key, u))).then((res) =>
    res.filter((c): c is OgCard => c !== null),
  );
}

function ensureSlot(host: HTMLElement, before?: Node | null): HTMLElement {
  let slot = host.querySelector(':scope > .mc-og-slot') as HTMLElement | null;
  if (!slot) {
    slot = document.createElement('div');
    slot.className = 'mc-og-slot';
  }
  if (before && before.parentNode === host) host.insertBefore(slot, before);
  else if (slot.parentNode !== host) host.appendChild(slot);
  return slot;
}

export function ogAttach(
  host: HTMLElement,
  body: unknown,
  opts: { api: string; key?: string; before?: Node | null; ogUrl?: string | null },
): void {
  const h = host as HostWithOg;
  const seq = (h.__mcOgSeq || 0) + 1;
  h.__mcOgSeq = seq;
  const existing = host.querySelector(':scope > .mc-og-slot');
  if (opts.ogUrl === '') {
    if (existing) existing.remove();
    return;
  }
  const urls = ogExtractUrls(body);
  if (!urls.length) {
    if (existing) existing.remove();
    return;
  }
  const targetUrls = opts.ogUrl && urls.includes(opts.ogUrl) ? [opts.ogUrl] : urls;
  if (targetUrls.every((u) => pubCache.has(u))) {
    const cards = targetUrls.map((u) => pubCache.get(u) || null).filter((c): c is OgCard => c !== null);
    const best = ogPickBestCard(cards);
    if (!best) {
      if (existing) existing.remove();
      return;
    }
    const slot = ensureSlot(host, opts.before);
    slot.textContent = '';
    slot.appendChild(ogRenderCard(best));
    return;
  }
  void requestPublicOgBatch(opts.api, opts.key || '', targetUrls).then((cards) => {
    if (h.__mcOgSeq !== seq || !host.isConnected) return;
    const best = ogPickBestCard(cards);
    if (!best) {
      const stale = host.querySelector(':scope > .mc-og-slot');
      if (stale) stale.remove();
      return;
    }
    const slot = ensureSlot(host, opts.before);
    slot.textContent = '';
    slot.appendChild(ogRenderCard(best));
  });
}

export interface OgComposerHandle {
  sync: () => void;
  reset: () => void;
  setHidden: (hidden: boolean) => void;
  getChoice: () => string | null;
}

export function ogClearDmCache(): void {
  dmPreviewCache.clear();
  dmInflight.clear();
}

export function ogClearPublicCache(): void {
  pubCache.clear();
  inflight.clear();
  ogClearDmCache();
}

export function ogArmComposer(
  textarea: HTMLTextAreaElement,
  host: HTMLElement,
  opts: { api: string; getKey: () => string; before?: Node | null; initialOg?: string | null },
): OgComposerHandle {
  const initialUrlsKey = ogExtractUrls(textarea.value).join('\n');
  let dismissed = opts.initialOg === '';
  let dismissedSet = new Set<string>(dismissed ? ogExtractUrls(textarea.value) : []);
  let pinnedUrl: string | null = typeof opts.initialOg === 'string' && opts.initialOg !== '' ? opts.initialOg : null;
  let renderedCard: OgCard | null = null;
  let activeKey = '';
  let renderedKey = '';
  let hidden = false;
  let seq = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function removeSlot(): void {
    const slot = host.querySelector(':scope > .mc-og-slot');
    if (slot) slot.remove();
    renderedKey = '';
    renderedCard = null;
  }

  function paintLoading(): void {
    if (renderedCard) return;
    const slot = ensureSlot(host, opts.before);
    slot.hidden = hidden;
    slot.textContent = '';
    const row = document.createElement('div');
    row.className = 'mc-og-loading';
    row.setAttribute('role', 'status');
    const sp = document.createElement('span');
    sp.className = 'mc-load-in';
    sp.setAttribute('aria-hidden', 'true');
    const tx = document.createElement('span');
    tx.textContent = 'Loading preview…';
    row.appendChild(sp);
    row.appendChild(tx);
    slot.appendChild(row);
  }

  function paintCard(key: string, card: OgCard): void {
    const slot = ensureSlot(host, opts.before);
    slot.style.position = 'relative';
    slot.hidden = hidden;
    slot.textContent = '';
    slot.appendChild(ogRenderCard(card, { inComposer: true }));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mc-og-dismiss';
    btn.setAttribute('aria-label', 'Hide link preview');
    btn.title = 'Hide link preview';
    btn.textContent = '×';
    Object.assign(btn.style, {
      position: 'absolute',
      top: '6px',
      right: '6px',
      width: '24px',
      height: '24px',
      borderRadius: '999px',
      border: '1px solid var(--rule, rgba(128,128,128,.35))',
      background: 'var(--bg, rgba(20,18,16,.84))',
      color: 'var(--fg, inherit)',
      cursor: 'pointer',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '15px',
      lineHeight: '1',
      padding: '0',
      zIndex: '2',
    });
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      dismissed = true;
      pinnedUrl = null;
      dismissedSet = new Set(ogExtractUrls(textarea.value));
      activeKey = '';
      removeSlot();
      textarea.focus();
    });
    slot.appendChild(btn);
    renderedKey = key;
    renderedCard = card;
  }

  function sync(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const urls = ogExtractUrls(textarea.value);
    if (!urls.length) {
      seq++;
      activeKey = '';
      dismissed = false;
      dismissedSet.clear();
      pinnedUrl = null;
      removeSlot();
      return;
    }
    const activeCands = urls.filter((u) => !dismissedSet.has(u));
    if (!activeCands.length) {
      seq++;
      activeKey = '';
      dismissed = true;
      removeSlot();
      return;
    }
    dismissed = false;
    if (pinnedUrl && (!activeCands.includes(pinnedUrl) || urls.join('\n') !== initialUrlsKey)) {
      pinnedUrl = null;
    }
    const cands = pinnedUrl && activeCands.includes(pinnedUrl) ? [pinnedUrl] : activeCands;
    const key = cands.join('\n');
    if (key === renderedKey && host.querySelector(':scope > .mc-og-slot')) {
      activeKey = key;
      return;
    }
    if (key === activeKey) return;
    activeKey = key;
    const mySeq = ++seq;
    if (cands.every((u) => pubCache.has(u))) {
      const cards = cands.map((u) => pubCache.get(u) || null).filter((c): c is OgCard => c !== null);
      const best = ogPickBestCard(cards);
      if (!best) {
        activeKey = '';
        removeSlot();
      } else {
        paintCard(key, best);
      }
      return;
    }
    paintLoading();
    void requestPublicOgBatch(opts.api, opts.getKey(), cands).then((cards) => {
      if (mySeq !== seq || !host.isConnected) return;
      const best = ogPickBestCard(cards);
      if (!best) {
        activeKey = '';
        removeSlot();
        return;
      }
      paintCard(key, best);
    });
  }

  function schedule(delayMs: number): void {
    if (!/https?:\/\//i.test(textarea.value)) {
      sync();
      return;
    }
    const urls = ogExtractUrls(textarea.value);
    const activeCands = urls.filter((u) => !dismissedSet.has(u));
    if (!activeCands.length && dismissed) return;
    const cands =
      pinnedUrl && urls.join('\n') === initialUrlsKey && activeCands.includes(pinnedUrl)
        ? [pinnedUrl]
        : activeCands;
    const key = cands.join('\n');
    if (key && key === renderedKey && host.querySelector(':scope > .mc-og-slot')) return;
    if (delayMs <= 50 && !renderedCard && cands.length > 0 && !cands.every((u) => pubCache.has(u))) {
      paintLoading();
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(sync, delayMs);
  }

  textarea.addEventListener('paste', () => { schedule(30); });
  textarea.addEventListener('input', () => { schedule(260); });

  function reset(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    seq++;
    activeKey = '';
    dismissed = false;
    dismissedSet.clear();
    pinnedUrl = null;
    removeSlot();
  }

  function setHidden(h: boolean): void {
    hidden = h;
    const slot = host.querySelector(':scope > .mc-og-slot') as HTMLElement | null;
    if (slot) slot.hidden = h;
  }

  function getChoice(): string | null {
    const urls = ogExtractUrls(textarea.value);
    if (dismissed || (urls.length > 0 && urls.every((u) => dismissedSet.has(u)))) return '';
    if (!urls.length) return null;
    if (renderedCard && urls.includes(renderedCard.url)) return renderedCard.url;
    if (pinnedUrl && urls.includes(pinnedUrl)) return pinnedUrl;
    return null;
  }

  (textarea as HTMLTextAreaElement & { mcOgReset?: () => void; mcOgChoice?: () => string | null }).mcOgReset = reset;
  (textarea as HTMLTextAreaElement & { mcOgReset?: () => void; mcOgChoice?: () => string | null }).mcOgChoice = getChoice;
  if (/https?:\/\//i.test(textarea.value)) sync();
  return { sync, reset, setHidden, getChoice };
}

/* ---- Sender-side E2E DM unfurl (ephemeral, never written to D1; downscales
   same-origin proxied thumbnail onto a bounded inline WebP/JPEG data: URI so DM
   recipients never make a network request on message open). ---- */
const dmPreviewCache = new Map<string, DmOgEnvelope | null>();
const dmInflight = new Map<string, Promise<DmOgEnvelope | null>>();

function downscaleInlineThumb(srcUrl: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve('');
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => { resolve(''); }, 3000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const nw = img.naturalWidth || 0;
        const nh = img.naturalHeight || 0;
        if (nw < Og.minImgDim || nh < Og.minImgDim) { resolve(''); return; }
        /* Sharp enough for the bubble's full width on a 2x phone (2026-12-11: the old
           240x126 at JPEG 0.55 was stretched 2-6x and read as a blur). WebP where the
           browser encodes it (Safari's canvas answers PNG, so JPEG there), stepping
           quality, then size, down until it fits under Og.dmThumbMaxChars. */
        const budget = Og.dmThumbMaxChars;
        const encode = (canvas: HTMLCanvasElement, q: number): string => {
          const webp = canvas.toDataURL('image/webp', q);
          return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', q);
        };
        let dataUrl = '';
        for (const maxW of [800, 640, 480]) {
          const scale = Math.min(1, maxW / nw, Math.round(maxW * 0.525) / nh);
          const w = Math.max(1, Math.round(nw * scale));
          const h = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx2d = canvas.getContext('2d');
          if (!ctx2d) { resolve(''); return; }
          ctx2d.imageSmoothingEnabled = true;
          ctx2d.imageSmoothingQuality = 'high';
          ctx2d.drawImage(img, 0, 0, w, h);
          for (const q of [0.8, 0.68, 0.55]) {
            dataUrl = encode(canvas, q);
            if (dataUrl.length <= budget) break;
          }
          if (dataUrl.length <= budget) break;
        }
        resolve(dataUrl.length <= budget && Og.isSafeInlineThumb(dataUrl) ? dataUrl : '');
      } catch {
        resolve('');
      }
    };
    img.onerror = () => { clearTimeout(timer); resolve(''); };
    img.src = srcUrl;
  });
}

async function buildDmEnvelope(raw: Record<string, unknown>, fallbackUrl = ''): Promise<DmOgEnvelope | null> {
  const clean = Og.sanitizeMeta({
    url: ogStr(raw.url || fallbackUrl),
    title: ogStr(raw.title),
    description: ogStr(raw.description),
    siteName: ogStr(raw.site_name),
  });
  if (!clean.ok) return null;
  const env: DmOgEnvelope = {
    url: clean.url,
    title: clean.title,
    desc: clean.description,
    site: clean.siteName,
    domain: clean.domain,
  };
  if (typeof raw.image === 'string' && raw.image.startsWith('/api/comments/og/image?')) {
    const thumb = await downscaleInlineThumb(raw.image);
    if (thumb) env.thumb = thumb;
  }
  return env;
}

export function ogFetchDmPreview(api: string, key: string, url: string): Promise<DmOgEnvelope | null> {
  const v = Og.validateFetchUrl(url);
  if (!v.ok || !key) return Promise.resolve(null);
  const cleanUrl = v.url;
  if (dmPreviewCache.has(cleanUrl)) return Promise.resolve(dmPreviewCache.get(cleanUrl) || null);
  const cur = dmInflight.get(cleanUrl);
  if (cur) return cur;
  const p = fetch(api + '/og', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, urls: [cleanUrl], ephemeral: true }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then(async (d: unknown): Promise<DmOgEnvelope | null> => {
      const rec = d && typeof d === 'object' ? (d as { ok?: boolean; cards?: unknown[] }) : null;
      if (!rec || !rec.ok || !Array.isArray(rec.cards)) return null;
      if (!rec.cards.length) {
        dmPreviewCache.set(cleanUrl, null);
        return null;
      }
      const env = await buildDmEnvelope(rec.cards[0] as Record<string, unknown>, cleanUrl);
      dmPreviewCache.set(cleanUrl, env);
      return env;
    })
    .catch(() => null)
    .finally(() => { dmInflight.delete(cleanUrl); });
  dmInflight.set(cleanUrl, p);
  return p;
}

export function ogFetchDmBestPreview(
  api: string,
  key: string,
  body: unknown,
  excludeUrls?: string[],
): Promise<DmOgEnvelope | null> {
  const excl = new Set(excludeUrls || []);
  const urls = ogExtractUrls(body).filter((u) => !excl.has(u));
  if (!urls.length || !key) return Promise.resolve(null);
  if (urls.every((u) => dmPreviewCache.has(u))) {
    const cached = urls.map((u) => dmPreviewCache.get(u) || null).filter((c): c is DmOgEnvelope => c !== null);
    return Promise.resolve(ogPickBestCard(cached));
  }
  const uncached = urls.filter((u) => !dmPreviewCache.has(u));
  return fetch(api + '/og', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, urls: uncached, ephemeral: true }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then(async (d: unknown): Promise<DmOgEnvelope | null> => {
      const rec = d && typeof d === 'object' ? (d as { ok?: boolean; cards?: unknown[] }) : null;
      if (!rec || !rec.ok || !Array.isArray(rec.cards)) {
        const cached = urls.map((u) => dmPreviewCache.get(u) || null).filter((c): c is DmOgEnvelope => c !== null);
        return ogPickBestCard(cached);
      }
      const byUrl = new Map<string, DmOgEnvelope>();
      const built = await Promise.all(
        rec.cards.map((rawItem) =>
          rawItem && typeof rawItem === 'object'
            ? buildDmEnvelope(rawItem as Record<string, unknown>)
            : Promise.resolve(null),
        ),
      );
      for (const env of built) {
        if (env) byUrl.set(env.url, env);
      }
      for (const u of uncached) {
        dmPreviewCache.set(u, byUrl.get(u) || null);
      }
      const all = urls.map((u) => dmPreviewCache.get(u) || null).filter((c): c is DmOgEnvelope => c !== null);
      return ogPickBestCard(all);
    })
    .catch(() => null);
}

export function ogPaintDm(
  node: HTMLElement & { __mcDmOgSeq?: number; mcDead?: boolean },
  rawOg: unknown,
  seq: number,
): void {
  if (node.__mcDmOgSeq !== seq || node.mcDead) return;
  const clean = ogCleanDmEnvelope(rawOg);
  const old = node.querySelector(':scope > .mc-og-slot');
  if (!clean) {
    if (old) old.remove();
    return;
  }
  const slot: Element = old || Object.assign(document.createElement('div'), { className: 'mc-og-slot' });
  if (!old) {
    const meta = node.querySelector(':scope > .dm-meta');
    if (meta) node.insertBefore(slot, meta);
    else node.appendChild(slot);
  }
  slot.textContent = '';
  slot.appendChild(ogRenderCard(clean));
}
