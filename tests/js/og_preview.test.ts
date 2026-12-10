/* OpenGraph link previews, reserved nicknames, and System notices DM UX (2026-12-10).
 *
 * Layer-1 guards:
 *   1. Domain.Og / app/og_kit.ts: first unquoted non-Scripture HTTP/HTTPS URL extraction,
 *      Wikipedia balanced parentheses, SSRF/internal URL rejection, and DM envelope
 *      sanitization (inline raster data: URI allowed, network/SVG thumb dropped).
 *   2. Domain.Profile.reservedNickError: rejects merecat and System notices variants.
 *   3. Surface boundary: Feed, forum topics/replies, page/journal comments, and DMs wire
 *      OG previews; profile bio/sig, merecat AI chat, and journalEntry do not.
 *   4. System notices DM UX: dmLabel omits assigned-hash suffix for System notices, and
 *      dm-thread suppresses presence, calls, and composer writes for isOpsNotice. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as Core from '../../app/core.ts';
import * as OgKit from '../../app/og_kit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

test('1. ogExtractFirstUrl extracts first unquoted non-Scripture URL and skips unsafe/internal targets', () => {
  assert.equal(
    OgKit.ogExtractFirstUrl('Read https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325). Then see https://example.com.'),
    'https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325)',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('See [Nicaea](https://en.wikipedia.org/wiki/First_Council_of_Nicaea) and https://example.org/x'),
    'https://en.wikipedia.org/wiki/First_Council_of_Nicaea',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('> https://quoted.example.com/ignored\nActually read https://real.example.org/post, please!'),
    'https://real.example.org/post',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('Compare https://merecatholicity.com/kjv.html#john-3-16 with https://merecatholicity.com/douay-rheims.html#john-3-16 and https://vatican.va/archive/index.html'),
    'https://vatican.va/archive/index.html',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('http://127.0.0.1/admin http://localhost:8787/test https://merecatholicity.com/api/comments/recent https://merecatholicity.com/away.html?url=https://x.com https://good.example.net/ok'),
    'https://good.example.net/ok',
  );
  assert.equal(OgKit.ogExtractFirstUrl('> only quoted https://example.com\nPlain reply text'), '');
});

test('2. ogCleanDmEnvelope strips bidi/control chars, pins domain to host, and drops network/SVG thumbs', () => {
  const safeThumb = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const cleaned = OgKit.ogCleanDmEnvelope({
    url: 'https://Sub.Example.ORG/article',
    title: 'Hello\u202eWorld\u0007',
    desc: 'Summary\u2066 \nLine',
    site: 'Example\u200eSite',
    domain: 'evil-spoof.com',
    thumb: safeThumb,
  });
  assert.deepEqual(cleaned, {
    url: 'https://sub.example.org/article',
    title: 'HelloWorld',
    desc: 'Summary Line',
    site: 'ExampleSite',
    domain: 'sub.example.org',
    thumb: safeThumb,
  });

  for (const badThumb of [
    'https://tracker.example.com/pixel.png',
    '/api/comments/og/image?url=https://example.com',
    'data:image/svg+xml;base64,PHN2Zy8+',
  ]) {
    const out = OgKit.ogCleanDmEnvelope({
      url: 'https://example.org/p',
      title: 'Title',
      desc: 'Desc',
      site: 'Site',
      thumb: badThumb,
    });
    assert.ok(out, 'valid metadata survives bad thumb');
    assert.equal('thumb' in out, false, `must drop non-inline/SVG thumb: ${badThumb}`);
  }
});

test('3. reservedNickError rejects merecat and System notices variants while allowing normal nicks', () => {
  assert.ok(Core.reservedNickError('merecat').length > 0);
  assert.ok(Core.reservedNickError('Mere Cat').length > 0);
  assert.ok(Core.reservedNickError('System notices').length > 0);
  assert.ok(Core.reservedNickError('systemnotice').length > 0);
  assert.equal(Core.reservedNickError('Thomas Aquinas'), '');
  assert.equal(Core.reservedNickError('Augustine'), '');
});

test('4. OG preview surface boundary: approved surfaces wire previews; excluded surfaces do not', () => {
  const wall = read('client/wall.ts');
  const wallComment = wall.slice(wall.indexOf('function wallCommentNode('), wall.indexOf('function wallPostNode('));
  const wallPost = wall.slice(wall.indexOf('function wallPostNode('), wall.indexOf('function wallComposer('));
  const wallEdit = wall.slice(wall.indexOf('function wallEditLink('), wall.indexOf('function wallCommentLike('));
  assert.match(wallComment, /\battachOg\(/);
  assert.match(wallPost, /\battachOg\(/);
  assert.match(wallEdit, /\battachOg\(/);
  assert.match(wallEdit, /\barmComposerOg\(/);

  const composer = read('client/composer.ts');
  const mdEditorSrc = composer.slice(composer.indexOf('function mdEditor('), composer.indexOf('function previewButton('));
  assert.match(mdEditorSrc, /\barmComposerOg\(/);
  assert.match(mdEditorSrc, /\battachOg\(/);

  const postView = read('app/views/post.ts');
  const commentNode = postView.slice(postView.indexOf('function commentNode('), postView.indexOf('window.mcViews'));
  assert.match(commentNode, /c\.author_hash !== kit\.MERECAT_BOT_HASH && kit\.attachOg/);

  const topicView = read('app/views/topic.ts');
  assert.match(topicView, /this\.kit\.attachOg/);

  const board = read('client/board.ts');
  const startEdit = board.slice(board.indexOf('function startEdit('), board.indexOf('function renderTrustLine('));
  const journalEntry = board.slice(board.indexOf('function journalEntry('), board.indexOf('function viewJournal('));
  assert.match(startEdit, /\battachOg\(/);
  assert.doesNotMatch(journalEntry, /\battachOg\b|\bogAttach\b/);

  const dmMsg = read('client/dm-message.ts');
  const dmThread = read('client/dm-thread.ts');
  assert.match(dmMsg, /\bdmPaintOg\(/);
  assert.match(dmMsg, /ogCleanDmEnvelope/);
  assert.match(dmThread, /ogFetchDmBestPreview/);
  assert.match(dmThread, /dm-og-bar/);

  assert.doesNotMatch(read('app/views/profile.ts'), /\battachOg\b|\bogAttach\b|\barmComposerOg\b|\bogArmComposer\b/);
  assert.doesNotMatch(read('client/merecat.ts'), /\battachOg\b|\bogAttach\b|\barmComposerOg\b|\bogArmComposer\b/);
});

test('5. System notices DM UX: dmLabel omits assigned hash suffix and dm-thread keeps thread read-only without calls/presence', () => {
  const inbox = read('client/dm-inbox.ts');
  const start = inbox.indexOf('function dmLabel(');
  const end = inbox.indexOf('\n  function ', start + 10);
  const fnSrc = inbox.slice(start, end).replace(/: any\b/g, '');
  const factory = new Function('window', 'displayName', fnSrc + '\nreturn dmLabel;');
  const dmLabel = factory(
    { mcCore: { opsBotNick: Core.opsBotNick } },
    (h: string) => `Watchful-Brook ${h.slice(0, 4)}`,
  );

  assert.equal(dmLabel('a8220000', 'System notices'), 'System notices');
  assert.equal(dmLabel('a8220000', 'Alice'), 'Alice (Watchful-Brook a822)');
  assert.equal(dmLabel('a8220000', ''), 'Watchful-Brook a822');

  const thread = read('client/dm-thread.ts');
  assert.match(thread, /isOpsNotice\s*=\s*kind === 0/);
  assert.match(thread, /if \(isOpsNotice\) subs = subs\.filter/);
  assert.match(thread, /if \(isOpsNotice\) return;/);
  assert.match(thread, /Automated system notices \(read-only\)/);
});

class FakeElement {
  tagName: string;
  className = '';
  style: Record<string, string> = {};
  hidden = false;
  href = '';
  rel = '';
  target = '';
  type = '';
  title = '';
  src = '';
  alt = '';
  loading = '';
  decoding = '';
  value = '';
  focused = false;
  parentNode: FakeElement | null = null;
  children: FakeElement[] = [];
  attrs: Record<string, string> = {};
  listeners = new Map<string, Array<(ev: { preventDefault(): void; stopPropagation(): void }) => void>>();
  private _connected = false;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get isConnected(): boolean {
    return this._connected || (this.parentNode ? this.parentNode.isConnected : false);
  }

  set isConnected(v: boolean) {
    this._connected = v;
  }

  get textContent(): string {
    return this._text;
  }

  set textContent(v: string) {
    if (v === '') {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }
    this._text = v;
  }

  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }

  getAttribute(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  appendChild(child: FakeElement): FakeElement {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: FakeElement, before: FakeElement | null): FakeElement {
    if (child.parentNode) child.remove();
    const idx = before ? this.children.indexOf(before) : -1;
    child.parentNode = this;
    if (idx >= 0) this.children.splice(idx, 0, child);
    else this.children.push(child);
    return child;
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  focus(): void {
    this.focused = true;
  }

  addEventListener(type: string, fn: (ev: { preventDefault(): void; stopPropagation(): void }) => void): void {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatchEvent(type: string): void {
    const ev = { preventDefault() {}, stopPropagation() {} };
    for (const fn of this.listeners.get(type) || []) fn(ev);
  }

  private matchesPart(part: string): boolean {
    const m = part.match(/^([a-z0-9]+)?(?:\.([a-z0-9_-]+))?$/i);
    if (!m) return false;
    const [, tag, cls] = m;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (cls && !this.className.split(/\s+/).includes(cls)) return false;
    return true;
  }

  querySelector(selector: string): FakeElement | null {
    const s = selector.trim();
    if (s.startsWith(':scope > ')) {
      const rest = s.slice(':scope > '.length);
      const parts = rest.split(/\s*>\s*/);
      let cur: FakeElement[] = [this];
      for (const p of parts) {
        const next: FakeElement[] = [];
        for (const el of cur) {
          for (const c of el.children) {
            if (c.matchesPart(p)) next.push(c);
          }
        }
        cur = next;
      }
      return cur[0] || null;
    }
    const queue = [...this.children];
    while (queue.length) {
      const node = queue.shift()!;
      if (node.matchesPart(s)) return node;
      queue.push(...node.children);
    }
    return null;
  }
}

