/* Unit tests for app/views/board_door.ts — Lérins Press card rendering,
   OpenGraph feed cards & link-preview context extraction, non-repeating
   feed/topic interlacing, pruning cleanup, adminsonly guard, and zero-affiliate
   markup invariants. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

class FakeClassList {
  private set = new Set<string>();
  private host: FakeEl;
  constructor(host: FakeEl) { this.host = host; }
  syncFrom(raw: string): void {
    this.set = new Set(raw.split(/\s+/).filter(Boolean));
  }
  toString(): string {
    return Array.from(this.set).join(' ');
  }
  contains(c: string): boolean { return this.set.has(c); }
  add(...cs: string[]): void {
    cs.forEach((c) => this.set.add(c));
    this.host._className = this.toString();
  }
  remove(...cs: string[]): void {
    cs.forEach((c) => this.set.delete(c));
    this.host._className = this.toString();
  }
}

class FakeEl {
  tagName: string;
  _className = '';
  classList: FakeClassList;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  _textContent = '';
  id = '';
  href = '';
  src = '';
  alt = '';
  rel = '';
  width = 0;
  height = 0;
  loading = '';
  decoding = '';
  tabIndex = 0;
  hidden = false;
  style: Record<string, string> = {};
  private listeners = new Map<string, Array<() => void>>();

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
    this.classList = new FakeClassList(this);
  }

  get className(): string { return this._className; }
  set className(v: string) {
    this._className = v;
    this.classList.syncFrom(v);
  }

  get textContent(): string { return this._textContent; }
  set textContent(v: string) {
    this._textContent = String(v);
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }

  get nextSibling(): FakeEl | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
  }
  get nextElementSibling(): FakeEl | null { return this.nextSibling; }
  get firstElementChild(): FakeEl | null { return this.children[0] || null; }
  get previousElementSibling(): FakeEl | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx > 0 ? this.parentNode.children[idx - 1] : null;
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === 'id') this.id = String(v);
    if (k === 'class') this.className = String(v);
    if (k === 'href') this.href = String(v);
    if (k === 'src') this.src = String(v);
    if (k === 'hidden') this.hidden = true;
  }
  getAttribute(k: string): string | null {
    if (k === 'id' && this.id) return this.id;
    if (k === 'href' && this.href) return this.href;
    if (k === 'src' && this.src) return this.src;
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
    if (k === 'hidden') this.hidden = false;
  }
  get isConnected(): boolean { return true; }
  hasChildNodes(): boolean { return this.children.length > 0; }
  closest(sel: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  appendChild(child: FakeEl): FakeEl {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: FakeEl, ref: FakeEl | null): FakeEl {
    child.remove();
    child.parentNode = this;
    if (!ref) {
      this.children.push(child);
      return child;
    }
    const idx = this.children.indexOf(ref);
    if (idx === -1) this.children.push(child);
    else this.children.splice(idx, 0, child);
    return child;
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx !== -1) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  addEventListener(type: string, cb: () => void): void {
    const arr = this.listeners.get(type) || [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  dispatchSimple(type: string): void {
    for (const cb of this.listeners.get(type) || []) cb();
  }

  private matchesOne(sel: string): boolean {
    const s = sel.trim();
    if (s.startsWith('.')) return this.classList.contains(s.slice(1));
    if (s.startsWith('#')) return this.id === s.slice(1);
    const tagCls = /^([a-z0-9-]+)\.([a-z0-9_-]+)$/i.exec(s);
    if (tagCls) return this.tagName === tagCls[1].toUpperCase() && this.classList.contains(tagCls[2]);
    const tagAttr = /^([a-z0-9-]+)#([a-z0-9-]+)$/i.exec(s);
    if (tagAttr) return this.tagName === tagAttr[1].toUpperCase() && this.id === tagAttr[2];
    const tagBracket = /^([a-z0-9-]+)\[([^\]=]+)(?:="([^"]*)")?\]$/i.exec(s);
    if (tagBracket) {
      if (this.tagName !== tagBracket[1].toUpperCase() || !this.hasAttribute(tagBracket[2])) return false;
      return tagBracket[3] === undefined || this.getAttribute(tagBracket[2]) === tagBracket[3];
    }
    const attrM = /^\[([^\]=]+)(?:="([^"]*)")?\]$/.exec(s);
    if (attrM) {
      if (!this.hasAttribute(attrM[1])) return false;
      return attrM[2] === undefined || this.getAttribute(attrM[1]) === attrM[2];
    }
    return this.tagName === s.toUpperCase();
  }

  matches(selector: string): boolean {
    return selector.split(',').some((part) => this.matchesOne(part));
  }

  querySelectorAll(selector: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (node: FakeEl): void => {
      for (const ch of node.children) {
        if (ch.matches(selector)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] || null;
  }

  serialize(): string {
    const attrs = Array.from(this.attrs.entries())
      .map(([k, v]) => `${k}="${v}"`)
      .concat(this.className ? [`class="${this.className}"`] : [])
      .concat(this.href ? [`href="${this.href}"`] : [])
      .concat(this.src ? [`src="${this.src}"`] : []);
    const inner = this.textContent + this.children.map((c) => c.serialize()).join('');
    return `<${this.tagName.toLowerCase()} ${attrs.join(' ')}>${inner}</${this.tagName.toLowerCase()}>`;
  }
}

function installFakeDom() {
  const head = new FakeEl('head');
  const rootEl = new FakeEl('html');
  const doc = {
    head,
    rootEl,
    title: '',
    createElement: (tag: string) => new FakeEl(tag),
    getElementById: (id: string) => head.children.find((c) => c.id === id) || null,
    querySelector: (sel: string) => rootEl.querySelector(sel),
    querySelectorAll: (sel: string) => rootEl.querySelectorAll(sel),
    createTreeWalker: () => ({}),
    dispatchEvent: () => true,
  };
  const win = {
    mcAsset: (name: string) => name + '?v=123456',
  };
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).window = win;
  return { doc, head, rootEl, win };
}

const { doc, head, rootEl } = installFakeDom();
const Engine = await import('../../app/views/board_door.ts');
const Ads = await import('../../purescript/output/Domain.Ads/index.js');

const ITEMS = [
  {
    slug: 'the-commonitory',
    title: 'The Commonitory',
    author: 'St. Vincent of Lérins',
    collection: 'lerins-fathers',
    collectionName: 'Lérins Fathers',
    seriesNo: 1,
    description: 'Antiquity, universality, and consent in Christian doctrine.',
    url: 'https://press.merecatholicity.com/titles/the-commonitory/',
    cover: 'the-commonitory',
    released: '2026-11-01',
    scheduleRank: 0,
  },
  {
    slug: 'the-confessions-of-st-augustine',
    title: 'The Confessions of St. Augustine',
    author: 'St. Augustine',
    collection: 'lerins-devotions',
    collectionName: 'Lérins Devotions',
    seriesNo: 2,
    description: 'The classic spiritual autobiography of grace and conversion.',
    url: 'https://press.merecatholicity.com/titles/the-confessions-of-st-augustine/',
    cover: 'the-confessions-of-st-augustine',
    released: '2026-11-10',
    scheduleRank: 1,
  },
  {
    slug: 'heretics-and-orthodoxy',
    title: 'Heretics and Orthodoxy',
    author: 'G. K. Chesterton',
    collection: 'lerins-chesterton',
    collectionName: 'Lérins Chesterton',
    seriesNo: 1,
    description: 'Chesterton’s two great essays on creed and modern error.',
    url: 'https://press.merecatholicity.com/titles/heretics-and-orthodoxy/',
    cover: 'heretics-and-orthodoxy',
    released: '2026-11-15',
    scheduleRank: 2,
  },
  {
    slug: 'the-federalist-papers',
    title: 'The Federalist Papers',
    author: 'Hamilton, Madison, Jay',
    collection: 'lerins-america',
    collectionName: 'Lérins America',
    seriesNo: 1,
    description: 'Essays on the American Constitution and republic.',
    url: 'https://press.merecatholicity.com/titles/the-federalist-papers/',
    cover: 'the-federalist-papers',
    released: '2026-11-20',
    scheduleRank: 3,
  },
];

function mkPayload(overrides: Partial<typeof Ads.defaults> = {}) {
  return {
    ok: true,
    settings: { ...Ads.defaults, ...overrides },
    totalScheduled: 10,
    revised: '2026-12-10',
    fetchedAt: 1784160000,
    items: ITEMS,
  };
}

test('renderAdCard builds default/inline book cards with cover fallback and zero affiliate markup', () => {
  const card = Engine.renderAdCard({
    item: ITEMS[0],
    bucket: 'religious',
    ownWork: true,
    topTier: true,
    weight: 100,
  }, 'inline') as unknown as FakeEl;

  assert.ok(card.classList.contains('mc-edition'));
  assert.ok(card.classList.contains('mc-edition-inline'));
  const htmlStr = card.serialize();
  assert.ok(htmlStr.includes('Lérins Press'));
  assert.ok(htmlStr.includes('This work in print'));
  assert.ok(htmlStr.includes('The Commonitory'));
  assert.ok(htmlStr.includes('See this edition'));
  assert.ok(!/amazon\.com|lerinspress-20|sponsored|affiliate/i.test(htmlStr));

  // support.css injected once via window.mcAsset('support.css')
  const cssLink = head.children.find((c) => c.id === 'mc-support-css');
  assert.ok(cssLink);
  assert.equal(cssLink.href, 'support.css?v=123456');

  // cover image falls back to Lérins Press shield on error
  const img = card.querySelector('img')!;
  assert.equal(img.src, '/api/comments/ads/cover?slug=the-commonitory');
  img.dispatchSimple('error');
  assert.equal(img.src, 'theme/lerins-shield.webp');
});

test('renderAdCard feed variant uses the 1200x630 OpenGraph social card image and .mc-og layout', () => {
  const card = Engine.renderAdCard({
    item: ITEMS[2],
    bucket: 'classics',
    ownWork: false,
    topTier: true,
    weight: 50,
  }, 'feed') as unknown as FakeEl;

  assert.ok(card.classList.contains('mc-edition-feed'));
  const og = card.querySelector('.mc-og')!;
  assert.ok(og);
  const img = card.querySelector('img')!;
  assert.equal(img.src, '/api/comments/ads/cover?slug=heretics-and-orthodoxy&kind=card');
  const htmlStr = card.serialize();
  assert.ok(htmlStr.includes('press.merecatholicity.com'));
  assert.ok(htmlStr.includes('View at Lérins Press'));
  assert.ok(!/amazon\.com|lerinspress-20|sponsored|affiliate/i.test(htmlStr));

  img.dispatchSimple('error');
  assert.equal(img.src, 'theme/lerins-shield.webp');
});

test('interlaceFeedWith inserts non-repeating ads every N posts, ignores live prepends, and cleans pruned orphans', () => {
  const wrap = new FakeEl('div');
  const sentinel = new FakeEl('div');
  sentinel.className = 'wall-sentinel';
  wrap.appendChild(sentinel);

  for (let i = 0; i < 9; i += 1) {
    const post = new FakeEl('article');
    post.className = 'wall-post';
    const body = new FakeEl('div');
    body.className = 'wall-body';
    body.textContent = 'Christian theology and patristic prayer post ' + i;
    post.appendChild(body);
    wrap.insertBefore(post, sentinel);
  }

  const payload = mkPayload({ feedEvery: 3 });
  Engine.interlaceFeedWith(wrap as unknown as Element, payload);

  const ads1 = wrap.querySelectorAll('[data-mc-feed-ad]');
  assert.equal(ads1.length, 3, '9 posts with feedEvery=3 yields 3 interlaced feed ads');
  assert.deepEqual(
    ads1.map((a) => a.getAttribute('data-mc-feed-ad-for')),
    ['3', '6', '9'],
  );
  const slugs1 = ads1.map((a) => a.getAttribute('data-mc-feed-ad'));
  assert.equal(new Set(slugs1).size, 3, 'all 3 feed ads on screen must be distinct books');

  // Prepending a live post at the top must not shift sequence numbers or duplicate ads
  const livePost = new FakeEl('article');
  livePost.className = 'wall-post';
  livePost.textContent = 'Live post';
  wrap.insertBefore(livePost, wrap.children[0]);
  Engine.interlaceFeedWith(wrap as unknown as Element, payload);
  assert.equal(livePost.getAttribute('data-feed-seq'), '0');
  assert.equal(wrap.querySelectorAll('[data-mc-feed-ad]').length, 3);

  // Pruning the top posts leaves the ad for seq=3 orphaned -> cleanup removes it
  while (wrap.children[0] && wrap.children[0] !== ads1[0]) {
    wrap.children[0].remove();
  }
  Engine.interlaceFeedWith(wrap as unknown as Element, payload);
  assert.equal(wrap.querySelectorAll('[data-mc-feed-ad]').length, 2);
  assert.deepEqual(
    wrap.querySelectorAll('[data-mc-feed-ad]').map((a) => a.getAttribute('data-mc-feed-ad-for')),
    ['6', '9'],
  );

  // Disabling feed ads removes all existing feed ads
  Engine.interlaceFeedWith(wrap as unknown as Element, mkPayload({ feedOn: false }));
  assert.equal(wrap.querySelectorAll('[data-mc-feed-ad]').length, 0);
});

test('interlaceFeedWith uses unfurled .mc-og link preview text for contextual relevance', () => {
  const wrap = new FakeEl('div');
  for (let i = 0; i < 3; i += 1) {
    const post = new FakeEl('article');
    post.className = 'wall-post';
    const body = new FakeEl('div');
    body.className = 'wall-body';
    body.textContent = 'https://example.com/article';
    const ogTitle = new FakeEl('div');
    ogTitle.className = 'mc-og-title';
    ogTitle.textContent = 'American Constitution and Congress debate';
    const ogDesc = new FakeEl('div');
    ogDesc.className = 'mc-og-desc';
    ogDesc.textContent = 'Presidential election and Senate legislation.';
    post.appendChild(body);
    post.appendChild(ogTitle);
    post.appendChild(ogDesc);
    wrap.appendChild(post);
  }

  Engine.interlaceFeedWith(wrap as unknown as Element, mkPayload({ feedEvery: 3 }));
  const ad = wrap.querySelector('[data-mc-feed-ad]');
  assert.ok(ad);
  assert.equal(ad.getAttribute('data-mc-feed-ad'), 'the-federalist-papers');
});

test('syncTopicWith interlaces non-repeating inline ads and excludes adminsonly', () => {
  const list = new FakeEl('div');
  for (let i = 0; i < 8; i += 1) {
    const c = new FakeEl('article');
    c.className = 'comment';
    const b = new FakeEl('div');
    b.className = 'comment-body';
    b.textContent = 'Discussion on church councils and theology ' + i;
    c.appendChild(b);
    list.appendChild(c);
  }

  const payload = mkPayload({ topicEvery: 4 });
  Engine.syncTopicWith(list as unknown as Element, payload, 'theology', 'Councils', 1);
  const topicAds = list.querySelectorAll('[data-mc-topic-ad]');
  assert.equal(topicAds.length, 2);
  assert.notEqual(
    topicAds[0].getAttribute('data-mc-topic-ad'),
    topicAds[1].getAttribute('data-mc-topic-ad'),
  );

  Engine.syncTopicWith(list as unknown as Element, payload, 'adminsonly', 'Private room', 1);
  assert.equal(list.querySelectorAll('[data-mc-topic-ad]').length, 0);
});

test('interlaceFeedCommentsWith interlaces compact inline ads every feedEvery comments and respects feedOn', () => {
  const list = new FakeEl('div');
  for (let i = 0; i < 6; i += 1) {
    const c = new FakeEl('article');
    c.className = 'wall-comment';
    const b = new FakeEl('div');
    b.className = 'comment-body';
    b.textContent = 'Patristic commentary ' + i;
    c.appendChild(b);
    list.appendChild(c);
  }

  Engine.interlaceFeedCommentsWith(list as unknown as Element, mkPayload({ feedEvery: 3 }), 'Post body');
  const ads = list.querySelectorAll('[data-mc-feed-comment-ad]');
  assert.equal(ads.length, 2);
  assert.ok(ads[0].classList.contains('mc-edition-inline'));
  assert.notEqual(
    ads[0].getAttribute('data-mc-feed-comment-ad'),
    ads[1].getAttribute('data-mc-feed-comment-ad'),
  );

  Engine.interlaceFeedCommentsWith(list as unknown as Element, mkPayload({ feedOn: false }), 'Post body');
  assert.equal(list.querySelectorAll('[data-mc-feed-comment-ad]').length, 0);
});

test('Inbox (?dm=, messages.html) and Profile (profile.html, /@alice, ?u=, [data-wall-author]) never render interlaced ads', () => {
  const prevLoc = (globalThis as Record<string, unknown>).location;
  try {
    for (const loc of [
      { pathname: '/messages.html', search: '' },
      { pathname: '/community.html', search: '?dm=abc123' },
      { pathname: '/profile.html', search: '' },
      { pathname: '/@alice', search: '' },
      { pathname: '/community.html', search: '?u=abc' },
      { pathname: '/community.html', search: '?me=xyz' },
    ]) {
      (globalThis as Record<string, unknown>).location = loc;
      const wrap = new FakeEl('div');
      for (let i = 0; i < 4; i += 1) {
        const p = new FakeEl('article');
        p.className = 'wall-post';
        p.textContent = 'Post ' + i;
        wrap.appendChild(p);
      }
      Engine.interlaceFeedWith(wrap as unknown as Element, mkPayload({ feedEvery: 3, feedOn: true }));
      assert.equal(wrap.querySelectorAll('[data-mc-feed-ad]').length, 0, `${loc.pathname}${loc.search} must stay feed-ad-free`);

      const clist = new FakeEl('div');
      for (let i = 0; i < 4; i += 1) {
        const c = new FakeEl('article');
        c.className = 'wall-comment';
        c.textContent = 'Comment ' + i;
        clist.appendChild(c);
      }
      Engine.interlaceFeedCommentsWith(clist as unknown as Element, mkPayload({ feedEvery: 3, feedOn: true }), 'Body');
      assert.equal(clist.querySelectorAll('[data-mc-feed-comment-ad]').length, 0, `${loc.pathname}${loc.search} must stay comment-ad-free`);
    }

    // [data-wall-author] on the wall itself or on an ancestor blocks feed & comment ads even on feed.html
    (globalThis as Record<string, unknown>).location = { pathname: '/feed.html', search: '' };
    const host = new FakeEl('section');
    host.setAttribute('data-wall-author', 'alice');
    const wall = new FakeEl('div');
    for (let i = 0; i < 4; i += 1) {
      const p = new FakeEl('article');
      p.className = 'wall-post';
      p.textContent = 'Profile wall post ' + i;
      wall.appendChild(p);
    }
    const existingFeedAd = new FakeEl('aside');
    existingFeedAd.setAttribute('data-mc-feed-ad', 'stale');
    wall.appendChild(existingFeedAd);
    host.appendChild(wall);
    Engine.interlaceFeedWith(wall as unknown as Element, mkPayload({ feedEvery: 3, feedOn: true }));
    assert.equal(wall.querySelectorAll('[data-mc-feed-ad]').length, 0);

    const cHost = new FakeEl('div');
    cHost.setAttribute('data-wall-author', 'alice');
    for (let i = 0; i < 4; i += 1) {
      const c = new FakeEl('article');
      c.className = 'wall-comment';
      c.textContent = 'Profile comment ' + i;
      cHost.appendChild(c);
    }
    Engine.interlaceFeedCommentsWith(cHost as unknown as Element, mkPayload({ feedEvery: 3, feedOn: true }), 'Body');
    assert.equal(cHost.querySelectorAll('[data-mc-feed-comment-ad]').length, 0);
  } finally {
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('board_door.ts, journal_kit.ts, and support.css stay free of HTML sinks, any, and affiliate markers', () => {
  const doorSrc = readFileSync(join(root, 'app', 'views', 'board_door.ts'), 'utf8');
  const kitSrc = readFileSync(join(root, 'app', 'journal_kit.ts'), 'utf8');
  const cssSrc = readFileSync(join(root, 'styles', 'support.css'), 'utf8');

  assert.ok(doorSrc.includes("window.mcAsset('support.css')"));
  assert.ok(!doorSrc.includes('support.css?v='));
  assert.ok(!/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(doorSrc));
  assert.ok(!/:\s*any\b|\bas\s+any\b/.test(doorSrc));
  assert.ok(!/amazon\.com|lerinspress-20|rel="sponsored|Amazon Associate/i.test(doorSrc));
  assert.ok(!/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(kitSrc));
  assert.ok(!/:\s*any\b|\bas\s+any\b/.test(kitSrc));
  assert.ok(!kitSrc.includes('board_door'));
  assert.ok(!/mc-support|amazon\.com|lerinspress-20|Pinyon Script/i.test(cssSrc));
});

test('syncAds places matched cards on Bible, article, and corpus pages and hides rail on Inbox', async () => {
  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    json: async () => mkPayload(),
  })) as unknown as typeof fetch;

  try {
    // 1. Bible page (kjv.html): places card right before #bible-reader
    rootEl.children = [];
    const mainKjv = new FakeEl('main');
    const h1Kjv = new FakeEl('h1');
    h1Kjv.textContent = 'The Holy Bible';
    const pCanon = new FakeEl('p');
    pCanon.className = 'canon';
    const reader = new FakeEl('div');
    reader.id = 'bible-reader';
    mainKjv.appendChild(h1Kjv);
    mainKjv.appendChild(pCanon);
    mainKjv.appendChild(reader);
    rootEl.appendChild(mainKjv);
    doc.title = 'King James Version | Mere Catholicity';
    (globalThis as Record<string, unknown>).location = { pathname: '/kjv.html', search: '' };
    await Engine.syncAds();
    assert.equal(mainKjv.children.length, 4);
    assert.ok(mainKjv.children[2].hasAttribute('data-mc-page-ad'));
    assert.equal(mainKjv.children[3], reader);

    // 2. Hosted article (charting-communions.html): places card after consecutive p.canon leads
    rootEl.children = [];
    const mainArt = new FakeEl('main');
    const h1Art = new FakeEl('h1');
    h1Art.textContent = 'Charting mere catholicity';
    const c1 = new FakeEl('p'); c1.className = 'canon';
    const c2 = new FakeEl('p'); c2.className = 'canon';
    const bodyP = new FakeEl('p'); bodyP.textContent = 'Body paragraph';
    const secComments = new FakeEl('section'); secComments.setAttribute('data-comments', '');
    mainArt.appendChild(h1Art);
    mainArt.appendChild(c1);
    mainArt.appendChild(c2);
    mainArt.appendChild(bodyP);
    mainArt.appendChild(secComments);
    rootEl.appendChild(mainArt);
    doc.title = 'Charting mere catholicity';
    (globalThis as Record<string, unknown>).location = { pathname: '/charting-communions.html', search: '' };
    await Engine.syncAds();
    assert.ok(mainArt.children[3].hasAttribute('data-mc-page-ad'));
    assert.equal(mainArt.children[4], bodyP);

    // 3. Pandoc corpus book (hcc1.html): places card right after header#title-block-header
    rootEl.children = [];
    const mainBook = new FakeEl('main');
    const hdr = new FakeEl('header'); hdr.id = 'title-block-header';
    const toc = new FakeEl('nav'); toc.id = 'TOC';
    mainBook.appendChild(hdr);
    mainBook.appendChild(toc);
    rootEl.appendChild(mainBook);
    doc.title = 'History of the Christian Church, Volume I';
    (globalThis as Record<string, unknown>).location = { pathname: '/hcc1.html', search: '' };
    await Engine.syncAds();
    assert.ok(mainBook.children[1].hasAttribute('data-mc-page-ad'));
    assert.equal(mainBook.children[2], toc);

    // 4. Inbox: hides desktop rail (hidden + style.display) and renders zero page ads
    for (const loc of [
      { pathname: '/messages.html', search: '' },
      { pathname: '/community.html', search: '?dm=abc' },
    ]) {
      rootEl.children = [];
      const rail = new FakeEl('a');
      rail.className = 'mc-sb-press';
      rail.hidden = false;
      const m = new FakeEl('main');
      const mh1 = new FakeEl('h1'); mh1.textContent = 'Page';
      m.appendChild(mh1);
      rootEl.appendChild(rail);
      rootEl.appendChild(m);
      (globalThis as Record<string, unknown>).location = loc;
      await Engine.syncAds();
      assert.equal(rail.hidden, true, `${loc.pathname}${loc.search} must hide desktop rail`);
      assert.equal(rail.style.display, 'none');
      assert.equal(m.querySelectorAll('[data-mc-page-ad]').length, 0);
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('support.css gives .mc-edition cards 80% width on transparent ground and syncSidebarRail excludes topic/feed ad slugs', async () => {
  const cssSrc = readFileSync(join(root, 'styles', 'support.css'), 'utf8');
  for (const sel of ['.mc-edition', '.mc-edition-inline', '.mc-edition-feed', 'a.mc-og.mc-edition-og']) {
    const idx = cssSrc.indexOf(sel + ' {');
    assert.notEqual(idx, -1, `missing rule for ${sel}`);
    const block = cssSrc.slice(idx, cssSrc.indexOf('}', idx) + 1);
    assert.match(block, /background:\s*transparent;/, `${sel} must use transparent background`);
    if (sel !== 'a.mc-og.mc-edition-og') {
      assert.match(block, /width:\s*80%;/, `${sel} must use width: 80%`);
    }
  }
  assert.doesNotMatch(cssSrc, /var\(--surface\)|var\(--cream-2\)/);

  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    json: async () => mkPayload(),
  })) as unknown as typeof fetch;

  try {
    rootEl.children = [];
    const rail = new FakeEl('a') as FakeEl & { hidden?: boolean };
    rail.className = 'mc-sb-press';
    rail.hidden = true;
    const topicAd1 = new FakeEl('div');
    topicAd1.setAttribute('data-mc-topic-ad', ITEMS[0].slug);
    const topicAd2 = new FakeEl('div');
    topicAd2.setAttribute('data-mc-topic-ad', ITEMS[1].slug);
    const feedAd = new FakeEl('div');
    feedAd.setAttribute('data-mc-feed-ad', ITEMS[2].slug);
    const main = new FakeEl('main');
    const h1 = new FakeEl('h1');
    h1.textContent = 'Community';
    main.appendChild(h1);
    rootEl.appendChild(rail);
    rootEl.appendChild(topicAd1);
    rootEl.appendChild(topicAd2);
    rootEl.appendChild(feedAd);
    rootEl.appendChild(main);
    doc.title = 'Community | Mere Catholicity';
    (globalThis as Record<string, unknown>).location = { pathname: '/community.html', search: '' };
    await Engine.syncAds();

    assert.equal(rail.hidden, false);
    assert.equal(rail.href, ITEMS[3].url);

    globalThis.fetch = (async () => ({
      json: async () => mkPayload({ enabled: false }),
    })) as unknown as typeof fetch;
    await Engine.syncAds();
    assert.equal(rail.hidden, true);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('railOn and homeOn control .mc-sb-press and .mc-home-press visibility independently and support.css hides [hidden]', async () => {
  const cssSrc = readFileSync(join(root, 'styles', 'support.css'), 'utf8');
  assert.match(cssSrc, /\.mc-sb-press\[hidden\],\s*\.mc-home-press\[hidden\]\s*\{\s*display:\s*none;\s*\}/);

  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevFetch = globalThis.fetch;
  let current = mkPayload({ railOn: false, homeOn: true });
  globalThis.fetch = (async () => ({
    json: async () => current,
  })) as unknown as typeof fetch;

  try {
    rootEl.children = [];
    const rail = new FakeEl('a');
    rail.className = 'mc-sb-press';
    const home = new FakeEl('section');
    home.className = 'mc-home-press';
    const main = new FakeEl('main');
    main.className = 'mc-app-home';
    main.appendChild(home);
    rootEl.appendChild(rail);
    rootEl.appendChild(main);
    (globalThis as Record<string, unknown>).location = { pathname: '/index.html', search: '' };

    // railOn: false hides rail (hidden + style.display='none') even when enabled: true; homeOn: true keeps home visible
    await Engine.syncAds();
    assert.equal(rail.hidden, true);
    assert.equal(rail.style.display, 'none');
    assert.equal(home.hidden, false);
    assert.equal(home.style.display, '');

    // railOn: true shows rail, homeOn: false hides home (hidden + style.display='none')
    current = mkPayload({ railOn: true, homeOn: false });
    await Engine.syncAds();
    assert.equal(rail.hidden, false);
    assert.equal(rail.style.display, '');
    assert.equal(home.hidden, true);
    assert.equal(home.style.display, 'none');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('forumIndexOn and forumCatOn toggle community overview and category slots independently', async () => {
  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevFetch = globalThis.fetch;
  let current = mkPayload({ forumIndexOn: true, forumCatOn: false });
  globalThis.fetch = (async () => ({
    json: async () => current,
  })) as unknown as typeof fetch;

  try {
    rootEl.children = [];
    const idxSlot = new FakeEl('div');
    idxSlot.setAttribute('data-ad-board-index', '');
    const catHost = new FakeEl('mc-board-cat') as FakeEl & { catKey?: string };
    catHost.catKey = 'pub';
    const catTitle = new FakeEl('h1');
    catTitle.className = 'mc-screen-title';
    catTitle.textContent = 'Publications';
    const catSlot = new FakeEl('div');
    catSlot.setAttribute('data-ad-board-cat', '');
    catHost.appendChild(catTitle);
    catHost.appendChild(catSlot);
    rootEl.appendChild(idxSlot);
    rootEl.appendChild(catHost);
    (globalThis as Record<string, unknown>).location = { pathname: '/community.html', search: '' };

    await Engine.syncBoardSlot(idxSlot as unknown as Element, '');
    await Engine.syncBoardSlot(catSlot as unknown as Element, 'pub');
    assert.equal(idxSlot.children.length, 1);
    assert.ok(idxSlot.children[0].hasAttribute('data-mc-board-ad'));
    assert.equal(catSlot.children.length, 0);

    // Flipping forumIndexOn off clears existing overview slot while turning forumCatOn on populates category slot
    current = mkPayload({ forumIndexOn: false, forumCatOn: true });
    (globalThis as Record<string, unknown>).location = { pathname: '/community.html', search: '?cat=pub' };
    await Engine.syncAds();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(idxSlot.children.length, 0);
    assert.equal(catSlot.children.length, 1);
    assert.ok(catSlot.children[0].hasAttribute('data-mc-board-ad'));
    assert.ok(catSlot.children[0].classList.contains('mc-edition-inline'));
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('libraryIndexOn, searchOn, libraryOn, and articlesOn toggle independently', async () => {
  const prevLoc = (globalThis as Record<string, unknown>).location;
  const prevFetch = globalThis.fetch;
  let current = mkPayload({ libraryIndexOn: true, searchOn: false, libraryOn: false, articlesOn: false });
  globalThis.fetch = (async () => ({
    json: async () => current,
  })) as unknown as typeof fetch;

  try {
    // 1. library.html [data-ad-library]: empty filter -> libraryIndexOn, non-empty filter -> searchOn
    const host = new FakeEl('mc-library');
    const libTitle = new FakeEl('h1'); libTitle.className = 'mc-lib-title'; libTitle.textContent = 'Library';
    const slot = new FakeEl('div'); slot.setAttribute('data-ad-library', '');
    host.appendChild(libTitle);
    host.appendChild(slot);
    (globalThis as Record<string, unknown>).location = { pathname: '/library.html', search: '' };

    await Engine.syncLibrary(host as unknown as Element, '', '');
    assert.equal(slot.children.length, 1);
    assert.ok(slot.children[0].hasAttribute('data-mc-lib-ad'));

    await Engine.syncLibrary(host as unknown as Element, '', 'Augustine');
    assert.equal(slot.children.length, 0);

    current = mkPayload({ libraryIndexOn: false, searchOn: true, libraryOn: false, articlesOn: false });
    await Engine.syncLibrary(host as unknown as Element, '', '');
    assert.equal(slot.children.length, 0);

    await Engine.syncLibrary(host as unknown as Element, '', 'Augustine');
    assert.equal(slot.children.length, 1);
    assert.ok(slot.children[0].hasAttribute('data-mc-search-ad'));

    // 2. libraryOn: hcc1.html and kjv.html use 'library' surface, not 'articles'
    current = mkPayload({ libraryOn: true, articlesOn: false });
    for (const setup of [
      () => {
        const m = new FakeEl('main');
        const hdr = new FakeEl('header'); hdr.id = 'title-block-header';
        m.appendChild(hdr);
        return { main: m, path: '/hcc1.html', title: 'History of the Christian Church' };
      },
      () => {
        const m = new FakeEl('main');
        const h1 = new FakeEl('h1'); h1.textContent = 'The Holy Bible';
        const r = new FakeEl('div'); r.id = 'bible-reader';
        m.appendChild(h1); m.appendChild(r);
        return { main: m, path: '/kjv.html', title: 'King James Version' };
      },
    ]) {
      rootEl.children = [];
      const s = setup();
      rootEl.appendChild(s.main);
      doc.title = s.title;
      (globalThis as Record<string, unknown>).location = { pathname: s.path, search: '' };
      await Engine.syncAds();
      assert.equal(s.main.querySelectorAll('[data-mc-page-ad]').length, 1, `${s.path} should render when libraryOn=true`);
    }

    // With libraryOn=true and articlesOn=false, charting-communions.html and hours.html stay ad-free
    for (const setup of [
      () => {
        const m = new FakeEl('main');
        const h1 = new FakeEl('h1'); h1.textContent = 'Charting mere catholicity';
        const sec = new FakeEl('section'); sec.setAttribute('data-comments', '');
        m.appendChild(h1); m.appendChild(sec);
        return { main: m, path: '/charting-communions.html', title: 'Charting mere catholicity' };
      },
      () => {
        const m = new FakeEl('main');
        const h1 = new FakeEl('h1'); h1.textContent = 'Hours';
        m.appendChild(h1);
        return { main: m, path: '/hours.html', title: 'Hours' };
      },
    ]) {
      rootEl.children = [];
      const s = setup();
      rootEl.appendChild(s.main);
      doc.title = s.title;
      (globalThis as Record<string, unknown>).location = { pathname: s.path, search: '' };
      await Engine.syncAds();
      assert.equal(s.main.querySelectorAll('[data-mc-page-ad]').length, 0, `${s.path} must stay empty when articlesOn=false`);
    }

    // Flipping libraryOn=false and articlesOn=true reverses them
    current = mkPayload({ libraryOn: false, articlesOn: true });
    for (const [path, makeMain] of [
      ['/hcc1.html', () => { const m = new FakeEl('main'); const h = new FakeEl('header'); h.id = 'title-block-header'; m.appendChild(h); return m; }],
      ['/kjv.html', () => { const m = new FakeEl('main'); const r = new FakeEl('div'); r.id = 'bible-reader'; m.appendChild(r); return m; }],
    ] as const) {
      rootEl.children = [];
      const m = makeMain();
      rootEl.appendChild(m);
      (globalThis as Record<string, unknown>).location = { pathname: path, search: '' };
      await Engine.syncAds();
      assert.equal(m.querySelectorAll('[data-mc-page-ad]').length, 0, `${path} must stay empty when libraryOn=false`);
    }

    for (const [path, makeMain] of [
      ['/charting-communions.html', () => {
        const m = new FakeEl('main');
        const h1 = new FakeEl('h1'); h1.textContent = 'Charting';
        const sec = new FakeEl('section'); sec.setAttribute('data-comments', '');
        m.appendChild(h1); m.appendChild(sec);
        return m;
      }],
      ['/hours.html', () => {
        const m = new FakeEl('main');
        const h1 = new FakeEl('h1'); h1.textContent = 'Hours';
        m.appendChild(h1);
        return m;
      }],
    ] as const) {
      rootEl.children = [];
      const m = makeMain();
      rootEl.appendChild(m);
      (globalThis as Record<string, unknown>).location = { pathname: path, search: '' };
      await Engine.syncAds();
      assert.equal(m.querySelectorAll('[data-mc-page-ad]').length, 1, `${path} should render when articlesOn=true`);
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});

test('journalIndexOn and journalArticleOn default off and place cards in Journal overview and article', () => {
  const prevLoc = (globalThis as Record<string, unknown>).location;
  try {
    // 1. Journal overview (journal.html)
    const idxWrap = new FakeEl('div');
    idxWrap.className = 'journal';
    const mast = new FakeEl('h1'); mast.className = 'journal-title'; mast.textContent = 'Journal';
    const entry = new FakeEl('article'); entry.className = 'journal-entry';
    const et = new FakeEl('h2'); et.className = 'journal-entry-title'; et.textContent = 'On Patristic Theology';
    entry.appendChild(et);
    const pager = new FakeEl('nav'); pager.className = 'board-pages';
    idxWrap.appendChild(mast);
    idxWrap.appendChild(entry);
    idxWrap.appendChild(pager);

    (globalThis as Record<string, unknown>).location = { pathname: '/journal.html', search: '' };
    Engine.syncJournalWith(idxWrap as unknown as Element, mkPayload());
    assert.equal(idxWrap.querySelectorAll('[data-mc-journal-ad]').length, 0, 'journalIndexOn defaults to false');

    Engine.syncJournalWith(idxWrap as unknown as Element, mkPayload({ journalIndexOn: true }));
    const idxAds = idxWrap.querySelectorAll('[data-mc-journal-ad]');
    assert.equal(idxAds.length, 1);
    assert.equal(idxAds[0].nextElementSibling, pager, 'overview ad sits right before .board-pages');

    // 2. Single Journal article (journal.html?a=7)
    const artWrap = new FakeEl('div');
    artWrap.className = 'journal journal-single';
    const full = new FakeEl('article'); full.className = 'journal-entry journal-full';
    const ft = new FakeEl('h1'); ft.className = 'journal-entry-title'; ft.textContent = 'Augustine on Grace';
    const fb = new FakeEl('div'); fb.className = 'journal-body'; fb.textContent = 'Confessions and Christian grace.';
    full.appendChild(ft);
    full.appendChild(fb);
    artWrap.appendChild(full);

    (globalThis as Record<string, unknown>).location = { pathname: '/journal.html', search: '?a=7' };
    Engine.syncJournalWith(artWrap as unknown as Element, mkPayload());
    assert.equal(artWrap.querySelectorAll('[data-mc-journal-ad]').length, 0, 'journalArticleOn defaults to false');

    Engine.syncJournalWith(artWrap as unknown as Element, mkPayload({ journalArticleOn: true }));
    const artAds = artWrap.querySelectorAll('[data-mc-journal-ad]');
    assert.equal(artAds.length, 1);
    assert.equal(full.nextElementSibling, artAds[0], 'single-article ad sits right after .journal-full');

    // Turning journalArticleOn back off clears existing ad
    Engine.syncJournalWith(artWrap as unknown as Element, mkPayload({ journalArticleOn: false }));
    assert.equal(artWrap.querySelectorAll('[data-mc-journal-ad]').length, 0);
  } finally {
    if (prevLoc === undefined) delete (globalThis as Record<string, unknown>).location;
    else (globalThis as Record<string, unknown>).location = prevLoc;
  }
});
