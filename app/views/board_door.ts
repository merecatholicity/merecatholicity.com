/* Lazy client Ads Engine (2026-12-10): advertises ONLY released books published
   and sold by Lérins Press (via /api/comments/ads + Domain.Ads). Loaded dynamically
   so app.js and style.css stay under their tight cold-load byte budgets. */

import {
  clampFeedEvery,
  clampTopicEvery,
  hashSeed,
  pickAd,
  surfaceEnabled,
} from '../../purescript/output/Domain.Ads/index.js';
import { pressOrigin } from '../../purescript/output/Domain.Links/index.js';
import { Just } from '../../purescript/output/Data.Maybe/index.js';
import { cacheSchema } from '../core.ts';
import { html as _litHtml } from 'lit';

/* Keep shared PureScript Data.* + __export helpers inside the existing core/lit
   chunks so lazy-loading board_door never splits extra bytes into chrome.js. */
void cacheSchema;
void _litHtml;

declare global {
  interface Window {
    mcAsset?: (name: string) => string;
  }
}

interface McWindowView {
  mcStore?: { invalidate: (prefix: string) => void };
  mcBadges?: { refresh: (which: 'dm' | 'notif', wait?: number) => void; set: (which: 'dm' | 'notif', n: number) => void };
  mcTransport?: {
    cachedJson: (url: string, init: RequestInit | undefined, ttl: number) => Promise<unknown>;
    freshParam: (sep: string) => string;
    freshOpts: () => RequestInit | undefined;
  };
  mcAds?: {
    syncAds: () => Promise<void>;
    syncLibrary: (host: Element, catId: string, filterQuery: string) => Promise<void>;
    syncBoardSlot: (slot: Element | null, catKey: string) => Promise<void>;
    syncTopic: (list: Element | null, catKey: string, topicTitle: string, pageNum: number) => Promise<void>;
    syncSearch: (slot: Element | null, query: string, catKey: string) => Promise<void>;
    syncJournal: (root?: Element | null) => Promise<void>;
    interlaceFeed: (wrap: Element | null) => Promise<void>;
    interlaceFeedComments: (list: Element | null, postBody?: string) => Promise<void>;
  };
}

export interface AdItem {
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
}

export interface AdsSettings {
  enabled: boolean;
  railOn: boolean;
  homeOn: boolean;
  feedOn: boolean;
  forumIndexOn: boolean;
  forumCatOn: boolean;
  topicOn: boolean;
  searchOn: boolean;
  libraryIndexOn: boolean;
  libraryOn: boolean;
  articlesOn: boolean;
  journalIndexOn: boolean;
  journalArticleOn: boolean;
  feedEvery: number;
  topicEvery: number;
  topSchedulePct: number;
  topWeightPct: number;
  refreshMins: number;
}

export interface AdsPayload {
  ok: boolean;
  settings: AdsSettings;
  totalScheduled: number;
  revised: string;
  fetchedAt: number;
  items: AdItem[];
}

export interface AdPick {
  item: AdItem;
  bucket: string;
  ownWork: boolean;
  topTier: boolean;
  weight: number;
}

export interface AdContext {
  surface: string;
  page: string;
  shelf: string;
  cat: string;
  text: string;
}

export type AdVariant = 'default' | 'inline' | 'feed';

const SKIP_PAGES = new Set([
  '',
  'index.html',
  'community.html',
  'feed.html',
  'journal.html',
  'messages.html',
  'profile.html',
  'admin.html',
  'merecat-ai.html',
  'library.html',
  'contact.html',
  'away.html',
  'about.html',
  'privacy.html',
  'terms.html',
  'turnstile.html',
  'flashcards.html',
]);

/* One salt per tab visit: different visits naturally sample the Pareto schedule
   distribution, while re-renders inside the same tab stay deterministic. */
const SESSION_SALT = Math.floor(Math.random() * 0x7fffffff).toString(36);

let inflightAds: Promise<AdsPayload | null> | null = null;
const slotSeq = new WeakMap<Element, number>();
const feedCounter = new WeakMap<Element, number>();

function nextStamp(el: Element): number {
  const n = (slotSeq.get(el) || 0) + 1;
  slotSeq.set(el, n);
  return n;
}

function unMaybe<T>(m: unknown): T | null {
  return m instanceof Just ? (m as { value0: T }).value0 : null;
}

function pageFilename(): string {
  if (typeof location === 'undefined') return '';
  return (location.pathname.split('/').pop() || 'index.html').toLowerCase();
}

function isInboxAdUrl(): boolean {
  const page = pageFilename();
  return page === 'messages.html' || (typeof location !== 'undefined' && /[?&]dm=/.test(location.search || ''));
}

function isProfileAdUrl(): boolean {
  const page = pageFilename();
  return page === 'profile.html'
    || page.startsWith('@')
    || (typeof location !== 'undefined' && /[?&](?:u|me)=/.test(location.search || ''));
}

function isBlockedAdUrl(): boolean {
  return isInboxAdUrl();
}

function isProfileWall(el: Element): boolean {
  return isProfileAdUrl() || el.hasAttribute('data-wall-author') || el.closest('[data-wall-author]') !== null;
}

type AdHideable = Element & { hidden?: boolean | 'until-found'; style?: { display?: string } };

function setAdHidden(el: AdHideable, hide: boolean): void {
  el.hidden = hide;
  if (hide) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
  if (el.style && typeof el.style === 'object') {
    el.style.display = hide ? 'none' : '';
  }
}

function readMirrorOff(key: string): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '0';
  } catch {
    return false;
  }
}

function writeMirrorOff(key: string, off: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (off) localStorage.setItem(key, '0');
    else localStorage.removeItem(key);
  } catch { /* ignore */ }
}

export function loadAds(): Promise<AdsPayload | null> {
  if (inflightAds) return inflightAds;
  const t = typeof window !== 'undefined' ? (window as unknown as McWindowView).mcTransport : undefined;
  const req: Promise<unknown> = t
    ? t.cachedJson('/api/comments/ads' + t.freshParam('?'), t.freshOpts(), 300000)
    : fetch('/api/comments/ads').then((r) => r.json());
  inflightAds = req
    .then((raw: unknown): AdsPayload | null => {
      const d = raw as Partial<AdsPayload> | null;
      if (!d || !d.ok || !d.settings || !Array.isArray(d.items)) return null;
      return d as AdsPayload;
    })
    .catch(() => null)
    .finally(() => { inflightAds = null; });
  return inflightAds;
}

