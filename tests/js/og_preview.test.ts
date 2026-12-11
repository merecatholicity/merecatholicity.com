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
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as Core from '../../app/core.ts';
import * as OgKit from '../../app/og_kit.ts';
import * as dmPqc from '../../app/dm_pqc.ts';
import { clientModule } from '../_support/client.ts';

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

class FakeText {
  nodeType = 3;
  parentNode: FakeElement | null = null;
  textContent: string;
  constructor(text: string) {
    this.textContent = text;
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this as unknown as FakeElement);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
}

class FakeElement {
  tagName: string;
  className = '';
  style: Record<string, string> = {};
  hidden = false;
  disabled = false;
  placeholder = '';
  rows = 1;
  maxLength = 0;
  tabIndex = 0;
  scrollHeight = 24;
  offsetHeight = 24;
  clientHeight = 24;
  offsetWidth = 390;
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
  listeners = new Map<string, Array<(ev: { key?: string; preventDefault(): void; stopPropagation(): void }) => void>>();
  private _connected = false;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get classList() {
    const self = this;
    const list = () => self.className.split(/\s+/).filter(Boolean);
    return {
      add(...names: string[]) {
        const s = new Set(list());
        for (const n of names) if (n) s.add(n);
        self.className = Array.from(s).join(' ');
      },
      remove(...names: string[]) {
        const drop = new Set(names);
        self.className = list().filter((c) => !drop.has(c)).join(' ');
      },
      toggle(name: string, force?: boolean) {
        const has = list().includes(name);
        const on = force === undefined ? !has : Boolean(force);
        if (on && !has) this.add(name);
        else if (!on && has) this.remove(name);
        return on;
      },
      contains(name: string) {
        return list().includes(name);
      },
    };
  }

  get isConnected(): boolean {
    return this._connected || (this.parentNode ? this.parentNode.isConnected : false);
  }

  set isConnected(v: boolean) {
    this._connected = v;
  }

  get firstChild(): FakeElement | null {
    return this.children[0] || null;
  }

