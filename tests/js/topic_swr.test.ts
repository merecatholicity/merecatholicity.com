/* Stale-while-revalidate and imperative mount contracts for the Lit views
 * (Slice 3, 2026-12-08):
 *
 *   1. <mc-topic> seeds `this.d` from `peekJson` (up to 24 h stale) so the
 *      thread paints in the first frame, and MUST repaint `.comments-list` +
 *      re-ask `reactLoadMine` when `cachedJson` resolves with fresh replies,
 *      while preserving an active inline `.comment-editor` or focused node,
 *      reading `this.d` dynamically when a reply is submitted, and removing
 *      `.comment-form` if fresh/live state closes the thread.
 *   2. <mc-board-cat> stamps topic flags + title in `data-corner` so admin `⋯`
 *      menus refresh after SWR / live moderation; <mc-inbox> pagers use `?p=`;
 *      `commentNode` delete runs `stampFresh()` so deleted rows leave `mcStore`
 *      and disk SWR too; background `cachedJson` network failures do not wipe
 *      already-rendered `peekJson` data. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

class FakeEl {
  tag: string;
  className = '';
  id = '';
  value = '';
  href = '';
  title = '';
  parentElement: FakeEl | null = null;
  children: FakeEl[] = [];
  private _text = '';
  constructor(tag: string, cls = '', text = '') {
    this.tag = tag;
    this.className = cls;
    this._text = text;
  }
  get textContent() { return this._text; }
  set textContent(v: string) {
    this._text = v;
    if (v === '') {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
    }
  }
  get firstChild(): FakeEl | null { return this.children[0] || null; }
  appendChild(n: FakeEl) {
    n.remove();
    n.parentElement = this;
    this.children.push(n);
    return n;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }
  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some((c) => c.contains(target));
  }
  addEventListener() {}
  scrollIntoView() {}
  focus() {}
  matches(sel: string): boolean {
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) {
      const cls = sel.slice(1);
      return this.className.split(/\s+/).includes(cls);
    }
    return false;
  }
  querySelector(sel: string): FakeEl | null {
    const parts = sel.trim().split(/\s+/);
    const find = (rootEl: FakeEl, idx: number): FakeEl | null => {
      for (const ch of rootEl.children) {
        if (ch.matches(parts[idx])) {
          if (idx === parts.length - 1) return ch;
          const sub = find(ch, idx + 1);
          if (sub) return sub;
        }
        const deep = find(ch, idx);
        if (deep) return deep;
      }
      return null;
    };
    return find(this, 0);
  }
}

const defs: Record<string, new () => Record<string, unknown>> = {};

async function getMcTopic() {
  if (!defs['mc-topic']) {
    (globalThis as Record<string, unknown>).customElements = {
      define: (n: string, c: new () => Record<string, unknown>) => { defs[n] = c; },
    };
    (globalThis as Record<string, unknown>).window = globalThis;
    const modPath = '../../app/views/' + 'topic.ts';
    await import(modPath);
  }
  return defs['mc-topic'];
}

test('McTopic repaints .comments-list on SWR update, preserves active editors, closes dynamically over this.d, and tears down form when locked', async () => {
  const McTopic = await getMcTopic();
  const navCalls: string[] = [];
  const reactAsks: number[][] = [];
  const hooks: { submit: (() => void) | null; reply: ((res: unknown) => void) | null } = { submit: null, reply: null };

  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevLoc = (globalThis as Record<string, unknown>).location;
  const docStub = {
    activeElement: null as FakeEl | null,
    title: '',
    createTextNode: (t: string) => new FakeEl('#text', '', t),
    getElementById: () => null,
  };
  (globalThis as Record<string, unknown>).document = docStub;
  (globalThis as Record<string, unknown>).location = { hash: '', search: '?topic=42', pathname: '/community.html' };
  (globalThis as Record<string, unknown>).mcNav = (href: string) => { navCalls.push(href); };

  try {
    const section = new FakeEl('section', 'comments board');
    const list = new FakeEl('div', 'comments-list');
    const watchSlot = new FakeEl('p', 'board-intro mc-watch-slot');

    const inst = new McTopic() as Record<string, unknown> & {
      updated: () => void;
      querySelector: (s: string) => FakeEl | null;
    };
    inst.topicId = 42;
    inst.isConnected = true;
    inst.parentElement = section;
    inst.querySelector = (sel: string) => {
      if (sel === '.comments-list') return list;
      if (sel === '.mc-watch-slot') return watchSlot;
      return list.querySelector(sel);
    };

    let formMounts = 0;
    inst.kit = {
      API: '/api/comments',
      state: { key: 'K', myHash: 'a'.repeat(64) },
      isAdmin: () => false,
      el: (tag: string, cls?: string, text?: string) => new FakeEl(tag, cls || '', text || ''),
      commentNode: (c: { id: number; body: string }) => {
        const n = new FakeEl('article', 'comment', c.body);
        n.id = 'comment-' + c.id;
        return n;
      },
      reactLoadMine: (_t: string, ids: number[]) => { reactAsks.push(ids); },
      watchToggle: () => new FakeEl('a', 'watch-btn', 'watch'),
      bookmarkToggle: () => Promise.resolve({ ok: true }),
      annotateMeta: () => {},
      buildBoardForm: () => {
        formMounts++;
        const form = new FakeEl('form', 'comment-form');
        const ta = new FakeEl('textarea', 'comment-text');
        ta.value = 'Fresh reply text';
        form.appendChild(ta);
        section.appendChild(form);
        section.appendChild(new FakeEl('p', 'form-status'));
      },
      boardButtons: (_lbl: string, fn: () => void) => { hooks.submit = fn; },
      boardPost: (_payload: unknown, onOk: (res: unknown) => void) => { hooks.reply = onOk; },
      armBoardForm: () => {},
      attachMentions: () => {},
      attachDraft: () => {},
    };

    /* 1. Initial SWR paint from stale peekJson (1 reply, total=19, per=20). */
    inst.d = {
      ok: true, cat: 'pub', page: 1, per: 20, total: 19,
      topic: { id: 42, title: 'SWR thread', body: 'head', locked: 0, readonly: 0 },
      replies: [{ id: 101, body: 'old-1' }],
    };
    inst.updated();
    assert.deepEqual(list.children.map((c) => c.id), ['comment-42', 'comment-101']);
    assert.deepEqual(reactAsks, [[42, 101]]);
    assert.equal(formMounts, 1, 'reply composer mounted once');

    /* 2. Fresh cachedJson arrives (2 replies, total=20, per=20): list repaints, composer kept. */
    inst.d = {
      ok: true, cat: 'pub', page: 1, per: 20, total: 20,
      topic: { id: 42, title: 'SWR thread', body: 'head-edited', locked: 0, readonly: 0 },
      replies: [{ id: 101, body: 'old-1' }, { id: 102, body: 'new-2' }],
    };
    inst.updated();
    assert.deepEqual(list.children.map((c) => c.id), ['comment-42', 'comment-101', 'comment-102'],
      'fresh cachedJson reply replaced stale peekJson list');
    assert.equal(list.children[0].textContent, 'head-edited');
    assert.deepEqual(reactAsks, [[42, 101], [42, 101, 102]]);
    assert.equal(formMounts, 1, 'composer was not remounted over reader input');

    /* 3. Active inline editor inside .comments-list prevents destructive list wipe. */
    list.children[1].appendChild(new FakeEl('div', 'comment-editor'));
    inst.d = {
      ok: true, cat: 'pub', page: 1, per: 20, total: 20,
      topic: { id: 42, title: 'SWR thread', body: 'head-edited', locked: 0, readonly: 0 },
      replies: [{ id: 101, body: 'old-1' }, { id: 102, body: 'new-2' }, { id: 103, body: 'new-3' }],
    };
    inst.updated();
    assert.equal(list.children.length, 3, 'in-progress inline editor was not wiped');
    list.children[1].children[0].remove();
    inst.updated();
    assert.equal(list.children.length, 4, 'once editor closes, pending snapshot paints');

    /* 4. Reply submit reads fresh this.d.total=20 (so 20+1=21 lands on page 2, not page 1 from seed total=19!). */
    assert.ok(hooks.submit, 'reply submit handler wired');
    hooks.submit();
    assert.ok(hooks.reply, 'boardPost invoked');
    hooks.reply({ ok: true, status: 'approved', comment: { id: 205, body: 'Fresh reply text' } });
    assert.deepEqual(navCalls, ['community.html?topic=42&p=2#comment-205'],
      'reply handler used fresh this.d.total=20 -> page 2 rather than stale seed total=19 -> page 1');

    /* 5. Thread becomes locked: .comment-form is removed and _formMounted resets. */
    assert.ok(section.querySelector('.comment-form'), 'form stands while unlocked');
    inst.d = { ...(inst.d as Record<string, unknown>), topic: { id: 42, title: 'SWR thread', body: 'head-edited', locked: 1, readonly: 0 } };
    inst.updated();
    assert.equal(section.querySelector('.comment-form'), null, 'locked update tore down .comment-form');
  } finally {
    (globalThis as Record<string, unknown>).document = prevDoc;
    (globalThis as Record<string, unknown>).location = prevLoc;
    delete (globalThis as Record<string, unknown>).mcNav;
  }
});

