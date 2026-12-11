/* Zero-flash tab navigation and immediate frame-0 spinners (2026-12-10).
 *
 * Guards the silent-break invariants behind smooth mobile/desktop mode switches
 * and universal social/app spinner feedback:
 *   1. styles/main.css paints .mc-load::after, section.comments.board:empty::after,
 *      and .mc-load-in at frame 0 (no 180-370ms opacity:0 blind window) with
 *      shared centered flex geometry, and retires main.mc-swapin (no double-fade
 *      and no transform containing-block jump for position:fixed composers).
 *   2. app/appchrome.ts pending(path) lights tabbar/sidebar immediately without
 *      mutating body[data-mc-tab] before <main> swaps; app/shell.ts swaps
 *      <mc-home> synchronously on index.html and warms comments.js in parallel
 *      on first platform-tab tap; client/comments.ts mounts feed.html at frame 0
 *      when /api/comments/config is already warm in mcStore.
 *   3. Every social, composer-OG, chrome, search, admin, and reader loading or
 *      in-flight state renders an immediate spinner (.mc-load / .mc-load-in). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as OgKit from '../../app/og_kit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

test('1. stylesheet renders frame-0 spinners with unified :empty geometry and retires main.mc-swapin', () => {
  const css = read('styles/main.css');

  assert.equal(/mc-swapin/.test(css), false, 'main.mc-swapin double-fade / transform glitch must stay retired');
  assert.equal(/@keyframes mc-skel-in/.test(css), false, 'delayed mc-skel-in opacity animation must stay retired');
  assert.equal(/@keyframes mc-load-in-fade/.test(css), false, 'delayed mc-load-in-fade opacity animation must stay retired');

  const sharedBox = /\.mc-load,\s*section\.comments\.board:empty\s*\{([^}]*)\}/.exec(css);
  assert.ok(sharedBox, '.mc-load and section.comments.board:empty must share one centered flex box rule');
  assert.match(sharedBox[1], /display:\s*flex/);
  assert.match(sharedBox[1], /min-height:\s*8\.5rem/);

  const sharedRing = /\.mc-load::after,\s*section\.comments\.board:empty::after\s*\{([^}]*)\}/.exec(css);
  assert.ok(sharedRing, '.mc-load::after and section.comments.board:empty::after must share one ring rule');
  assert.equal(/opacity:\s*0/.test(sharedRing[1]), false, 'page spinner ring must not start at opacity: 0');
  assert.match(sharedRing[1], /animation:\s*mc-load-spin\s+\.7s\s+linear\s+infinite\s*;/);

  const inlineRing = /^\.mc-load-in\s*\{([^}]*)\}/m.exec(css);
  assert.ok(inlineRing, '.mc-load-in rule must exist');
  assert.equal(/opacity:\s*0/.test(inlineRing[1]), false, 'inline spinner ring must not start at opacity: 0');
  assert.match(inlineRing[1], /animation:\s*mc-load-spin\s+\.7s\s+linear\s+infinite\s*;/);
  assert.match(css, /\.mc-og-loading\s*\{/, '.mc-og-loading composer preview style must exist');
  assert.match(css, /section\.comments\.board,\s*main\.mc-doc-skel\s*\{\s*min-height:\s*100vh/,
    'main.mc-doc-skel must reserve 100vh so footer does not flash on document-driven skeleton');
  assert.match(css, /main\.prose:not\(\.mc-doc-skel\)/,
    'main.mc-doc-skel must be excluded from the reading-sheet panel rule');
});

test('2. shell & chrome swap Home instantly, defer data-mc-tab until swap, and pre-warm comments.js on first platform tap', () => {
  const shell = read('app/shell.ts');
  const chrome = read('app/appchrome.ts');
  const comments = read('client/comments.ts');

  assert.equal(/mc-swapin/.test(shell), false, 'app/shell.ts must not add mc-swapin after swap');
  assert.match(shell, /function instantHome\(/, 'app/shell.ts must define instantHome for synchronous <mc-home> swaps');
  assert.match(shell, /function warmPlatformClient\(/, 'app/shell.ts must preload comments.js in parallel on first platform tap');

  const docSkelFn = shell.slice(shell.indexOf('function armDocSkeleton('), shell.indexOf('function disarmDocSkeleton('));
  assert.match(docSkelFn, /main\.className\s*=\s*['"]prose mc-doc-skel['"]/,
    'armDocSkeleton must stamp prose mc-doc-skel');
  assert.match(docSkelFn, /chrome\.swap\(path\)/,
    'armDocSkeleton must call chrome.swap(path)');

  const swapBlock = shell.slice(shell.indexOf('if (!swapContent(doc))'), shell.indexOf('return bootPage(doc, url)') + 30);
  assert.match(swapBlock, /chrome\.sync\(\)[\s\S]*return bootPage\(doc,\s*url\)/,
    'document swapContent must call chrome.sync() before bootPage');

  const pendingBlock = chrome.slice(
    chrome.indexOf('function pending(path: string)'),
    chrome.indexOf('return { sync: sync, pending: pending'),
  );
  const pendingFn = pendingBlock.slice(0, pendingBlock.indexOf('\n  }') + 4);
  assert.match(pendingFn, /tabbar\.pending = key/);
  assert.match(pendingFn, /sidebar\.pending = key/);
  assert.equal(/syncThemeArt/.test(pendingFn), false,
    'pending(path) must not mutate body[data-mc-tab]/data-art before <main> swaps');

  const feedRoute = comments.slice(
    comments.indexOf("if (page === 'feed.html')"),
    comments.indexOf("if (page === 'journal.html')"),
  );
  assert.match(feedRoute, /peekJson\(API \+ '\/config'\)/,
    'feed.html route must mount synchronously at frame 0 when /config is already warm in mcStore');
});

test('3. social feed, comments, chrome, search, admin, and readers render immediate spinners instead of bare text', () => {
  const wall = read('client/wall.ts');
  const infBlock = wall.slice(wall.indexOf('function wallInfiniteList'));
  assert.equal(/status\.textContent\s*=\s*['"]Loading/.test(infBlock), false,
    'wallInfiniteList must not render plain-text Loading without a spinner');
  assert.match(infBlock, /skelInto\(status,\s*'short'\)/, 'initial Feed/Profile load must mount skelInto spinner');
  assert.match(infBlock, /spinStatus\(status,\s*'Loading…'\)/, 'infinite-scroll pagination must mount spinStatus spinner');
  assert.match(wall, /spinStatus\(status,\s*'Posting…'\)/);
  assert.match(wall, /spinStatus\(status,\s*'Uploading…'\)/);
  assert.match(wall, /spinStatus\(status,\s*'Saving…'\)/);
  const shareIdx = wall.indexOf('function showShareMenu(');
  const shareMenu = wall.slice(shareIdx, wall.indexOf('var copy = el(', shareIdx));
  assert.match(shareMenu, /spinStatus\(svl,\s*'Saving…'\)/, 'showShareMenu Save post must show spinStatus spinner');

  const comments = read('client/comments.ts');
  const mountBlock = comments.slice(comments.indexOf('function mountComments('), comments.indexOf('function renderButtons'));
  assert.match(mountBlock, /loadingLine\('Loading comments…'/, 'mountComments must render loadingLine spinner');

  const chrome = read('app/appchrome.ts');
  const notifsBlock = chrome.slice(chrome.indexOf('class McNotifs'), chrome.indexOf("customElements.define('mc-notifs'"));
  assert.match(notifsBlock, /mc-load-in.*Loading…/, 'McNotifs loading state must include .mc-load-in');
  const managedBlock = chrome.slice(chrome.indexOf('_managedList('), chrome.indexOf('_homeScreenSection('));
  assert.match(managedBlock, /mc-load-in.*Loading…/, 'McSettings managed list loading state must include .mc-load-in');
  const pushStart = chrome.indexOf('_pushRow()');
  const pushRowBlock = chrome.slice(pushStart, chrome.indexOf('render() {', pushStart));
  assert.match(pushRowBlock, /mc-load-in/, 'McSettings _pushRow must render .mc-load-in while busy');
  const qrStart = chrome.indexOf("this.querySelector('.mc-set-qrbox')");
  const qrBlock = chrome.slice(qrStart, chrome.indexOf('_presence()', qrStart));
  assert.match(qrBlock, /mc-load-in/, 'McSettings QR box must render .mc-load-in while loading');

  const boardView = read('app/views/board.ts');
  const statsCellBlock = boardView.slice(boardView.indexOf('statsCell(catKey: string)'), boardView.indexOf('render() {'));
  assert.match(statsCellBlock, /this\.stats === null[\s\S]*mc-load-in/,
    'McBoardIndex statsCell must render .mc-load-in when stats === null');

  const composer = read('client/composer.ts');
  assert.match(composer, /spinStatus\(lr,\s*'Loading members…'\)/, 'composer attachMentions must show spinStatus spinner');

  const dmInbox = read('client/dm-inbox.ts');
  assert.match(dmInbox, /spinStatus\(note,\s*'Loading members…'\)/, 'dm-inbox dmSearchBox must show spinStatus spinner');

  const dmPickers = read('client/dm-pickers.ts');
  assert.match(dmPickers, /spinStatus\(status,\s*'Loading members…'\)/, 'dm-pickers suggest must show spinStatus spinner');
  assert.match(dmPickers, /spinStatus\(status,\s*'Working…'\)/, 'dm-pickers submit must show spinStatus spinner');

  const board = read('client/board.ts');
  const viewSavedBlock = board.slice(board.indexOf('function viewSaved('), board.indexOf('function bind()'));
  assert.match(viewSavedBlock, /busy\(un,\s*bookmarkToggle\(/, 'board viewSaved Remove button must wrap bookmarkToggle in busy()');
  assert.match(board, /spinStatus\(lr,\s*'Loading members…'\)/, 'board attachAuthorPicker must show spinStatus spinner');

  const profile = read('client/profile.ts');
  assert.match(profile, /spinStatus\(rotStatus,/, 'profile key rotation must show spinStatus spinner');

  const merecat = read('client/merecat.ts');
  assert.match(merecat, /loadingLine\('Reopening the conversation…'/, 'merecat thread reopen must mount loadingLine spinner');
  assert.match(merecat, /spinStatus\(loadNote,/, 'merecat thread reopen retry must show spinStatus spinner');

  const dmThread = read('client/dm-thread.ts');
  assert.match(dmThread, /Loading link preview…/, 'DM composer link unfurl must show immediate inline spinner');
  assert.match(dmThread, /spinStatus\(status,/);

  const topic = read('app/views/topic.ts');
  const searchBlock = topic.slice(topic.indexOf('class McSearch'));
  assert.match(searchBlock, /mc-load-in.*Searching…/, 'McSearch must render .mc-load-in while searching');

  const adminKit = read('app/views/admin_kit.ts');
  const btnBlock = adminKit.slice(adminKit.indexOf('export function button('), adminKit.indexOf('export interface ActSpec'));
  assert.match(btnBlock, /spec\.busy\s*\?\s*html`<span class="mc-load-in"/, 'Admin busy buttons must show .mc-load-in');

  const bible = read('pagejs/bible-reader.ts');
  assert.match(bible, /mc-load-in/, 'Bible reader initial fetch must show .mc-load-in');

  const contact = read('pagejs/contact.ts');
  assert.match(contact, /mc-load-in/, 'Contact form verify/send wait must show .mc-load-in');
});

class MiniEl {
  tagName: string;
  className = '';
  style: Record<string, string> = {};
  hidden = false;
  value = '';
  parentNode: MiniEl | null = null;
  children: MiniEl[] = [];
  attrs: Record<string, string> = {};
  listeners = new Map<string, Array<(ev: { preventDefault(): void; stopPropagation(): void }) => void>>();
  isConnected = true;
  private _text = '';

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    return this._text || this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    if (v === '') {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }
    this._text = v;
  }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
  appendChild(child: MiniEl): MiniEl {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: MiniEl, before: MiniEl | null): MiniEl {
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
  focus(): void {}
  addEventListener(type: string, fn: (ev: { preventDefault(): void; stopPropagation(): void }) => void): void {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  private matchesPart(part: string): boolean {
    const m = part.match(/^([a-z0-9]+)?(?:\.([a-z0-9_-]+))?$/i);
    if (!m) return false;
    const [, tag, cls] = m;
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    if (cls && !this.className.split(/\s+/).includes(cls)) return false;
    return true;
  }
  querySelector(selector: string): MiniEl | null {
    const s = selector.trim();
    if (s.startsWith(':scope > ')) {
      const parts = s.slice(':scope > '.length).split(/\s*>\s*/);
      let cur: MiniEl[] = [this];
      for (const p of parts) {
        const next: MiniEl[] = [];
        for (const el of cur) {
          for (const c of el.children) if (c.matchesPart(p)) next.push(c);
        }
        cur = next;
      }
      return cur[0] || null;
    }
    const q = [...this.children];
    while (q.length) {
      const n = q.shift()!;
      if (n.matchesPart(s)) return n;
      q.push(...n.children);
    }
    return null;
  }
}