  get nextSibling(): FakeElement | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
  }

  get previousElementSibling(): FakeElement | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx > 0 ? this.parentNode.children[idx - 1] || null : null;
  }

  get textContent(): string {
    if (!this.children.length) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = v;
  }

  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
  }

  getAttribute(k: string): string | null {
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }

  appendChild(child: FakeElement | FakeText): FakeElement | FakeText {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child as FakeElement);
    return child;
  }

  insertBefore(child: FakeElement | FakeText, before: FakeElement | null): FakeElement | FakeText {
    if (child.parentNode) child.remove();
    const idx = before ? this.children.indexOf(before) : -1;
    child.parentNode = this;
    if (idx >= 0) this.children.splice(idx, 0, child as FakeElement);
    else this.children.push(child as FakeElement);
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

  blur(): void {
    this.focused = false;
  }

  setSelectionRange(): void {}

  scrollIntoView(): void {}

  getBoundingClientRect() {
    return { top: 0, left: 0, width: 390, height: 40, bottom: 40, right: 390 };
  }

  click(): void {
    this.dispatchEvent('click');
  }

  addEventListener(type: string, fn: (ev: { key?: string; preventDefault(): void; stopPropagation(): void }) => void): void {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatchEvent(type: string, extra?: Record<string, unknown>): void {
    const ev = Object.assign({ preventDefault() {}, stopPropagation() {} }, extra || {});
    for (const fn of this.listeners.get(type) || []) fn(ev);
  }

  private matchesPart(part: string): boolean {
    if ((this as unknown as { nodeType?: number }).nodeType === 3) return false;
    let rest = part.trim();
    const attrRe = /\[([a-z0-9_-]+)(?:="([^"]*)")?\]/gi;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(rest)) !== null) {
      const val = this.getAttribute(am[1]);
      if (am[2] !== undefined ? val !== am[2] : val === null) return false;
    }
    rest = rest.replace(attrRe, '');
    const m = rest.match(/^([a-z0-9]+)?((?:\.[a-z0-9_-]+)*)$/i);
    if (!m) return false;
    const [, tag, clsGroup] = m;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (clsGroup) {
      const owned = this.className.split(/\s+/);
      for (const cls of clsGroup.split('.').filter(Boolean)) {
        if (!owned.includes(cls)) return false;
      }
    }
    return true;
  }

  private descendants(): FakeElement[] {
    const out: FakeElement[] = [];
    const queue: FakeElement[] = [...this.children];
    while (queue.length) {
      const node = queue.shift()!;
      if (!(node instanceof FakeElement)) continue;
      out.push(node);
      queue.push(...node.children);
    }
    return out;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const tokens = selector.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    let cur: FakeElement[];
    let i: number;
    if (tokens[0] === ':scope') {
      cur = [this];
      i = 1;
    } else {
      cur = this.descendants().filter((el) => el.matchesPart(tokens[0]));
      i = 1;
    }
    while (i < tokens.length) {
      if (tokens[i] === '>') {
        const part = tokens[i + 1];
        if (!part) break;
        const next: FakeElement[] = [];
        for (const el of cur) {
          for (const c of el.children) {
            if (c instanceof FakeElement && c.matchesPart(part) && !next.includes(c)) next.push(c);
          }
        }
        cur = next;
        i += 2;
      } else {
        const part = tokens[i];
        const next: FakeElement[] = [];
        for (const el of cur) {
          for (const d of el.descendants()) {
            if (d.matchesPart(part) && !next.includes(d)) next.push(d);
          }
        }
        cur = next;
        i += 1;
      }
    }
    return cur;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function installFakeDom(): () => void {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const body = new FakeElement('body');
  body.isConnected = true;
  const documentElement = new FakeElement('html');
  documentElement.isConnected = true;
  documentElement.appendChild(body);
  (globalThis as { document: unknown }).document = {
    body,
    documentElement,
    title: '',
    readyState: 'complete',
    activeElement: null,
    createElement(tag: string) {
      return new FakeElement(tag);
    },
    createTextNode(text: string) {
      return new FakeText(text);
    },
    createDocumentFragment() {
      return new FakeElement('fragment');
    },
    addEventListener() {},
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

test('10. Transient HTTP failures do not poison dmPreviewCache and immediate retry succeeds', async () => {
  const prevFetch = globalThis.fetch;
  OgKit.ogClearDmCache();
  let calls = 0;
  const targetUrl = 'https://retry.example.org/essay';

  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response('service unavailable', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        ok: true,
        cards: [
          {
            url: targetUrl,
            title: 'Retry Essay',
            description: 'Recovered cleanly.',
            site_name: 'Retry Site',
            image: null,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const first = await OgKit.ogFetchDmBestPreview('/api/comments', 'test-key', `See ${targetUrl}`);
    assert.equal(first, null);
    assert.equal(calls, 1);

    const second = await OgKit.ogFetchDmBestPreview('/api/comments', 'test-key', `See ${targetUrl}`);
    assert.equal(calls, 2);
    assert.deepEqual(second, {
      url: targetUrl,
      title: 'Retry Essay',
      desc: 'Recovered cleanly.',
      site: 'Retry Site',
      domain: 'retry.example.org',
    });
  } finally {
    OgKit.ogClearDmCache();
    globalThis.fetch = prevFetch;
  }
});

test('11. viewDm executes OG preview unfurl, E4 send, peer decryption, and edit in a 3-person group DM while suppressing 0-key 1v1 and System notices', async () => {
  const restoreDom = installFakeDom();
  const prevFetch = globalThis.fetch;
  const prevSelf = (globalThis as { self?: unknown }).self;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const prevHistory = (globalThis as { history?: unknown }).history;
  const prevRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;

  if (typeof globalThis.self === 'undefined') {
    (globalThis as { self?: unknown }).self = globalThis;
  }

  const nacl = createRequire(import.meta.url)(join(root, 'node_modules', 'tweetnacl', 'nacl.min.js')) as Record<string, unknown>;
  const strip = (modName: string) => {
    const warn = process.emitWarning;
    process.emitWarning = () => {};
    try {
      return stripTypeScriptTypes(clientModule(modName), { mode: 'strip' });
    } finally {
      process.emitWarning = warn;
    }
  };

  const dmCryptoJs = strip('dm-crypto')
    .replace(/\bexport function installDmCrypto\b/, 'function installDmCrypto')
    .replace("import('../app/dm_pqc.ts')", 'Promise.resolve(__dmPqc)');
  const dmMessageJs = strip('dm-message')
    .replace(/\bexport function installDmMessage\b/, 'function installDmMessage');
  const dmThreadJs = strip('dm-thread')
    .replace(/\bexport function installDmThread\b/, 'function installDmThread');

  const fakeWin: Record<string, unknown> = {
    mcCore: Core,
    nacl,
    innerWidth: 800,
    scrollY: 0,
    scrollBy() {},
    addEventListener() {},
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  };
  const storageMap = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
    removeItem: (k: string) => { storageMap.delete(k); },
  };
  (globalThis as { window: unknown }).window = fakeWin;
  (globalThis as { location: unknown }).location = { search: '', hash: '', reload() {} };
  (globalThis as { history: unknown }).history = { state: null, replaceState() {} };
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = fakeWin.requestAnimationFrame;
  (globalThis as { localStorage: unknown }).localStorage = fakeStorage;

  const installDmCrypto = (new Function('window', 'nacl', '__dmPqc', dmCryptoJs + '\nreturn installDmCrypto;')(
    fakeWin,
    nacl,
    dmPqc,
  )) as (B: Record<string, unknown>) => { bind: () => void; run: () => void; exports: Record<string, (...args: unknown[]) => unknown> };
  const installDmMessage = (new Function('window', dmMessageJs + '\nreturn installDmMessage;')(
    fakeWin,
  )) as (B: Record<string, unknown>) => { bind: () => void; run: () => void; exports: Record<string, (...args: unknown[]) => unknown> };
  const installDmThread = (new Function('window', dmThreadJs + '\nreturn installDmThread;')(
    fakeWin,
  )) as (B: Record<string, unknown>) => { bind: () => void; run: () => void; exports: Record<string, (...args: unknown[]) => unknown> };

  function makeEl(tag: string, cls?: string | null, text?: string | number | null): FakeElement {
    const node = new FakeElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }

  let lastActs: { items: Array<{ label: string; fn: () => void }> } | null = null;
  function buildHarness(key: string, myHash: string, section: FakeElement, bootSig: AbortSignal) {
    const state: Record<string, unknown> = { key, myHash, prefs: { receipts: 'on' } };
    const B: Record<string, unknown> = {
      API: '/api/comments',
      DM_CACHE: 'mc-dm-cache',
      MERECAT_BOT_HASH: 'f'.repeat(64),
      NACL_SRC: '',
      appConfirm() {},
      armHold(node: FakeElement & { __openActs?: (at: unknown) => void }, open: (at: unknown) => void) {
        node.__openActs = open;
      },
      attachDraft() {},
      attachEmoji() {},
      attachMentions() {},
      blockedOut: () => false,
      bootSig,
      buildEmojiPanel: () => {
        const p = makeEl('div', 'emoji-panel');
        p.hidden = true;
        return Object.assign(p, { openPanel() {}, closePanel() {} });
      },
      cachedJson: () => Promise.resolve({ ok: true, calls: { enabled: false } }),
      closeActs() {},
      closeActsFor() {},
      displayName: (h: unknown) => 'Member ' + String(h || '').slice(0, 4),
      el: makeEl,
      ensureDmStyles() {},
      fetchRetry: (url: string, init?: RequestInit) => fetch(url, init),
      fillBody(node: FakeElement, text: unknown) {
        node.textContent = String(text == null ? '' : text);
        return node;
      },
      fmtBytes: (n: unknown) => String(n || 0) + ' B',
      fmtDateTime: (e: unknown) => String(e || 0),
      fmtTimeCompact: (e: unknown) => String(e || 0),
      getToken: () => Promise.resolve('tok-1'),
      go() {},
      identityAction: (label: string, fn: () => void) => {
        const b = makeEl('button', 'btn', label);
        b.addEventListener('click', fn);
        return b;
      },
      insertEmojiItem() {},
      liveDmBadge() {},
      loadOgKit: () => Promise.resolve(OgKit),
      loadingLine: (text: string, cls?: string) => makeEl('div', cls || 'load', text),
      mcDmBlobGet: () => null,
      mcDmBlobPut() {},
      mcDmBlobs: [],
      mcIcon: (name: string) => makeEl('span', 'mc-ico-' + name),
      mediaCfg: () => Promise.resolve({ enabled: false, sections: { dm: { kinds: [], voice: false } } }),
      mediaDownloadLink: () => makeEl('a'),
      mediaGateFile: () => Promise.resolve(null),
      notifCacheSet() {},
      openActs(spec: { items: Array<{ label: string; fn: () => void }> }) {
        lastActs = spec;
      },
      profileHref: (h: string) => 'profile.html?u=' + h,
      reactPillInto() {},
      reactionNode: (e: string) => makeEl('span', 'react', e),
      section,
      setBlock() {},
      skeleton: () => makeEl('div', 'skeleton'),
      spinStatus(node: FakeElement | null, text: string) {
        if (node) node.textContent = text;
      },
      state,
      trace() {},
      truncate: (s: string, n: number) => String(s || '').slice(0, n),
      utilBtnLabel: (b: FakeElement) => b,
      voiceControl: () => makeEl('button'),
      warmOnFocus() {},
      dmAvatarCell: () => makeEl('span', 'dm-av'),
      dmCollageInto(host: FakeElement) {
        host.classList.add('dm-collage');
      },
      dmForwardPicker() {},
      dmLabel: (h: unknown, nick: unknown) => String(nick || String(h || '').slice(0, 6)),
      dmMemberPicker() {},
      dmSeenLabel: () => 'just now',
      dmUnreadCheck() {},
    };
    const cMod = installDmCrypto(B);
    Object.assign(B, cMod.exports);
    const mMod = installDmMessage(B);
    Object.assign(B, mMod.exports);
    const tMod = installDmThread(B);
    Object.assign(B, tMod.exports);
    cMod.bind();
    mMod.bind();
    tMod.bind();
    return { B, state, crypto: cMod.exports, message: mMod.exports, thread: tMod.exports };
  }

  const bootAc = new AbortController();
  OgKit.ogClearDmCache();
  try {
    const annHash = 'a'.repeat(64);
    const bobHash = 'b'.repeat(64);
    const cyHash = 'c'.repeat(64);
    const opsHash = 'd'.repeat(64);

    const dummySec = makeEl('section');
    const ann = buildHarness('key-ann', annHash, dummySec, bootAc.signal);
    const bob = buildHarness('key-bob', bobHash, makeEl('section'), bootAc.signal);
    const cy = buildHarness('key-cy', cyHash, makeEl('section'), bootAc.signal);
    await ann.crypto.ensureNacl();
    await bob.crypto.ensureNacl();
    await cy.crypto.ensureNacl();

    const annPub = ann.crypto.dmB64uEnc((ann.crypto.myDmKeypair() as { publicKey: Uint8Array }).publicKey) as string;
    const bobPub = bob.crypto.dmB64uEnc((bob.crypto.myDmKeypair() as { publicKey: Uint8Array }).publicKey) as string;
    const cyPub = cy.crypto.dmB64uEnc((cy.crypto.myDmKeypair() as { publicKey: Uint8Array }).publicKey) as string;
    const annPq = ann.crypto.dmMyPqPubkey() as string;
    const bobPq = bob.crypto.dmMyPqPubkey() as string;
    const cyPq = cy.crypto.dmMyPqPubkey() as string;

    const urlPress = 'https://press.merecatholicity.com/titles/the-city-of-god/';
    const urlEdit = 'https://example.org/patristics';
    const ogCalls: Array<{ key?: string; urls?: string[]; ephemeral?: boolean }> = [];
    const sendCalls: Array<Record<string, unknown>> = [];
    const editCalls: Array<Record<string, unknown>> = [];
    let threadResp: Record<string, unknown> = {
      ok: true,
      thread_id: 77,
      ttl: 2592000,
      total: 0,
      page: 1,
      per: 40,
      messages: [],
      other: null,
      thread: {
        id: 77,
        kind: 1,
        name: 'Patristics Reading Group',
        ttl: 2592000,
        members: [
          { hash: annHash, nick: 'Ann', pubkey: annPub, pq_pubkey: annPq, is_me: 1, receipts: 1 },
          { hash: bobHash, nick: 'Bob', pubkey: bobPub, pq_pubkey: bobPq, is_me: 0, receipts: 1 },
          { hash: cyHash, nick: 'Cy', pubkey: cyPub, pq_pubkey: cyPq, is_me: 0, receipts: 1 },
        ],
      },
    };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      const body = init && init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (u.endsWith('/dm/thread')) {
        return new Response(JSON.stringify(threadResp), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.endsWith('/og')) {
        ogCalls.push(body as { key?: string; urls?: string[]; ephemeral?: boolean });
        const urls = Array.isArray(body.urls) ? body.urls : [];
        const cards = urls
          .map((item) => {
            if (item === urlPress) {
              return {
                url: urlPress,
                title: 'The City of God',
                description: 'St. Augustine abridged',
                site_name: 'Mere Catholicity Press',
                image: null,
              };
            }
            if (item === urlEdit) {
              return {
                url: urlEdit,
                title: 'Patristics Essay',
                description: 'Early church notes',
                site_name: 'Example',
                image: null,
              };
            }
            return null;
          })
          .filter(Boolean);
        return new Response(JSON.stringify({ ok: true, cards }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.endsWith('/dm/send')) {
        sendCalls.push(body);
        return new Response(JSON.stringify({ ok: true, id: 101, thread_id: 77, created_at: 1784160000 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/dm/edit')) {
        editCalls.push(body);
        return new Response(JSON.stringify({ ok: true, edited_at: 1784160100 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    const section = (ann.B.section as FakeElement);
    section.isConnected = true;
    (document.body as unknown as FakeElement).appendChild(section);
    ann.thread.viewDm({ thread: 77 });

    await waitFor(() => section.querySelector('.dm-c-ta') !== null && section.querySelector('.dm-c-send') !== null);
    const ta = section.querySelector('.dm-c-ta')!;
    const sendBtn = section.querySelector('.dm-c-send')!;
    const ogBar = section.querySelector('.dm-og-bar')!;
    assert.equal(ta.disabled, false);
    assert.equal(sendBtn.disabled, false);

    // 1. Paste a link into the 3-person group DM composer and verify .dm-og-bar unfurls
    ta.value = `Read ${urlPress}`;
    ta.dispatchEvent('paste');
    ta.dispatchEvent('input');

    await waitFor(() => !ogBar.hidden && ogBar.textContent.includes('The City of God'));
    assert.equal(ogCalls.length, 1);
    assert.equal(ogCalls[0].ephemeral, true);
    assert.ok(ogBar.textContent.includes('press.merecatholicity.com'));

    // 2. Click send: E4. ciphertext sealed for all 3 members, OG painted on Ann's local echo, and Bob & Cy decrypt it
    sendBtn.click();
    await waitFor(() => sendCalls.length === 1 && section.querySelector('.dm-list [data-dmid="101"] .mc-og-slot > a.mc-og') !== null);

    const sentPayload = sendCalls[0];
    assert.equal(sentPayload.thread_id, 77);
    assert.equal(sentPayload.enc, 4);
    assert.equal(String(sentPayload.body).slice(0, 3), 'E4.');
    const sentKeys = sentPayload.keys as Record<string, string>;
    assert.deepEqual(Object.keys(sentKeys).sort(), [annHash, bobHash, cyHash].sort());

    const annEchoCard = section.querySelector('.dm-list [data-dmid="101"] .mc-og-slot > a.mc-og')!;
    assert.equal(annEchoCard.href, urlPress);

    const expectedOg = {
      url: urlPress,
      title: 'The City of God',
      desc: 'St. Augustine abridged',
      site: 'Mere Catholicity Press',
      domain: 'press.merecatholicity.com',
    };
    const peerCtx = { kind: 1, pubOf: (h: string) => (h === annHash ? annPub : null), nameOf: (h: string) => h.slice(0, 4) };
    const bobWire = {
      id: 101,
      sender_hash: annHash,
      enc: 4,
      body: sentPayload.body,
      sealed: sentKeys[bobHash],
      created_at: 1784160000,
      reactions: [],
    };
    const cyWire = { ...bobWire, sealed: sentKeys[cyHash] };

    const bobPt = bob.message.dmParseText(bob.crypto.dmPlain(bobWire, peerCtx)) as { text: string; og?: unknown };
    const cyPt = cy.message.dmParseText(cy.crypto.dmPlain(cyWire, peerCtx)) as { text: string; og?: unknown };
    assert.equal(bobPt.text, `Read ${urlPress}`);
    assert.deepEqual(bobPt.og, expectedOg);
    assert.equal(cyPt.text, `Read ${urlPress}`);
    assert.deepEqual(cyPt.og, expectedOg);

    const bobNode = bob.message.dmRenderMsg({ ...bobWire }, peerCtx) as FakeElement;
    await waitFor(() => bobNode.querySelector('.mc-og-slot > a.mc-og') !== null);
    assert.equal(bobNode.querySelector('.mc-og-slot > a.mc-og')!.href, urlPress);

    // 3. Edit the sent message in the 3-person group DM with a new URL and verify re-sealed E4. edit carries updated OG
    const annBubble = section.querySelector('.dm-list [data-dmid="101"]') as FakeElement & { __openActs?: (at: unknown) => void };
    assert.ok(annBubble.__openActs, 'bubble arms action surface');
    annBubble.__openActs!(null);
    const editAct = lastActs!.items.find((it) => it.label === 'Edit');
    assert.ok(editAct, 'Edit action offered on own group message');
    editAct.fn();
    assert.equal(ta.value, `Read ${urlPress}`);
    assert.equal(ogBar.hidden, false);

    ta.value = `Actually read ${urlEdit}`;
    ta.dispatchEvent('paste');
    ta.dispatchEvent('input');
    await waitFor(() => !ogBar.hidden && ogBar.textContent.includes('Patristics Essay'));

    sendBtn.click();
    await waitFor(() => editCalls.length === 1 && annBubble.querySelector('.mc-og-slot > a.mc-og')!.href === 'away.html?url=' + encodeURIComponent(urlEdit));

    const editPayload = editCalls[0];
    assert.equal(editPayload.thread_id, 77);
    assert.equal(editPayload.id, 101);
    assert.equal(editPayload.enc, 4);
    assert.equal(String(editPayload.body).slice(0, 3), 'E4.');

    const bobEditedPt = bob.message.dmParseText(
      bob.crypto.dmPlain({ ...bobWire, body: editPayload.body }, peerCtx),
    ) as { text: string; og?: unknown };
    const cyEditedPt = cy.message.dmParseText(
      cy.crypto.dmPlain({ ...cyWire, body: editPayload.body }, peerCtx),
    ) as { text: string; og?: unknown };
    assert.equal(bobEditedPt.text, `Actually read ${urlEdit}`);
    assert.deepEqual(bobEditedPt.og, {
      url: urlEdit,
      title: 'Patristics Essay',
      desc: 'Early church notes',
      site: 'Example',
      domain: 'example.org',
    });
    assert.deepEqual(cyEditedPt.og, bobEditedPt.og);

    // 4. Unestablished 1v1 DM (otherPub: null) and System notices (isOpsNotice: true) make 0 /og requests
    const ogCallsBefore = ogCalls.length;
    for (const caseData of [
      {
        target: { with: bobHash },
        resp: { ok: true, thread_id: 0, total: 0, page: 1, per: 40, messages: [], other: { hash: bobHash, nick: 'Bob', pubkey: null } },
        url: 'https://example.org/unestablished',
      },
      {
        target: { with: opsHash },
        resp: { ok: true, thread_id: 88, total: 0, page: 1, per: 40, messages: [], other: { hash: opsHash, nick: 'System notices', pubkey: null } },
        url: 'https://example.org/ops-notice',
      },
    ]) {
      section.textContent = '';
      threadResp = caseData.resp;
      ann.thread.viewDm(caseData.target);
      await waitFor(() => section.querySelector('.dm-c-ta') !== null);
      const taDisabled = section.querySelector('.dm-c-ta')!;
      assert.equal(taDisabled.disabled, true);
      taDisabled.value = `Link ${caseData.url}`;
      taDisabled.dispatchEvent('paste');
      taDisabled.dispatchEvent('input');
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(ogCalls.length, ogCallsBefore, 'must make 0 /og requests when disabled');
    }
  } finally {
    bootAc.abort();
    OgKit.ogClearDmCache();
    globalThis.fetch = prevFetch;
    if (prevSelf === undefined) delete (globalThis as { self?: unknown }).self;
    else (globalThis as { self: unknown }).self = prevSelf;
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window: unknown }).window = prevWindow;
    if (prevLocation === undefined) delete (globalThis as { location?: unknown }).location;
    else (globalThis as { location: unknown }).location = prevLocation;
    if (prevHistory === undefined) delete (globalThis as { history?: unknown }).history;
    else (globalThis as { history: unknown }).history = prevHistory;
    if (prevRaf === undefined) delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    else (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = prevRaf;
    if (prevStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage: unknown }).localStorage = prevStorage;
    restoreDom();
  }
});