function installFakeDom(): () => void {
  const prevDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { document: unknown }).document = {
    createElement(tag: string) {
      return new FakeElement(tag);
    },
  };
  return () => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document: unknown }).document = prevDoc;
  };
}

async function waitFor(pred: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail(`Timed out after ${timeoutMs}ms waiting for condition`);
}

test('6. ogRenderCard enforces off-site away.html protection and direct own-host access', () => {
  const restoreDom = installFakeDom();
  try {
    const pressUrl = 'https://press.merecatholicity.com/titles/the-city-of-god/';
    const pressNormal = OgKit.ogRenderCard({
      url: pressUrl,
      title: 'The City of God',
      description: 'Abridged edition',
      site_name: 'Mere Catholicity Press',
      domain: 'press.merecatholicity.com',
      image: null,
    });
    assert.equal(pressNormal.href, pressUrl);
    assert.equal(pressNormal.target, '');
    assert.equal(pressNormal.rel, '');

    const pressInComposer = OgKit.ogRenderCard({
      url: pressUrl,
      title: 'The City of God',
      domain: 'press.merecatholicity.com',
    }, { inComposer: true });
    assert.equal(pressInComposer.href, pressUrl);
    assert.equal(pressInComposer.target, '_blank');
    assert.equal(pressInComposer.rel, 'noopener');

    const apexInComposer = OgKit.ogRenderCard({
      url: 'https://merecatholicity.com/credo.html',
      title: 'Credo',
      domain: 'merecatholicity.com',
    }, { inComposer: true });
    assert.equal(apexInComposer.href, 'https://merecatholicity.com/credo.html');
    assert.equal(apexInComposer.target, '_blank');
    assert.equal(apexInComposer.rel, 'noopener');

    const offSiteUrl = 'https://example.org/article?x=1';
    const expectedAway = 'away.html?url=' + encodeURIComponent(offSiteUrl);
    const offNormal = OgKit.ogRenderCard({
      url: offSiteUrl,
      title: 'External Article',
      domain: 'example.org',
    });
    assert.equal(offNormal.href, expectedAway);
    assert.equal(offNormal.rel, 'nofollow ugc noopener');
    assert.equal(offNormal.target, '');

    const offInComposer = OgKit.ogRenderCard({
      url: offSiteUrl,
      title: 'External Article',
      domain: 'example.org',
    }, { inComposer: true });
    assert.equal(offInComposer.href, expectedAway);
    assert.equal(offInComposer.rel, 'nofollow ugc noopener');
    assert.equal(offInComposer.target, '_blank');
  } finally {
    restoreDom();
  }
});