test('4. ogArmComposer displays an immediate .mc-load-in preview spinner while /og is in flight', async () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevFetch = globalThis.fetch;
  OgKit.ogClearPublicCache();

  const fetchCtl: { resolve: ((res: Response) => void) | null } = { resolve: null };
  (globalThis as { document: unknown }).document = {
    createElement(tag: string) {
      return new MiniEl(tag);
    },
  };
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      fetchCtl.resolve = resolve;
    })) as typeof fetch;

  try {
    const host = new MiniEl('div');
    const ta = new MiniEl('textarea');
    host.appendChild(ta);

    const handle = OgKit.ogArmComposer(
      ta as unknown as HTMLTextAreaElement,
      host as unknown as HTMLElement,
      { api: '/api/comments', getKey: () => 'k' },
    );

    const targetUrl = 'https://press.merecatholicity.com/titles/the-city-of-god/';
    ta.value = `Reading ${targetUrl}`;
    handle.sync();

    const loadingRow = host.querySelector(':scope > .mc-og-slot > .mc-og-loading');
    assert.ok(loadingRow, 'composer must immediately mount .mc-og-loading while unfurling');
    assert.ok(loadingRow.querySelector('.mc-load-in'), '.mc-og-loading must include .mc-load-in spinner');
    assert.match(loadingRow.textContent, /Loading preview/);

    await new Promise((r) => setTimeout(r, 25));
    assert.ok(fetchCtl.resolve, 'batch fetch must have been dispatched');
    fetchCtl.resolve(
      new Response(
        JSON.stringify({
          ok: true,
          cards: [
            {
              url: targetUrl,
              title: 'The City of God',
              description: 'Abridged edition',
              site_name: 'Lérins Press',
              image: null,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(host.querySelector(':scope > .mc-og-slot > .mc-og-loading'), null, 'spinner clears when card lands');
    assert.ok(host.querySelector(':scope > .mc-og-slot > a.mc-og'), 'unfurled OG card replaces spinner');
  } finally {
    OgKit.ogClearPublicCache();
    globalThis.fetch = prevFetch;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document: unknown }).document = prevDoc;
  }
});