test('Slice 3 structural contracts: McTopic _painted, McBoardCat data-corner, McInbox ?p=, commentNode stampFresh, and SWR offline guards', () => {
  const topicSrc = read('app/views/topic.ts');
  const mcTopic = topicSrc.slice(topicSrc.indexOf('class McTopic'), topicSrc.indexOf("customElements.define('mc-topic'"));
  assert.doesNotMatch(mcTopic, /\b_mounted\b/, 'McTopic must not latch a one-shot _mounted flag');
  assert.match(mcTopic, /\b_painted\b/, 'McTopic tracks serialized snapshot in _painted');
  assert.match(mcTopic, /\.catch\(\(e: any\) => \{ if \(!this\.d\) this\.err =/, 'McTopic keeps peekJson data on background fetch error');

  const boardSrc = read('app/views/board.ts');
  assert.doesNotMatch(boardSrc, /setAttribute\('data-corner',\s*'1'\)/, 'McBoardCat must not freeze admin corner with data-corner="1"');
  assert.match(boardSrc, /\[t\.sticky, t\.locked, t\.readonly, t\.title\]\.join\('\|'\)/, 'McBoardCat stamps topic flags+title in data-corner');
  assert.match(boardSrc, /if \(!this\.payload\) this\.err =/, 'McBoardCat keeps peekJson payload on background fetch error');

  const profSrc = read('app/views/profile.ts');
  assert.doesNotMatch(profSrc, /messages\.html&p=/, 'McInbox pager must not emit broken messages.html&p= URL');
  assert.match(profSrc, /'messages\.html\?p=' \+ i/, 'McInbox pager emits messages.html?p=i');
  assert.match(profSrc, /if \(!this\.profile\) this\.err = 'load'/, 'McProfile keeps peekJson profile on background fetch error');

  const postSrc = read('app/views/post.ts');
  assert.match(postSrc, /\bstampFresh\(\);/, 'commentNode delete invalidates mcStore + stamps fresh via stampFresh()');

  const memberSrc = read('app/views/member.ts');
  assert.match(memberSrc, /if \(this\.roster === null\) this\.err =/, 'McUsers keeps peekJson roster on background fetch error');
});