test('7. ogArmComposer unfurls before submit, stays stable while typing prose, handles dismiss and reset', async () => {
  const restoreDom = installFakeDom();
  const prevFetch = globalThis.fetch;
  OgKit.ogClearPublicCache();
  const fetchCalls: Array<{ url: string; urls: string[] }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const reqUrl = String(input);
    const body = JSON.parse(String(init?.body || '{}')) as { urls?: string[] };
    const urls = body.urls || [];
    fetchCalls.push({ url: reqUrl, urls });
    const cards = urls.map((u) => {
      if (u === 'https://press.merecatholicity.com/titles/the-city-of-god/') {
        return {
          url: u,
          title: 'The City of God',
          description: 'St. Augustine abridged',
          site_name: 'Mere Catholicity Press',
          image: null,
        };
      }
      if (u === 'https://example.org/other') {
        return {
          url: u,
          title: 'Other Essay',
          description: 'Off-site essay',
          site_name: 'Example',
          image: null,
        };
      }
      return null;
    }).filter(Boolean);
    return new Response(JSON.stringify({ ok: true, cards }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const host = new FakeElement('div');
    host.isConnected = true;
    const ta = new FakeElement('textarea');
    host.appendChild(ta);

    const handle = OgKit.ogArmComposer(
      ta as unknown as HTMLTextAreaElement,
      host as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'test-key' },
    );
    assert.ok(handle);

    const pressUrl = 'https://press.merecatholicity.com/titles/the-city-of-god/';
    ta.value = `Decided to run city of God as abridged in Merton's recommended reading order with added commentary flare from Jerome Giibbon and Livy because its such a slog ${pressUrl} but such an important book`;
    ta.dispatchEvent('paste');

    await waitFor(() => host.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/comments/og');
    assert.deepEqual(fetchCalls[0].urls, [pressUrl]);

    const card = host.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(card.href, pressUrl);
    assert.equal(card.target, '_blank');
    assert.equal(card.rel, 'noopener');

    // Typing additional surrounding prose keeps the existing card without refetching
    ta.value += ' and worth reading slowly.';
    ta.dispatchEvent('input');
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(fetchCalls.length, 1);
    assert.ok(host.querySelector(':scope > .mc-og-slot > a.mc-og'));

    // Dismissing hides the preview and suppresses re-showing the same URL while editing
    const dismissBtn = host.querySelector('.mc-og-dismiss')!;
    dismissBtn.dispatchEvent('click');
    assert.equal(host.querySelector(':scope > .mc-og-slot'), null);
    assert.equal(ta.focused, true);

    ta.value += ' More thoughts.';
    ta.dispatchEvent('input');
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(host.querySelector(':scope > .mc-og-slot'), null);
    assert.equal(fetchCalls.length, 1);

    // Replacing with a different off-site URL renders a new preview protected by away.html
    const otherUrl = 'https://example.org/other';
    ta.value = `Compare with ${otherUrl}`;
    ta.dispatchEvent('input');
    await waitFor(() => host.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(fetchCalls.length, 2);
    assert.deepEqual(fetchCalls[1].urls, [otherUrl]);

    const otherCard = host.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(otherCard.href, 'away.html?url=' + encodeURIComponent(otherUrl));
    assert.equal(otherCard.rel, 'nofollow ugc noopener');
    assert.equal(otherCard.target, '_blank');

    // Submitting invokes mcOgReset attached to the textarea and clears the preview
    const resetFn = (ta as unknown as { mcOgReset?: () => void }).mcOgReset;
    assert.equal(typeof resetFn, 'function');
    resetFn!();
    assert.equal(host.querySelector(':scope > .mc-og-slot'), null);
  } finally {
    OgKit.ogClearPublicCache();
    globalThis.fetch = prevFetch;
    restoreDom();
  }
});

test('8. Multi-link extraction picks the highest-information card and breaks ties by post order', async () => {
  const restoreDom = installFakeDom();
  const prevFetch = globalThis.fetch;
  OgKit.ogClearPublicCache();
  const fetchCalls: Array<{ urls: string[] }> = [];

  const link1 = 'https://no-meta.example.org/empty';
  const link2 = 'https://bare-title.example.org/index';
  const link3 = 'https://rich.example.org/essay';
  const tieA = 'https://tie-first.example.org/a';
  const tieB = 'https://tie-second.example.org/b';
  const imgPath = '/api/comments/og/image?h=' + 'a'.repeat(64);

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { urls?: string[] };
    const urls = body.urls || [];
    fetchCalls.push({ urls });
    const cards = urls.map((u) => {
      if (u === link2) {
        return { url: u, title: 'Index', description: '', site_name: '', image: null };
      }
      if (u === link3) {
        return {
          url: u,
          title: 'On the Fathers of the Church',
          description: 'A detailed historical survey of patristic exegesis.',
          site_name: 'Patristica',
          image: imgPath,
        };
      }
      if (u === tieA || u === tieB) {
        return {
          url: u,
          title: 'Same Richness Title',
          description: 'Identical description length here.',
          site_name: 'Journal',
          image: null,
        };
      }
      return null;
    }).filter(Boolean);
    return new Response(JSON.stringify({ ok: true, cards }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const host = new FakeElement('div');
    host.isConnected = true;
    const ta = new FakeElement('textarea') as FakeElement & { mcOgChoice?: () => string | null };
    host.appendChild(ta);

    OgKit.ogArmComposer(
      ta as unknown as HTMLTextAreaElement,
      host as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'test-key' },
    );

    const postBody = `Compare ${link1} then ${link2} and finally ${link3}`;
    ta.value = postBody;
    ta.dispatchEvent('paste');

    await waitFor(() => host.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(fetchCalls.length, 1);
    assert.deepEqual(fetchCalls[0].urls, [link1, link2, link3]);
    assert.equal(ta.mcOgChoice?.(), link3);
    const renderedCard = host.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(renderedCard.href, 'away.html?url=' + encodeURIComponent(link3));

    // ogAttach on a rendered post also picks Link 3 from cache
    const postHost = new FakeElement('article');
    postHost.isConnected = true;
    OgKit.ogAttach(postHost as unknown as HTMLElement, postBody, { api: '/api/comments' });
    const postCard = postHost.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(postCard.href, 'away.html?url=' + encodeURIComponent(link3));

    // Equal richness tie-breaker picks the earlier link in the post
    const tieHost = new FakeElement('article');
    tieHost.isConnected = true;
    OgKit.ogAttach(tieHost as unknown as HTMLElement, `First ${tieA} then ${tieB}`, { api: '/api/comments' });
    await waitFor(() => tieHost.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    const tieCard = tieHost.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(tieCard.href, 'away.html?url=' + encodeURIComponent(tieA));
  } finally {
    OgKit.ogClearPublicCache();
    globalThis.fetch = prevFetch;
    restoreDom();
  }
});

test('9. Persistent × dismissal on compose and edit suppresses preview while allowing brand-new URLs', async () => {
  const restoreDom = installFakeDom();
  const prevFetch = globalThis.fetch;
  OgKit.ogClearPublicCache();
  const fetchCalls: Array<{ urls: string[] }> = [];

  const urlA = 'https://first.example.org/post';
  const urlB = 'https://second.example.org/essay';

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { urls?: string[] };
    const urls = body.urls || [];
    fetchCalls.push({ urls });
    const cards = urls.map((u) => ({
      url: u,
      title: u === urlA ? 'First Post Title' : 'Second Essay Title',
      description: 'Summary text for card.',
      site_name: 'Example',
      image: null,
    }));
    return new Response(JSON.stringify({ ok: true, cards }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    // 1. Compose dismissal returns "" (not null) and ogAttach(..., ogUrl: "") renders nothing with 0 fetches
    const host1 = new FakeElement('div');
    host1.isConnected = true;
    const ta1 = new FakeElement('textarea') as FakeElement & { mcOgChoice?: () => string | null };
    ta1.value = `See ${urlA}`;
    host1.appendChild(ta1);

    OgKit.ogArmComposer(
      ta1 as unknown as HTMLTextAreaElement,
      host1 as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'test-key' },
    );
    await waitFor(() => host1.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(ta1.mcOgChoice?.(), urlA);

    host1.querySelector('.mc-og-dismiss')!.dispatchEvent('click');
    assert.equal(host1.querySelector(':scope > .mc-og-slot'), null);
    assert.equal(ta1.mcOgChoice?.(), '');

    const suppressedHost = new FakeElement('article');
    suppressedHost.isConnected = true;
    const fetchesBeforeSuppressed = fetchCalls.length;
    OgKit.ogAttach(suppressedHost as unknown as HTMLElement, `See ${urlA}`, {
      api: '/api/comments',
      ogUrl: '',
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(suppressedHost.querySelector(':scope > .mc-og-slot'), null);
    assert.equal(fetchCalls.length, fetchesBeforeSuppressed);

    // 2. Edit with initialOg: "https://..." renders the card and clicking × sets mcOgChoice() to ""
    const host2 = new FakeElement('div');
    host2.isConnected = true;
    const ta2 = new FakeElement('textarea') as FakeElement & { mcOgChoice?: () => string | null };
    ta2.value = `Editing ${urlA}`;
    host2.appendChild(ta2);

    OgKit.ogArmComposer(
      ta2 as unknown as HTMLTextAreaElement,
      host2 as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'test-key', initialOg: urlA },
    );
    await waitFor(() => host2.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(ta2.mcOgChoice?.(), urlA);
    host2.querySelector('.mc-og-dismiss')!.dispatchEvent('click');
    assert.equal(ta2.mcOgChoice?.(), '');

    // 3. Edit with initialOg: "" starts hidden with mcOgChoice() === "" and 0 fetches,
    //    while pasting a second brand-new URL unfurls only the new URL
    const host3 = new FakeElement('div');
    host3.isConnected = true;
    const ta3 = new FakeElement('textarea') as FakeElement & { mcOgChoice?: () => string | null };
    ta3.value = `Already dismissed ${urlA}`;
    host3.appendChild(ta3);

    const fetchesBeforeEditDismissed = fetchCalls.length;
    OgKit.ogArmComposer(
      ta3 as unknown as HTMLTextAreaElement,
      host3 as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'test-key', initialOg: '' },
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(host3.querySelector(':scope > .mc-og-slot'), null);
    assert.equal(ta3.mcOgChoice?.(), '');
    assert.equal(fetchCalls.length, fetchesBeforeEditDismissed);

    ta3.value = `Already dismissed ${urlA} and added ${urlB}`;
    ta3.dispatchEvent('paste');
    await waitFor(() => host3.querySelector(':scope > .mc-og-slot > a.mc-og') !== null);
    assert.equal(fetchCalls.length, fetchesBeforeEditDismissed + 1);
    assert.deepEqual(fetchCalls[fetchCalls.length - 1].urls, [urlB]);
    assert.equal(ta3.mcOgChoice?.(), urlB);
    const newCard = host3.querySelector(':scope > .mc-og-slot > a.mc-og')!;
    assert.equal(newCard.href, 'away.html?url=' + encodeURIComponent(urlB));
  } finally {
    OgKit.ogClearPublicCache();
    globalThis.fetch = prevFetch;
    restoreDom();
  }
});