function ensureSupportCss(): void {
  if (typeof document === 'undefined' || document.getElementById('mc-support-css')) return;
  const link = document.createElement('link');
  link.id = 'mc-support-css';
  link.rel = 'stylesheet';
  link.href = (typeof window !== 'undefined' && window.mcAsset) ? window.mcAsset('support.css') : 'support.css';
  document.head.appendChild(link);
}

function safeBookUrl(url: string, slug: string): string {
  const raw = (url || '').trim();
  if (/^https:\/\//i.test(raw)) return raw;
  return pressOrigin + '/titles/' + encodeURIComponent(slug || '') + '/';
}

function insertAfter(ref: Element, node: Node): void {
  if (ref.parentNode) ref.parentNode.insertBefore(node, ref.nextSibling);
}

function insertBefore(ref: Element, node: Node): void {
  if (ref.parentNode) ref.parentNode.insertBefore(node, ref);
}

function editionBadgeText(pick: AdPick): string {
  const item = pick.item;
  if (pick.ownWork) return 'This work in print';
  if (item.collectionName) {
    return item.seriesNo > 0 ? item.collectionName + ', No. ' + item.seriesNo : item.collectionName;
  }
  return 'In print';
}

function buildKicker(pick: AdPick): HTMLElement {
  const kicker = document.createElement('div');
  kicker.className = 'mc-edition-kicker';

  const press = document.createElement('span');
  press.className = 'mc-edition-press';
  press.textContent = 'Lérins Press';
  kicker.appendChild(press);

  const badge = document.createElement('span');
  badge.className = 'mc-edition-badge';
  badge.textContent = editionBadgeText(pick);
  kicker.appendChild(badge);
  return kicker;
}

function extractPostText(post: Element, bodySelector: string): string {
  const parts: string[] = [];
  const body = post.querySelector(bodySelector);
  if (body?.textContent) parts.push(body.textContent.trim());
  const ogTitle = post.querySelector('.mc-og-title')?.textContent?.trim();
  if (ogTitle) parts.push(ogTitle);
  const ogDesc = post.querySelector('.mc-og-desc')?.textContent?.trim();
  if (ogDesc) parts.push(ogDesc);
  if (!parts.length && post.textContent) parts.push(post.textContent.trim());
  return parts.join(' ').trim();
}

export function pickForContext(
  payload: AdsPayload | null,
  excludeSlugs: string[],
  seedKey: string,
  ctx: AdContext,
): AdPick | null {
  if (!payload || !payload.ok || !payload.settings || !payload.items.length) return null;
  if (!surfaceEnabled(payload.settings)(ctx.surface)) return null;
  const seed = hashSeed(seedKey + ':' + SESSION_SALT);
  return unMaybe<AdPick>(
    pickAd(payload.settings)(payload.totalScheduled)(payload.items)(excludeSlugs)(seed)(ctx),
  );
}

function renderFeedCard(pick: AdPick, href: string): HTMLElement {
  const item = pick.item;
  const aside = document.createElement('aside');
  aside.className = 'mc-edition mc-edition-feed';
  aside.setAttribute('aria-label', 'Lérins Press edition');

  aside.appendChild(buildKicker(pick));

  const og = document.createElement('a');
  og.className = 'mc-og mc-edition-og';
  og.href = href;

  const imgWrap = document.createElement('div');
  imgWrap.className = 'mc-og-img mc-edition-og-img';
  const img = document.createElement('img');
  img.className = 'mc-og-pic mc-edition-og-pic';
  img.src = '/api/comments/ads/cover?slug=' + encodeURIComponent(item.slug) + '&kind=card';
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  let swapped = false;
  img.addEventListener('error', () => {
    if (swapped) return;
    swapped = true;
    img.src = 'theme/lerins-shield.webp';
    imgWrap.classList.add('mc-edition-og-shield');
  });
  imgWrap.appendChild(img);
  og.appendChild(imgWrap);

  const body = document.createElement('div');
  body.className = 'mc-og-body';

  const siteLine = document.createElement('div');
  siteLine.className = 'mc-og-site';
  const dom = document.createElement('span');
  dom.className = 'mc-og-dom';
  dom.textContent = new URL(pressOrigin).hostname;
  siteLine.appendChild(dom);
  if (item.author) {
    const authorSpan = document.createElement('span');
    authorSpan.className = 'mc-og-name';
    authorSpan.textContent = item.author;
    siteLine.appendChild(authorSpan);
  }
  body.appendChild(siteLine);

  const titleEl = document.createElement('div');
  titleEl.className = 'mc-og-title';
  titleEl.textContent = item.title;
  body.appendChild(titleEl);

  if (item.description) {
    const descEl = document.createElement('div');
    descEl.className = 'mc-og-desc';
    descEl.textContent = item.description;
    body.appendChild(descEl);
  }

  og.appendChild(body);
  aside.appendChild(og);

  const goP = document.createElement('p');
  goP.className = 'mc-edition-go';
  const goA = document.createElement('a');
  goA.href = href;
  goA.textContent = 'View at Lérins Press';
  goP.appendChild(goA);
  aside.appendChild(goP);

  return aside;
}

export function renderAdCard(pick: AdPick, variant: AdVariant = 'default'): HTMLElement {
  ensureSupportCss();
  const item = pick.item;
  const href = safeBookUrl(item.url, item.slug);
  if (variant === 'feed') return renderFeedCard(pick, href);

  const aside = document.createElement('aside');
  aside.className = 'mc-edition' + (variant === 'inline' ? ' mc-edition-inline' : '');
  aside.setAttribute('aria-label', 'Lérins Press edition');

  const coverLink = document.createElement('a');
  coverLink.className = 'mc-edition-cover';
  coverLink.href = href;
  coverLink.tabIndex = -1;
  coverLink.setAttribute('aria-hidden', 'true');

  const img = document.createElement('img');
  img.src = '/api/comments/ads/cover?slug=' + encodeURIComponent(item.slug);
  img.alt = '';
  img.width = 68;
  img.height = 102;
  img.loading = 'lazy';
  img.decoding = 'async';
  let swapped = false;
  img.addEventListener('error', () => {
    if (swapped) return;
    swapped = true;
    img.src = 'theme/lerins-shield.webp';
  });
  coverLink.appendChild(img);
  aside.appendChild(coverLink);

  const txt = document.createElement('div');
  txt.className = 'mc-edition-txt';
  txt.appendChild(buildKicker(pick));

  const titleP = document.createElement('p');
  titleP.className = 'mc-edition-title';
  const titleA = document.createElement('a');
  titleA.href = href;
  titleA.textContent = item.title;
  titleP.appendChild(titleA);
  txt.appendChild(titleP);

  if (item.author) {
    const authorP = document.createElement('p');
    authorP.className = 'mc-edition-author';
    authorP.textContent = item.author;
    txt.appendChild(authorP);
  }

  if (item.description) {
    const descP = document.createElement('p');
    descP.className = 'mc-edition-desc';
    descP.textContent = item.description;
    txt.appendChild(descP);
  }

  const goP = document.createElement('p');
  goP.className = 'mc-edition-go';
  const goA = document.createElement('a');
  goA.href = href;
  goA.textContent = 'See this edition';
  goP.appendChild(goA);
  txt.appendChild(goP);

  aside.appendChild(txt);
  return aside;
}

function findPageAnchor(main: Element): { kind: 'after' | 'before'; node: Element } | null {
  const titleHeader = main.querySelector('header#title-block-header');
  if (titleHeader) return { kind: 'after', node: titleHeader };

  const bibleReader = main.querySelector('#bible-reader');
  if (bibleReader) return { kind: 'before', node: bibleReader };

  const h1 = main.querySelector('h1');
  if (!h1) return null;
  let ref: Element = h1;
  while (ref.nextElementSibling && ref.nextElementSibling.tagName === 'P' && ref.nextElementSibling.classList.contains('canon')) {
    ref = ref.nextElementSibling;
  }
  return { kind: 'after', node: ref };
}

function syncSidebarRail(payload: AdsPayload | null, page: string, contextText: string): void {
  const rail = document.querySelector<HTMLAnchorElement>('a.mc-sb-press');
  if (!rail) return;
  if (isInboxAdUrl()) {
    setAdHidden(rail, true);
    return;
  }
  if (payload && payload.settings) {
    const on = Boolean(surfaceEnabled(payload.settings)('rail'));
    writeMirrorOff('mc-ads-rail', !on);
    if (!on) {
      setAdHidden(rail, true);
      return;
    }
  }
  if (!payload || !payload.ok || !payload.items.length) {
    setAdHidden(rail, readMirrorOff('mc-ads-rail'));
    return;
  }

  const shownSlugs = Array.from(
    document.querySelectorAll('[data-mc-topic-ad],[data-mc-feed-ad],[data-mc-board-ad],[data-mc-lib-ad],[data-mc-page-ad],[data-mc-search-ad],[data-mc-journal-ad]'),
  )
    .map((el) => (
      el.getAttribute('data-mc-topic-ad')
      || el.getAttribute('data-mc-feed-ad')
      || el.getAttribute('data-mc-board-ad')
      || el.getAttribute('data-mc-lib-ad')
      || el.getAttribute('data-mc-page-ad')
      || el.getAttribute('data-mc-search-ad')
      || el.getAttribute('data-mc-journal-ad')
      || ''
    ))
    .filter(Boolean);

  const pick = pickForContext(payload, shownSlugs, 'rail:' + page, {
    surface: 'rail',
    page,
    shelf: '',
    cat: '',
    text: contextText,
  });
  if (!pick) {
    setAdHidden(rail, true);
    return;
  }

  setAdHidden(rail, false);
  const item = pick.item;
  rail.href = safeBookUrl(item.url, item.slug);
  rail.title = item.title;
  rail.setAttribute('aria-label', 'Lérins Press. ' + item.title);

  const img = rail.querySelector('img');
  if (img) {
    const coverSrc = '/api/comments/ads/cover?slug=' + encodeURIComponent(item.slug);
    if (img.getAttribute('src') !== coverSrc) {
      img.src = coverSrc;
    }
    if (img.dataset && !img.dataset.mcRailFallback) {
      img.dataset.mcRailFallback = '1';
      img.addEventListener('error', () => {
        if (img.getAttribute('src') !== 'theme/lerins-shield.webp') {
          img.src = 'theme/lerins-shield.webp';
        }
      });
    }
  }
  const more = rail.querySelector('.mc-sb-press-more');
  if (more) more.textContent = item.title;
  const go = rail.querySelector('.mc-sb-press-go');
  if (go) go.textContent = 'View edition ›';
}

function syncHomePress(payload: AdsPayload | null): void {
  const nodes = document.querySelectorAll('.mc-home-press');
  if (payload && payload.settings) {
    const on = Boolean(surfaceEnabled(payload.settings)('home'));
    writeMirrorOff('mc-ads-home', !on);
    nodes.forEach((el) => setAdHidden(el as AdHideable, !on));
  } else if (readMirrorOff('mc-ads-home')) {
    nodes.forEach((el) => setAdHidden(el as AdHideable, true));
  }
}

export async function syncAds(): Promise<void> {
  if (typeof document === 'undefined') return;
  const rail = document.querySelector<HTMLAnchorElement>('a.mc-sb-press');
  if (isBlockedAdUrl()) {
    if (rail) setAdHidden(rail, true);
    return;
  }
  if (rail && readMirrorOff('mc-ads-rail')) setAdHidden(rail, true);
  if (readMirrorOff('mc-ads-home')) {
    document.querySelectorAll('.mc-home-press').forEach((el) => setAdHidden(el as AdHideable, true));
  }

  const boardIdxSlot = document.querySelector('[data-ad-board-index]');
  if (boardIdxSlot) {
    void syncBoardSlot(boardIdxSlot, '');
  }
  const boardCatSlot = document.querySelector('[data-ad-board-cat]');
  if (boardCatSlot) {
    const catHost = boardCatSlot.closest('mc-board-cat') as (Element & { catKey?: string }) | null;
    if (catHost?.catKey) void syncBoardSlot(boardCatSlot, catHost.catKey);
  }
  const libSlot = document.querySelector('[data-ad-library]');
  if (libSlot) {
    const libHost = libSlot.closest('mc-library') as (Element & { cat?: string; filter?: string }) | null;
    if (libHost) void syncLibrary(libHost, libHost.cat || '', libHost.filter || '');
  }
  const journalWrap = document.querySelector('.journal');
  if (journalWrap) {
    void syncJournal(journalWrap);
  }

  const page = pageFilename();
  const main = document.querySelector('main');
  const needsPageAd = !!main
    && !main.classList.contains('mc-app-home')
    && !SKIP_PAGES.has(page)
    && !isProfileAdUrl()
    && !/-p\d+\.html$/.test(page)
    && !document.querySelector('script[src*="flash.js"]');
  const homePress = document.querySelector('.mc-home-press');
  if (!needsPageAd && !rail && !homePress) return;

  const stamp = main ? nextStamp(main) : 0;
  const isBookDom = !!main && main.querySelector('header#title-block-header, #bible-reader') !== null;
  const isArticle = !isBookDom || document.querySelector('section[data-comments]') !== null;
  const surface = isArticle ? 'articles' : 'library';
  const contextText = ((document.title || '') + ' ' + (main?.querySelector('h1')?.textContent || '')).trim();

  const payload = await loadAds();
  if (pageFilename() !== page || isBlockedAdUrl()) return;

  syncHomePress(payload);
  syncSidebarRail(payload, page, contextText);

  if (!needsPageAd || !main || !main.isConnected || slotSeq.get(main) !== stamp) return;

  main.querySelectorAll('[data-mc-page-ad]').forEach((el) => el.remove());
  const pick = pickForContext(payload, [], 'page:' + page, {
    surface,
    page,
    shelf: '',
    cat: '',
    text: contextText,
  });
  if (!pick) return;

  const anchor = findPageAnchor(main);
  if (!anchor) return;
  const card = renderAdCard(pick, 'default');
  card.setAttribute('data-mc-page-ad', pick.item.slug);
  if (anchor.kind === 'before') insertBefore(anchor.node, card);
  else insertAfter(anchor.node, card);
}

export async function syncLibrary(host: Element, catId: string, filterQuery: string): Promise<void> {
  if (isBlockedAdUrl()) return;
  const slot = host.querySelector('[data-ad-library]');
  if (!slot) return;

  const stamp = nextStamp(slot);
  const q = (filterQuery || '').trim();
  const surface = q ? 'search' : 'library_index';
  const shelf = q ? '' : catId;
  const variant: AdVariant = q ? 'inline' : 'default';
  const text = q || ((host.querySelector('.mc-lib-title')?.textContent || '')
    + ' ' + (host.querySelector('.mc-lib-intro')?.textContent || '')).trim();

  const payload = await loadAds();
  if (!slot.isConnected || slotSeq.get(slot) !== stamp) return;

  slot.textContent = '';
  const pick = pickForContext(payload, [], 'lib:' + surface + ':' + shelf + ':' + q, {
    surface,
    page: 'library.html',
    shelf,
    cat: '',
    text,
  });
  if (pick) {
    const card = renderAdCard(pick, variant);
    card.setAttribute(q ? 'data-mc-search-ad' : 'data-mc-lib-ad', pick.item.slug);
    slot.appendChild(card);
  }
}

export async function syncBoardSlot(slot: Element | null, catKey: string): Promise<void> {
  if (!slot || isBlockedAdUrl()) return;
  if (catKey === 'adminsonly') {
    slot.textContent = '';
    return;
  }

  const stamp = nextStamp(slot);
  const surface = catKey ? 'forum_cat' : 'forum_index';
  const catHost = slot.closest('mc-board-cat');
  const text = catKey
    ? ((catHost?.querySelector('.mc-screen-title')?.textContent || '')
      + ' ' + (catHost?.querySelector('.board-cat-desc')?.textContent || '')).trim()
    : 'Christian theology church history classics';

  const payload = await loadAds();
  if (!slot.isConnected || slotSeq.get(slot) !== stamp) return;

  const pick = pickForContext(payload, [], 'board:' + catKey, {
    surface,
    page: 'community.html',
    shelf: '',
    cat: catKey,
    text,
  });
  if (!pick) {
    slot.textContent = '';
    return;
  }
  if (slot.firstElementChild?.getAttribute('data-mc-board-ad') === pick.item.slug) return;
  slot.textContent = '';
  const card = renderAdCard(pick, catKey ? 'inline' : 'default');
  card.setAttribute('data-mc-board-ad', pick.item.slug);
  slot.appendChild(card);
}

export function syncTopicWith(
  list: Element | null,
  payload: AdsPayload | null,
  catKey: string,
  topicTitle: string,
  pageNum: number,
): void {
  if (!list) return;
  list.querySelectorAll('[data-mc-topic-ad]').forEach((el) => el.remove());

  if (isBlockedAdUrl() || catKey === 'adminsonly' || !payload || !payload.ok || !payload.settings || !payload.items.length) return;
  if (!surfaceEnabled(payload.settings)('topic')) return;

  const every = clampTopicEvery(payload.settings.topicEvery);
  const posts = Array.from(list.children).filter((el) => el.classList.contains('comment'));
  const usedOnPage: string[] = [];

  for (let i = 0; i < posts.length; i += 1) {
    if ((i + 1) % every !== 0) continue;
    const post = posts[i];
    const prevPost = i > 0 ? posts[i - 1] : null;
    const text = [
      topicTitle,
      prevPost ? extractPostText(prevPost, '.comment-body') : '',
      extractPostText(post, '.comment-body'),
    ].join(' ').trim();

    const pick = pickForContext(
      payload,
      usedOnPage,
      'topic:' + catKey + ':' + topicTitle + ':' + pageNum + ':' + i,
      {
        surface: 'topic',
        page: 'community.html',
        shelf: '',
        cat: catKey,
        text,
      },
    );
    if (!pick) continue;

    usedOnPage.push(pick.item.slug);
    const card = renderAdCard(pick, 'inline');
    card.setAttribute('data-mc-topic-ad', pick.item.slug);
    insertAfter(post, card);
  }
}

export async function syncTopic(
  list: Element | null,
  catKey: string,
  topicTitle: string,
  pageNum: number,
): Promise<void> {
  if (!list) return;
  if (isBlockedAdUrl() || catKey === 'adminsonly') {
    list.querySelectorAll('[data-mc-topic-ad]').forEach((el) => el.remove());
    return;
  }

  const stamp = nextStamp(list);
  const payload = await loadAds();
  if (!list.isConnected || slotSeq.get(list) !== stamp) return;
  syncTopicWith(list, payload, catKey, topicTitle, pageNum);
}

export async function syncSearch(slot: Element | null, query: string, catKey: string): Promise<void> {
  if (!slot || isBlockedAdUrl()) return;
  const q = (query || '').trim();
  if (!q) {
    slot.textContent = '';
    return;
  }

  const stamp = nextStamp(slot);
  const payload = await loadAds();
  if (!slot.isConnected || slotSeq.get(slot) !== stamp) return;

  slot.textContent = '';
  const pick = pickForContext(payload, [], 'search:' + catKey + ':' + q, {
    surface: 'search',
    page: 'community.html',
    shelf: '',
    cat: catKey,
    text: q,
  });
  if (pick) {
    const card = renderAdCard(pick, 'inline');
    card.setAttribute('data-mc-search-ad', pick.item.slug);
    slot.appendChild(card);
  }
}

export function interlaceFeedWith(wrap: Element | null, payload: AdsPayload | null): void {
  if (!wrap) return;
  if (
    isBlockedAdUrl()
    || isProfileWall(wrap)
    || !payload
    || !payload.ok
    || !payload.settings
    || !payload.items.length
    || !surfaceEnabled(payload.settings)('feed')
  ) {
    wrap.querySelectorAll('[data-mc-feed-ad]').forEach((el) => el.remove());
    return;
  }

  /* Drop any ad whose preceding post was removed by MAX_NODES pruning. */
  for (const ad of Array.from(wrap.querySelectorAll('[data-mc-feed-ad]'))) {
    const prev = ad.previousElementSibling;
    const adFor = ad.getAttribute('data-mc-feed-ad-for');
    if (!prev || !prev.classList.contains('wall-post') || prev.getAttribute('data-feed-seq') !== adFor) {
      ad.remove();
    }
  }

  const posts = Array.from(wrap.children).filter((el) => el.classList.contains('wall-post'));
  let lastSeqIdx = -1;
  for (let i = posts.length - 1; i >= 0; i -= 1) {
    if (posts[i].hasAttribute('data-feed-seq')) {
      lastSeqIdx = i;
      break;
    }
  }

  let seq = feedCounter.get(wrap) || 0;
  for (let i = 0; i < posts.length; i += 1) {
    const post = posts[i];
    if (post.hasAttribute('data-feed-seq')) continue;
    /* Live-prepended posts sit before already-numbered posts; skip numbering
       them so existing scroll intervals never shift. */
    if (lastSeqIdx !== -1 && i < lastSeqIdx) {
      post.setAttribute('data-feed-seq', '0');
      continue;
    }
    seq += 1;
    post.setAttribute('data-feed-seq', String(seq));
  }
  feedCounter.set(wrap, seq);

  const every = clampFeedEvery(payload.settings.feedEvery);
  const usedSlugs = Array.from(wrap.querySelectorAll('[data-mc-feed-ad]'))
    .map((el) => el.getAttribute('data-mc-feed-ad') || '')
    .filter(Boolean);

  for (let i = 0; i < posts.length; i += 1) {
    const post = posts[i];
    const n = Number(post.getAttribute('data-feed-seq') || 0);
    if (!n || n % every !== 0) continue;
    const next = post.nextElementSibling;
    if (next && next.getAttribute('data-mc-feed-ad-for') === String(n)) continue;

    const textParts: string[] = [];
    for (let k = Math.max(0, i - 2); k <= i; k += 1) {
      const pText = extractPostText(posts[k], '.wall-body, .comment-body');
      if (pText) textParts.push(pText);
    }

    const pick = pickForContext(payload, usedSlugs, 'feed:' + n, {
      surface: 'feed',
      page: pageFilename() || 'feed.html',
      shelf: '',
      cat: '',
      text: textParts.join(' '),
    });
    if (!pick) continue;

    usedSlugs.push(pick.item.slug);
    const card = renderAdCard(pick, 'feed');
    card.setAttribute('data-mc-feed-ad', pick.item.slug);
    card.setAttribute('data-mc-feed-ad-for', String(n));
    insertAfter(post, card);
  }
}

export async function interlaceFeed(wrap: Element | null): Promise<void> {
  if (!wrap) return;
  if (isBlockedAdUrl() || isProfileWall(wrap)) {
    wrap.querySelectorAll('[data-mc-feed-ad]').forEach((el) => el.remove());
    return;
  }
  const stamp = nextStamp(wrap);
  const payload = await loadAds();
  if (!wrap.isConnected || slotSeq.get(wrap) !== stamp) return;
  interlaceFeedWith(wrap, payload);
}

export function interlaceFeedCommentsWith(
  list: Element | null,
  payload: AdsPayload | null,
  postBody = '',
): void {
  if (!list) return;
  list.querySelectorAll('[data-mc-feed-comment-ad]').forEach((el) => el.remove());

  if (isBlockedAdUrl() || isProfileWall(list) || !payload || !payload.ok || !payload.settings || !payload.items.length) return;
  if (!surfaceEnabled(payload.settings)('feed')) return;

  const every = clampFeedEvery(payload.settings.feedEvery);
  const comments = Array.from(list.children).filter((el) => el.classList.contains('wall-comment'));
  const usedSlugs: string[] = [];

  for (let i = 0; i < comments.length; i += 1) {
    if ((i + 1) % every !== 0) continue;
    const comment = comments[i];
    const prevComment = i > 0 ? comments[i - 1] : null;
    const text = [
      postBody,
      prevComment ? extractPostText(prevComment, '.comment-body') : '',
      extractPostText(comment, '.comment-body'),
    ].join(' ').trim();

    const pick = pickForContext(payload, usedSlugs, 'feedc:' + i + ':' + postBody.slice(0, 48), {
      surface: 'feed',
      page: pageFilename() || 'feed.html',
      shelf: '',
      cat: '',
      text,
    });
    if (!pick) continue;

    usedSlugs.push(pick.item.slug);
    const card = renderAdCard(pick, 'inline');
    card.setAttribute('data-mc-feed-comment-ad', pick.item.slug);
    insertAfter(comment, card);
  }
}

export async function interlaceFeedComments(list: Element | null, postBody = ''): Promise<void> {
  if (!list) return;
  if (isBlockedAdUrl() || isProfileWall(list)) {
    list.querySelectorAll('[data-mc-feed-comment-ad]').forEach((el) => el.remove());
    return;
  }
  const stamp = nextStamp(list);
  const payload = await loadAds();
  if (!list.isConnected || slotSeq.get(list) !== stamp) return;
  interlaceFeedCommentsWith(list, payload, postBody);
}

export function syncJournalWith(wrap: Element | null, payload: AdsPayload | null): void {
  if (!wrap) return;
  const isSingle = wrap.classList.contains('journal-single');
  const surface = isSingle ? 'journal_article' : 'journal_index';
  wrap.querySelectorAll('[data-mc-journal-ad]').forEach((el) => el.remove());
  if (
    isBlockedAdUrl()
    || !payload
    || !payload.ok
    || !payload.settings
    || !payload.items.length
    || !surfaceEnabled(payload.settings)(surface)
  ) return;

  if (isSingle) {
    const entry = wrap.querySelector('.journal-full') || wrap.querySelector('.journal-entry');
    if (!entry) return;
    const titleTxt = entry.querySelector('.journal-entry-title')?.textContent?.trim() || '';
    const bodyTxt = entry.querySelector('.journal-body')?.textContent?.trim() || '';
    const text = (titleTxt + ' ' + bodyTxt).trim();
    const qs = typeof location !== 'undefined' ? (location.search || '') : '';
    const pick = pickForContext(payload, [], 'journal:art:' + qs + ':' + titleTxt.slice(0, 48), {
      surface: 'journal_article',
      page: 'journal.html',
      shelf: '',
      cat: '',
      text,
    });
    if (!pick) return;
    const card = renderAdCard(pick, 'default');
    card.setAttribute('data-mc-journal-ad', pick.item.slug);
    insertAfter(entry, card);
    return;
  }

  const entries = wrap.querySelectorAll('.journal-entry');
  if (!entries.length) return;
  const titles = Array.from(entries)
    .map((e) => e.querySelector('.journal-entry-title')?.textContent?.trim() || '')
    .filter(Boolean)
    .join(' ');
  const mast = wrap.querySelector('.journal-title')?.textContent?.trim() || 'Journal';
  const qs = typeof location !== 'undefined' ? (location.search || '') : '';
  const pick = pickForContext(payload, [], 'journal:idx:' + qs, {
    surface: 'journal_index',
    page: 'journal.html',
    shelf: '',
    cat: '',
    text: (mast + ' ' + titles).trim(),
  });
  if (!pick) return;
  const card = renderAdCard(pick, 'default');
  card.setAttribute('data-mc-journal-ad', pick.item.slug);
  const pager = wrap.querySelector('.board-pages');
  if (pager) insertBefore(pager, card);
  else wrap.appendChild(card);
}

export async function syncJournal(root?: Element | null): Promise<void> {
  if (typeof document === 'undefined') return;
  const wrap = root
    ? (root.classList.contains('journal') ? root : (root.querySelector('.journal') || root))
    : document.querySelector('.journal');
  if (!wrap) return;
  if (isBlockedAdUrl()) {
    wrap.querySelectorAll('[data-mc-journal-ad]').forEach((el) => el.remove());
    return;
  }
  const stamp = nextStamp(wrap);
  const payload = await loadAds();
  if (!wrap.isConnected || slotSeq.get(wrap) !== stamp) return;
  syncJournalWith(wrap, payload);
}

const mcAds = {
  syncAds,
  syncLibrary,
  syncBoardSlot,
  syncTopic,
  syncSearch,
  syncJournal,
  interlaceFeed,
  interlaceFeedComments,
};

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  (window as unknown as McWindowView).mcAds = mcAds;
  document.dispatchEvent(new CustomEvent('mc-ads-ready'));
}

export interface LibWorkLink { label: string; href: string | null; }
export interface LibWork { title: string; links: LibWorkLink[]; note: string; id: string; }
export interface LibGroup { name: string; id: string; works: LibWork[]; }
export interface LibCat { id: string; name: string; desc: string; groups: LibGroup[]; _seenUl?: boolean; }
export interface LibModel { intro: string; cats: LibCat[]; }

function libSlug(s: unknown): string {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function parseLibraryDom(main: Element): LibModel {
  const cats: LibCat[] = [];
  let intro = '';
  let cat: LibCat | null = null, group: LibGroup | null = null;
  Array.prototype.forEach.call(main.children, function (el: Element) {
    const tag = el.tagName;
    if (tag === 'H1') return;
    if (tag === 'P') {
      if (!cat) { if (!intro) intro = el.textContent!.trim(); return; }
      if (!cat._seenUl && !cat.desc) cat.desc = el.textContent!.trim();
      return;
    }
    if (tag === 'H2') {
      cat = { id: el.id || libSlug(el.textContent), name: el.textContent!.trim(), desc: '', groups: [], _seenUl: false };
      group = { name: '', id: '', works: [] };
      cat.groups.push(group);
      cats.push(cat);
      return;
    }
    if (tag === 'H3' && cat) {
      if (group && !group.works.length && !group.name) { group.name = el.textContent!.trim(); group.id = el.id || libSlug(el.textContent); }
      else { group = { name: el.textContent!.trim(), id: el.id || libSlug(el.textContent), works: [] }; cat.groups.push(group); }
      return;
    }
    if (tag === 'UL' && el.classList.contains('library') && cat) {
      cat._seenUl = true;
      if (!group) { group = { name: '', id: '', works: [] }; cat.groups.push(group); }
      const g = group;
      Array.prototype.forEach.call(el.children, function (li: Element) {
        if (li.tagName !== 'LI') return;
        const strong = li.querySelector('strong');
        const links = Array.prototype.map.call(li.querySelectorAll('a'), function (a: Element): LibWorkLink {
          return { label: a.textContent!.trim(), href: a.getAttribute('href') };
        }) as LibWorkLink[];
        let note = '';
        const last = li.querySelector('a:last-of-type');
        if (last) { let n = last.nextSibling; while (n) { note += n.textContent as string; n = n.nextSibling; } }
        note = note.replace(/^[\s··]+/, '').trim();
        g.works.push({ title: strong ? strong.textContent!.trim() : li.textContent!.trim(), links: links, note: note, id: li.id || '' });
      });
      return;
    }
  });
  cats.forEach(function (c: LibCat) { c.groups = c.groups.filter(function (g: LibGroup) { return g.works.length > 0; }); delete c._seenUl; });
  return { intro: intro, cats: cats };
}

export function mountParsedLibrary(main: Element | null): void {
  if (!main || main.querySelector('mc-library')) return;
  if (!main.querySelector('h2[id] + p, h2[id] + ul.library, ul.library')) return;
  const model = parseLibraryDom(main);
  if (!model.cats.length) return;
  const node = document.createElement('mc-library') as HTMLElement & { model: LibModel };
  node.model = model;
  Array.prototype.slice.call(main.children).forEach(function (el: Element) {
    if (/^(H1|H2|H3|P|UL)$/.test(el.tagName) || el.matches('aside.mc-support, aside.mc-edition')) main.removeChild(el);
  });
  main.insertBefore(node, main.firstChild);
}

/* ---- Community Index & Category Live Updates (lazy off app/views/board.ts) ---- */

export interface BoardKitLike {
  API: string;
  state: { key?: string; myHash?: string };
  isMuted: (hash: string) => boolean;
  blockedOut: (d: unknown) => boolean;
  notifCacheSet: (n: number) => void;
}

export interface BoardIndexViewLike {
  isConnected: boolean;
  kit: BoardKitLike;
  stats: Record<string, { topics?: number; posts?: number; last?: number; latest?: Record<string, unknown> }> | null;
  unreadTotal: number;
  byCat: Record<string, number> | null;
  _refetchT?: ReturnType<typeof setTimeout>;
  _unreadT?: ReturnType<typeof setTimeout>;
}

export interface BoardCatViewLike {
  isConnected: boolean;
  kit: BoardKitLike;
  catKey: string;
  pageNum: number;
  payload: { topics: Array<Record<string, unknown>>; total?: number; per?: number; page?: number } | null;
  unread: number[] | null;
  _refetchT?: ReturnType<typeof setTimeout>;
}

type FetchRetryFn = (url: string, opts: RequestInit, backoff: number[]) => Promise<Response>;

function boardJsonPost(b: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) };
}

function boardWin(): McWindowView {
  return typeof window !== 'undefined' ? (window as unknown as McWindowView) : {};
}

function refetchBoardUnread(view: BoardIndexViewLike): void {
  const kit = view.kit;
  if (!kit || !kit.state.key) return;
  if (view._unreadT) clearTimeout(view._unreadT);
  view._unreadT = setTimeout(() => {
    if (!view.isConnected) return;
    boardWin().mcStore?.invalidate(kit.API + '/board/unread');
    fetch(kit.API + '/board/unread', boardJsonPost({ key: kit.state.key }))
      .then((r) => r.json())
      .then((d: { ok?: boolean; total?: number; byCat?: Record<string, number> }) => {
        if (!view.isConnected || kit.blockedOut(d) || !d.ok) return;
        view.unreadTotal = d.total || 0;
        view.byCat = d.byCat || null;
      })
      .catch(() => {});
  }, 600);
}

export function boardIndexResync(view: BoardIndexViewLike, fetchRetry: FetchRetryFn): void {
  if (view._refetchT) clearTimeout(view._refetchT);
  const kit = view.kit;
  view._refetchT = setTimeout(() => {
    if (!view.isConnected) return;
    boardWin().mcStore?.invalidate(kit.API + '/board');
    fetchRetry(kit.API + '/board?cb=' + Date.now(), {}, [1000])
      .then((r) => r.json())
      .then((d: { ok?: boolean; cats?: BoardIndexViewLike['stats'] }) => {
        if (view.isConnected && d && d.ok && d.cats) view.stats = d.cats;
      })
      .catch(() => {});
  }, 1500);
  refetchBoardUnread(view);
}

export function boardIndexLive(
  view: BoardIndexViewLike,
  m: Record<string, unknown> | null | undefined,
  fetchRetry: FetchRetryFn,
): void {
  if (!m || !view.stats) return;
  if (m.t === 'moderation' || m.t === 'moved') {
    boardIndexResync(view, fetchRetry);
    return;
  }
  const cat = typeof m.cat === 'string' ? m.cat : '';
  if (!cat) return;
  const s = view.stats;
  if (m.t === 'new-topic' && m.topic && typeof m.topic === 'object') {
    const topic = m.topic as Record<string, unknown>;
    const cur = s[cat] || { topics: 0, posts: 0 };
    view.stats = {
      ...s,
      [cat]: {
        ...cur,
        topics: (cur.topics || 0) + 1,
        posts: (cur.posts || 0) + 1,
        last: Number(topic.last) || 0,
        latest: {
          topic_id: topic.id,
          id: topic.id,
          title: topic.title,
          author_hash: topic.author_hash,
          nick: topic.nick,
          created_at: topic.created_at,
        },
      },
    };
    const ah = typeof topic.author_hash === 'string' ? topic.author_hash : '';
    if (view.kit.state.key && ah !== view.kit.state.myHash && !(ah && view.kit.isMuted(ah))) {
      view.unreadTotal = (view.unreadTotal || 0) + 1;
      view.byCat = { ...(view.byCat || {}), [cat]: ((view.byCat && view.byCat[cat]) || 0) + 1 };
    }
  } else if (m.t === 'topic-stats') {
    const cur = s[cat];
    if (!cur) return;
    const nextPosts = m.retracted ? Math.max(0, (cur.posts || 1) - 1) : (cur.posts || 0) + 1;
    view.stats = {
      ...s,
      [cat]: {
        ...cur,
        posts: nextPosts,
        last: Number(m.last) || 0,
        latest: {
          topic_id: m.topic_id,
          id: m.last_id,
          title: m.title || (cur.latest && cur.latest.title) || 'a thread',
          author_hash: m.author_hash,
          nick: m.nick,
          created_at: m.last,
        },
      },
    };
    const ah = typeof m.author_hash === 'string' ? m.author_hash : '';
    if (m.retracted || (view.kit.state.key && ah !== view.kit.state.myHash && !(ah && view.kit.isMuted(ah)))) {
      refetchBoardUnread(view);
    }
  }
}

export function boardIndexMarkAllRead(view: BoardIndexViewLike, stampFresh: () => void): void {
  const kit = view.kit;
  fetch(kit.API + '/board/read-all', boardJsonPost({ key: kit.state.key }))
    .then(() => {
      view.unreadTotal = 0;
      view.byCat = {};
      boardWin().mcStore?.invalidate(kit.API + '/board/unread');
      kit.notifCacheSet(0);
      boardWin().mcBadges?.set('notif', 0);
      stampFresh();
    })
    .catch(() => {});
}

export function boardCatResync(view: BoardCatViewLike, fetchRetry: FetchRetryFn): void {
  if (view._refetchT) clearTimeout(view._refetchT);
  const kit = view.kit;
  view._refetchT = setTimeout(() => {
    if (!view.isConnected) return;
    boardWin().mcStore?.invalidate(kit.API + '/board/cat?cat=' + view.catKey);
    fetchRetry(kit.API + '/board/cat?cat=' + view.catKey + '&p=' + view.pageNum + '&cb=' + Date.now(), {}, [1000])
      .then((r) => r.json())
      .then((d: { ok?: boolean } & BoardCatViewLike['payload']) => {
        if (view.isConnected && d && d.ok) view.payload = d;
      })
      .catch(() => {});
    if (kit.state.key) {
      boardWin().mcStore?.invalidate(kit.API + '/board/reads');
      fetch(kit.API + '/board/reads', boardJsonPost({ key: kit.state.key, cat: view.catKey }))
        .then((r) => r.json())
        .then((rd: { ok?: boolean; unread?: number[] }) => {
          if (view.isConnected && !kit.blockedOut(rd) && rd && rd.ok) view.unread = rd.unread || [];
        })
        .catch(() => {});
    }
  }, 1500);
}

export function boardCatLive(
  view: BoardCatViewLike,
  m: Record<string, unknown> | null | undefined,
  sortTopics: (arr: Array<Record<string, unknown>>) => Array<Record<string, unknown>>,
  fetchRetry: FetchRetryFn,
): void {
  if (!m || !view.payload) return;
  if (m.cat !== view.catKey && m.from !== view.catKey) return;
  const p = view.payload;
  if (m.t === 'new-topic' && m.cat === view.catKey && m.topic && typeof m.topic === 'object') {
    const topic = m.topic as Record<string, unknown>;
    const tid = Number(topic.id) || 0;
    const ah = typeof topic.author_hash === 'string' ? topic.author_hash : '';
    if (tid && view.kit.state.key && ah !== view.kit.state.myHash && !(ah && view.kit.isMuted(ah))) {
      const u = Array.isArray(view.unread) ? view.unread : [];
      if (u.indexOf(tid) === -1) view.unread = [...u, tid];
    }
    if (view.pageNum !== 1) return;
    if (p.topics.some((t) => Number(t.id) === tid)) return;
    view.payload = { ...p, topics: sortTopics([topic, ...p.topics]), total: (p.total || 0) + 1 };
  } else if (m.t === 'topic-stats' && m.cat === view.catKey) {
    const tid = Number(m.topic_id) || 0;
    const ah = typeof m.author_hash === 'string' ? m.author_hash : '';
    if (!m.retracted && tid && view.kit.state.key && ah !== view.kit.state.myHash && !(ah && view.kit.isMuted(ah))) {
      const u = Array.isArray(view.unread) ? view.unread : [];
      if (u.indexOf(tid) === -1) view.unread = [...u, tid];
    }
    if (p.topics.some((t) => Number(t.id) === tid)) {
      const topics = p.topics.map((x) =>
        Number(x.id) === tid
          ? { ...x, replies: m.replies, last: m.last, last_id: m.last_id, author_hash: m.author_hash, nick: m.nick }
          : x,
      );
      view.payload = { ...p, topics: sortTopics(topics) };
    } else if (view.pageNum === 1) {
      boardCatResync(view, fetchRetry);
    }
  } else if ((m.t === 'moderation' && m.act === 'delete') || m.t === 'moved') {
    const tid = Number(m.id) || 0;
    if (Array.isArray(view.unread) && tid) view.unread = view.unread.filter((id) => id !== tid);
    if (!p.topics.some((t) => Number(t.id) === tid)) return;
    view.payload = { ...p, topics: p.topics.filter((t) => Number(t.id) !== tid), total: Math.max(0, (p.total || 1) - 1) };
  } else if (
    m.t === 'moderation' &&
    (m.act === 'lock' || m.act === 'unlock' || m.act === 'sticky' || m.act === 'unsticky' || m.act === 'readonly' || m.act === 'unreadonly')
  ) {
    const tid = Number(m.topic_id) || 0;
    if (!p.topics.some((t) => Number(t.id) === tid)) return;
    const topics = p.topics.map((t) =>
      Number(t.id) === tid
        ? {
            ...t,
            locked: m.locked != null ? m.locked : t.locked,
            sticky: m.sticky != null ? m.sticky : t.sticky,
            readonly: m.readonly != null ? m.readonly : t.readonly,
          }
        : t,
    );
    view.payload = { ...p, topics: sortTopics(topics) };
  }
}
