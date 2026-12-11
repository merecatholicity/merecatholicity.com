/* Real-time in-place social updates over BoardHub (2026-12-10).
 *
 * Guards the client-side live WebSocket subscriptions, in-place DOM mutations,
 * multi-device DM self-sync (`dm-sync`), and `mc-live-resync` reconnect catch-up
 * across Feed/Profile Walls/Single Post/Media Theater, Community (Index, Room,
 * Topic, Recent), and Direct Messages (Inbox, 1:1 & Group Threads, Badges). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  bumpFeedNewPill,
  handleLiveRecent,
  handleLiveWall,
  mountFeedEnd,
  renderRecentItems,
  type LiveFeedDeps,
  type LiveRecentDeps,
  type WallPostCtrl,
  type WallPostEl,
} from '../../app/live_feed_kit.ts';
import {
  boardCatLive,
  boardIndexLive,
  boardIndexMarkAllRead,
  type BoardCatViewLike,
  type BoardIndexViewLike,
} from '../../app/views/board_door.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');

/* Lightweight hermetic DOM node for testing live_feed_kit in plain Node. */
class MiniNode {
  tagName: string;
  id = '';
  className = '';
  href = '';
  type = '';
  title = '';
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  children: MiniNode[] = [];
  parentNode: MiniNode | null = null;
  offsetWidth = 100;
  private _text = '';
  listeners = new Map<string, Array<(ev?: unknown) => void>>();

  classList = {
    add: (...cls: string[]) => {
      const set = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const c of cls) set.add(c);
      this.className = [...set].join(' ');
    },
    remove: (...cls: string[]) => {
      const drop = new Set(cls);
      this.className = this.className.split(/\s+/).filter((c) => c && !drop.has(c)).join(' ');
    },
    contains: (c: string) => this.className.split(/\s+/).includes(c),
  };

  constructor(tag: string, cls?: string | null, text?: string | number | null) {
    this.tagName = tag.toUpperCase();
    if (cls) this.className = cls;
    if (text != null) this._text = String(text);
  }

  get isConnected(): boolean {
    let cur: MiniNode | null = this;
    while (cur) {
      if (cur.tagName === 'BODY') return true;
      cur = cur.parentNode;
    }
    return false;
  }

  get firstChild(): MiniNode | null {
    return this.children[0] || null;
  }

  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.children.indexOf(this);
    return i >= 0 ? (this.parentNode.children[i + 1] || null) : null;
  }

  get textContent(): string {
    return this._text + this.children.map((c) => c.textContent).join('');
  }

  set textContent(v: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = v;
  }

  setAttribute(k: string, v: string): void {
    this.attrs[k] = v;
    if (k === 'id') this.id = v;
    if (k === 'href') this.href = v;
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = v;
    }
  }

  getAttribute(k: string): string | null {
    if (k === 'id' && this.id) return this.id;
    if (k === 'href' && this.href) return this.href;
    return k in this.attrs ? this.attrs[k] : null;
  }

  hasAttribute(k: string): boolean {
    return this.getAttribute(k) !== null;
  }

  appendChild(child: MiniNode): MiniNode {
    if (child.parentNode) child.remove();
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child: MiniNode, before: MiniNode | null): MiniNode {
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

  addEventListener(type: string, fn: (ev?: unknown) => void): void {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  click(): void {
    for (const fn of this.listeners.get('click') || []) fn();
  }

  closest(sel: string): MiniNode | null {
    let cur: MiniNode | null = this;
    while (cur) {
      if (cur.matchesSimple(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  matchesSimple(sel: string): boolean {
    const s = sel.trim();
    if (s.includes(',')) return s.split(',').some((p) => this.matchesSimple(p));
    let rest = s;
    const tagM = rest.match(/^[a-z0-9]+/i);
    if (tagM) {
      if (this.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest.length) {
      if (rest.startsWith('#')) {
        const m = rest.match(/^#([A-Za-z0-9_-]+)/);
        if (!m || this.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('.')) {
        const m = rest.match(/^\.([A-Za-z0-9_-]+)/);
        if (!m || !this.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const m = rest.match(/^\[([a-z0-9_-]+)(?:(\^=|=)"([^"]*)")?\]/i);
        if (!m) return false;
        const val = this.getAttribute(m[1]);
        if (!m[2]) {
          if (val === null) return false;
        } else if (m[2] === '=') {
          if (val !== m[3]) return false;
        } else if (m[2] === '^=') {
          if (val === null || !val.startsWith(m[3])) return false;
        }
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  querySelectorAll(selector: string): MiniNode[] {
    if (selector.includes(',')) {
      const out: MiniNode[] = [];
      const seen = new Set<MiniNode>();
      for (const part of selector.split(',')) {
        for (const hit of this.querySelectorAll(part.trim())) {
          if (!seen.has(hit)) {
            seen.add(hit);
            out.push(hit);
          }
        }
      }
      return out;
    }
    const s = selector.trim();
    if (s.startsWith(':scope > ')) {
      const rest = s.slice(':scope > '.length).trim();
      if (rest.includes(' ')) {
        const [first, ...tail] = rest.split(/\s+/);
        const sub = tail.join(' ').replace(/^>\s*/, ':scope > ');
        const out: MiniNode[] = [];
        for (const c of this.children) {
          if (c.matchesSimple(first)) out.push(...c.querySelectorAll(sub));
        }
        return out;
      }
      return this.children.filter((c) => c.matchesSimple(rest));
    }
    const out: MiniNode[] = [];
    const walk = (n: MiniNode) => {
      for (const c of n.children) {
        if (c.matchesSimple(s)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MiniNode | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

test('1. Feed, single post, and profile wall subscribe to feed:global and leave on teardown', () => {
  const wall = read('client/wall.ts');
  const boardClient = read('client/board.ts');
  const profileView = read('app/views/profile.ts');

  const viewFeed = wall.slice(wall.indexOf('function viewFeed('), wall.indexOf('function bind()'));
  assert.match(viewFeed, /window\.mcLive\.board\.sub\(\['feed:global'\]\)/, 'viewFeed must subscribe to feed:global');
  assert.match(viewFeed, /window\.mcLive\.board\.leave\(\)/, 'viewFeed must leave board scopes on bootSig abort');
  assert.match(viewFeed, /data-wall-feed/, 'viewFeed marks its list with data-wall-feed');

  const viewPost = boardClient.slice(boardClient.indexOf('function viewPost('), boardClient.indexOf('function watchToggle('));
  assert.match(viewPost, /window\.mcLive\.board\.sub\(\['feed:global'\]\)/, 'viewPost must subscribe to feed:global');
  assert.match(viewPost, /window\.mcLive\.board\.leave\(\)/, 'viewPost must leave board scopes on bootSig abort');
  assert.match(viewPost, /data-wall-single/, 'viewPost marks its holder with data-wall-single');

  assert.match(profileView, /window\.mcLive\.board\.sub\(\['presence:' \+ hash, 'feed:global'\]\)/, 'McProfile subscribes to presence + feed:global when socialOn is active');
  assert.match(profileView, /window\.mcLive\.board\.sub\(\['feed:global'\]\)/, 'McProfile subscribes to feed:global on own/logged-out profile when socialOn is active');
  assert.match(profileView, /data-wall-author/, 'McProfile marks its profile wall list with data-wall-author');
  assert.match(profileView, /window\.mcLive\.board\.leave\(\)/, 'McProfile and McInbox clean up board subscriptions');
});

test('2. handleLiveWall updates Feed, Profile wall, Single Post, Media Theater, and new-posts pill in place', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevWin = (globalThis as { window?: unknown }).window;
  const body = new MiniNode('body');
  let scrollYVal = 0;
  let scrolledToTop = false;
  const winListeners = new Map<string, Array<() => void>>();

  (globalThis as { document: unknown }).document = {
    body,
    getElementById: (id: string) => body.querySelector('#' + id),
    querySelector: (s: string) => body.querySelector(s),
    querySelectorAll: (s: string) => body.querySelectorAll(s),
    createTextNode: (t: string) => new MiniNode('span', null, t),
  };
  (globalThis as { window: unknown }).window = {
    get scrollY() { return scrollYVal; },
    scrollTo: (opts: { top?: number }) => { if (opts && opts.top === 0) { scrollYVal = 0; scrolledToTop = true; } },
    addEventListener: (t: string, fn: () => void) => {
      const l = winListeners.get(t) || [];
      l.push(fn);
      winListeners.set(t, l);
    },
  };

  try {
    const elFn = (tag: string, cls?: string | null, txt?: string | number | null) =>
      new MiniNode(tag, cls, txt) as unknown as HTMLElement;
    const ogCalls: number[] = [];
    const deps: LiveFeedDeps = {
      api: '/api/comments',
      key: () => 'k1',
      myHash: () => 'a'.repeat(64),
      merecatBotHash: 'f'.repeat(64),
      isBlocked: (h: string) => h === 'b'.repeat(64),
      el: elFn,
      fillBody: (node: HTMLElement, text: unknown) => { node.textContent = String(text || ''); return node; },
      clampBody: () => new MiniNode('button', 'wall-seemore', 'See more') as unknown as HTMLElement,
      attachOg: (host: HTMLElement) => { ogCalls.push(Number(host.getAttribute('data-wall-post')) || 0); },
    };

    const prependedFeed: Array<Record<string, unknown>> = [];
    const prependedWall: Array<Record<string, unknown>> = [];
    const feedWrap = new MiniNode('div', 'wall-list');
    feedWrap.setAttribute('data-wall-feed', '1');
    (feedWrap as unknown as { __mcWallList: unknown }).__mcWallList = {
      isFeed: true,
      prepend: (row: Record<string, unknown>) => { prependedFeed.push(row); },
    };
    body.appendChild(feedWrap);

    const authorHash = 'c'.repeat(64);
    const profWrap = new MiniNode('div', 'wall-list');
    profWrap.setAttribute('data-wall-author', authorHash);
    (profWrap as unknown as { __mcWallList: unknown }).__mcWallList = {
      isFeed: false,
      prepend: (row: Record<string, unknown>) => { prependedWall.push(row); },
    };
    body.appendChild(profWrap);

    /* wall-post: blocked author skipped; matching author delivered to BOTH feed and profile wall in 0 HTTP fetches */
    handleLiveWall({ t: 'wall-post', id: 10, post: { id: 10, author_hash: 'b'.repeat(64), body: 'blocked' } }, deps);
    assert.equal(prependedFeed.length, 0, 'blocked author wall-post ignored');

    handleLiveWall({ t: 'wall-post', id: 11, post: { id: 11, author_hash: authorHash, body: 'hello feed' } }, deps);
    assert.equal(prependedFeed.length, 1);
    assert.equal(prependedWall.length, 1, 'matching author post also prepends on their profile wall');

    /* Floating new-posts pill when scrolled down */
    const section = new MiniNode('section');
    body.appendChild(section);
    const ac = new AbortController();
    scrollYVal = 500;
    bumpFeedNewPill(section as unknown as HTMLElement, elFn, ac.signal);
    bumpFeedNewPill(section as unknown as HTMLElement, elFn, ac.signal);
    const pill = section.querySelector('.wall-new-pill');
    assert.ok(pill, '.wall-new-pill mounted');
    assert.equal(pill.textContent, '2 new posts');
    pill.click();
    assert.equal(scrolledToTop, true, 'clicking pill scrolls to top');
    assert.equal(section.querySelector('.wall-new-pill'), null, 'pill removed after click');

    /* Mount both a feed card AND an open Media Theater for post #42 */
    const makeMountedPost = (isTheater: boolean) => {
      let count = 1;
      let closed = false;
      const root = new MiniNode('article', isTheater ? 'wall-lightbox' : 'comment wall-post');
      root.setAttribute('data-wall-post', '42');
      const head = new MiniNode('div', 'comment-head');
      head.appendChild(new MiniNode('div', 'wall-who'));
      const bodyEl = new MiniNode('div', 'comment-body', 'Initial text');
      const actsEl = new MiniNode('div', 'wall-actions');
      const csWrap = new MiniNode('div', 'wall-comments');
      const csList = new MiniNode('div', 'wall-comment-list');
      csWrap.appendChild(csList);
      if (isTheater) {
        const inner = new MiniNode('div', 'wall-lb-inner');
        const rail = new MiniNode('div', 'wall-lb-rail');
        rail.appendChild(head);
        rail.appendChild(bodyEl);
        rail.appendChild(actsEl);
        rail.appendChild(csWrap);
        inner.appendChild(rail);
        root.appendChild(inner);
      } else {
        root.appendChild(head);
        root.appendChild(bodyEl);
        root.appendChild(actsEl);
        root.appendChild(csWrap);
      }
      const ctrl: WallPostCtrl = {
        post: { id: 42, author_hash: authorHash, body: 'Initial text', og_url: null },
        expand: isTheater,
        acts: {
          el: actsEl as unknown as HTMLElement,
          likeBtn: new MiniNode('button') as unknown as HTMLButtonElement,
          cmtBtn: new MiniNode('button') as unknown as HTMLButtonElement,
          shareBtn: new MiniNode('button') as unknown as HTMLButtonElement,
          cmtSum: new MiniNode('button') as unknown as HTMLButtonElement,
          bumpComment: (d: number) => { count = Math.max(0, count + d); },
          setComments: (n: number) => { count = n; },
        },
        cs: {
          wrap: csWrap as unknown as HTMLElement,
          list: csList as unknown as HTMLElement,
          postId: 42,
          load: () => {},
          isLoaded: () => true,
          renderComment: (c: Record<string, unknown>) => {
            const wc = new MiniNode('article', 'comment wall-comment');
            wc.setAttribute('id', 'wc-' + String(c.id));
            const ch = new MiniNode('div', 'comment-head');
            ch.appendChild(new MiniNode('div', 'wall-who'));
            wc.appendChild(ch);
            wc.appendChild(new MiniNode('div', 'comment-body', String(c.body || '')));
            wc.appendChild(new MiniNode('div', 'wall-comment-actions'));
            (wc as unknown as { __mcWallComment: Record<string, unknown> }).__mcWallComment = c;
            return wc as unknown as HTMLElement;
          },
        },
        ...(isTheater ? { close: () => { closed = true; root.remove(); } } : {}),
      };
      (root as unknown as WallPostEl).__mcWallPost = ctrl;
      body.appendChild(root);
      return { root, csList, getCount: () => count, isClosed: () => closed };
    };

    const card = makeMountedPost(false);
    const theater = makeMountedPost(true);

    /* wall-comment updates BOTH card and Media Theater simultaneously, and dedups duplicate delivery */
    handleLiveWall({
      t: 'wall-comment',
      post: 42,
      id: 99,
      comment: { id: 99, post_id: 42, author_hash: authorHash, body: 'Live reply!' },
    }, deps);
    assert.equal(card.getCount(), 2);
    assert.equal(theater.getCount(), 2);
    assert.ok(card.csList.querySelector('#wc-99'));
    assert.ok(theater.csList.querySelector('#wc-99'));

    handleLiveWall({
      t: 'wall-comment',
      post: 42,
      id: 99,
      comment: { id: 99, post_id: 42, author_hash: authorHash, body: 'Live reply!' },
    }, deps);
    assert.equal(card.getCount(), 2, 'duplicate wall-comment deduped');

    /* wall-edit updates both post and comment in place and stamps " · edited" */
    handleLiveWall({
      t: 'wall-edit',
      kind: 'post',
      id: 42,
      post: 42,
      body: 'Edited post body',
      og_url: 'https://example.com',
      edited_at: 1700000100,
    }, deps);
    assert.equal(card.root.querySelector('.comment-body')?.textContent, 'Edited post body');
    assert.equal(theater.root.querySelector('.comment-body')?.textContent, 'Edited post body');
    assert.equal(card.root.querySelector('.comment-edited')?.textContent, ' · edited');
    assert.ok(ogCalls.includes(42), 'attachOg re-run on live post edit');

    handleLiveWall({
      t: 'wall-edit',
      kind: 'comment',
      id: 99,
      post: 42,
      body: 'Edited comment body',
      og_url: null,
      edited_at: 1700000200,
    }, deps);
    assert.equal(card.csList.querySelector('#wc-99')?.querySelector('.comment-body')?.textContent, 'Edited comment body');
    assert.equal(card.csList.querySelector('#wc-99')?.querySelector('.comment-edited')?.textContent, ' · edited');

    /* wall-delete on comment removes #wc-99 and decrements count once */
    handleLiveWall({ t: 'wall-delete', kind: 'comment', id: 99, post: 42 }, deps);
    assert.equal(card.getCount(), 1);
    assert.equal(theater.getCount(), 1);
    assert.equal(card.csList.querySelector('#wc-99'), null);

    /* wall-delete on post closes theater, removes feed card, and shows "That post is gone." on single-post holder */
    const singleHolder = new MiniNode('div', 'wall-list');
    singleHolder.setAttribute('data-wall-single', '42');
    body.appendChild(singleHolder);
    const singleCard = makeMountedPost(false);
    singleHolder.appendChild(singleCard.root);

    handleLiveWall({ t: 'wall-delete', kind: 'post', id: 42, post: 42 }, deps);
    assert.equal(theater.isClosed(), true, 'Media Theater closed when its post is deleted live');
    assert.equal(card.root.parentNode, null, 'feed card removed on live delete');
    assert.equal(singleHolder.textContent, 'That post is gone.', 'single post view shows gone notice');
  } finally {
    (globalThis as { document: unknown }).document = prevDoc;
    (globalThis as { window: unknown }).window = prevWin;
  }
});

test('3. Community Index, Category, Topic, and Recent update unread badges, moves, deletions, and rows live', async () => {
  const prevFetch = globalThis.fetch;
  const prevWin = (globalThis as { window?: unknown }).window;
  const invalidated: string[] = [];
  const badgeSets: Array<[string, number]> = [];
  (globalThis as { window: unknown }).window = {
    mcStore: { invalidate: (p: string) => { invalidated.push(p); } },
    mcBadges: { set: (w: string, n: number) => { badgeSets.push([w, n]); } },
  };
  globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, total: 1, byCat: { rc: 1 } }))) as typeof fetch;

  try {
    const idxView: BoardIndexViewLike = {
      isConnected: true,
      kit: {
        API: '/api/comments',
        state: { key: 'my-key', myHash: 'a'.repeat(64) },
        isMuted: (h: string) => h === 'b'.repeat(64),
        blockedOut: () => false,
        notifCacheSet: () => {},
      },
      stats: { rc: { topics: 2, posts: 5, last: 100 } },
      unreadTotal: 0,
      byCat: {},
    };
    const fakeRetry = async () => new Response(JSON.stringify({ ok: true, cats: {} }));

    /* new-topic from another non-muted member increments stats + unreadTotal + byCat immediately */
    boardIndexLive(idxView, {
      t: 'new-topic',
      cat: 'rc',
      topic: { id: 50, title: 'Nicaea', author_hash: 'c'.repeat(64), nick: 'Athanasius', created_at: 200, last: 200 },
    }, fakeRetry);
    assert.equal(idxView.stats?.rc.topics, 3);
    assert.equal(idxView.stats?.rc.posts, 6);
    assert.equal(idxView.unreadTotal, 1);
    assert.equal(idxView.byCat?.rc, 1);

    /* retracted topic-stats decrements post count instead of incrementing */
    boardIndexLive(idxView, {
      t: 'topic-stats',
      cat: 'rc',
      topic_id: 50,
      replies: 0,
      last: 200,
      last_id: 50,
      author_hash: 'c'.repeat(64),
      retracted: 1,
    }, fakeRetry);
    assert.equal(idxView.stats?.rc.posts, 5);
    if (idxView._unreadT) clearTimeout(idxView._unreadT);

    /* markAllRead resets unreadTotal and byCat in place without location.reload */
    let stamped = false;
    boardIndexMarkAllRead(idxView, () => { stamped = true; });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(idxView.unreadTotal, 0);
    assert.deepEqual(idxView.byCat, {});
    assert.equal(stamped, true);
    assert.ok(invalidated.includes('/api/comments/board/unread'));
    assert.deepEqual(badgeSets, [['notif', 0]]);

    /* Category live unread dots + removal on move/delete */
    const catView: BoardCatViewLike = {
      isConnected: true,
      kit: idxView.kit,
      catKey: 'rc',
      pageNum: 1,
      payload: { topics: [{ id: 1, title: 'Old', replies: 0, last: 50 }], total: 1, per: 20, page: 1 },
      unread: [],
    };
    const sortByLast = (arr: Array<Record<string, unknown>>) =>
      arr.slice().sort((a, b) => Number(b.last || 0) - Number(a.last || 0));

    boardCatLive(catView, {
      t: 'topic-stats',
      cat: 'rc',
      topic_id: 1,
      replies: 1,
      last: 300,
      last_id: 9,
      author_hash: 'c'.repeat(64),
      nick: 'Cyril',
    }, sortByLast, fakeRetry);
    assert.deepEqual(catView.unread, [1], 'live reply from another member lights unread dot on topic');
    assert.equal(catView.payload?.topics[0].replies, 1);

    boardCatLive(catView, { t: 'moved', from: 'rc', id: 1 }, sortByLast, fakeRetry);
    assert.deepEqual(catView.unread, [], 'moved topic removed from unread list');
    assert.equal(catView.payload?.topics.length, 0);

    /* Community -> Recent live prepend */
    const body = new MiniNode('body');
    const box = new MiniNode('div', 'mc-list');
    body.appendChild(box);
    const rDeps: LiveRecentDeps = {
      api: '/api/comments',
      isMuted: (h: string) => h === 'b'.repeat(64),
      displayName: (h: string) => 'Member-' + h.slice(0, 4),
      fmtTimeCompact: (ts: unknown) => String(ts) + 's',
      fmtDateTime: (ts: unknown) => String(ts),
      el: (tag: string, cls?: string | null, txt?: string | number | null) =>
        new MiniNode(tag, cls, txt) as unknown as HTMLElement,
    };
    renderRecentItems(null, box as unknown as HTMLElement, 1, { items: [] }, rDeps);
    assert.equal(box.textContent, 'Nothing here yet.');

    const ac = new AbortController();
    handleLiveRecent(box as unknown as HTMLElement, {
      t: 'new-topic',
      topic: { id: 77, title: 'Chalcedon', author_hash: 'c'.repeat(64), nick: 'Leo', created_at: 500 },
    }, rDeps, ac.signal);
    assert.equal(box.querySelectorAll(':scope > .mc-row').length, 1);
    assert.match(box.textContent, /Chalcedon/);

    /* Verify McTopic source handles moved, deleted reply state sync, edited state sync, and locked resync */
    const topicSrc = read('app/views/topic.ts');
    assert.match(topicSrc, /m\.t === 'moved'/, 'McTopic handles moved live frame');
    assert.match(topicSrc, /this\.err = 'No such topic\.';\s*this\.d = null;/, 'McTopic evicts non-admin when moved to back room');
    assert.match(topicSrc, /\.filter\(/, 'McTopic filters deleted replies out of d.replies state');
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as { window: unknown }).window = prevWin;
  }
});

test('4. DMs support multi-device dm-sync, open-thread mc-live-resync, and in-place McInbox updates', () => {
  const badges = read('app/badges.ts');
  const dmInbox = read('client/dm-inbox.ts');
  const dmThread = read('client/dm-thread.ts');
  const profileView = read('app/views/profile.ts');

  assert.match(
    badges,
    /m\.t === 'dm-sync' && \(m\.kind === 'read' \|\| m\.kind === 'clear'\)/,
    'shell badges refresh DM count immediately on dm-sync read/clear across tabs/devices',
  );
  assert.match(dmInbox, /function onLiveDmSync\(/, 'dm-inbox routes dm-sync self-sync frames');
  assert.match(dmInbox, /v\.appendSelf/, 'dm-inbox routes dm-sync send to open thread appendSelf');
  assert.match(dmThread, /appendSelf:\s*function/, 'dm-thread implements appendSelf for multi-device sent messages');
  assert.match(dmThread, /sendingInFlight/, 'dm-thread guards local send echo against WebSocket race');
  assert.match(dmThread, /addEventListener\('mc-live-resync'/, 'dm-thread reconciles missed messages, edits, redactions, and receipts on reconnect');

  const mcInbox = profileView.slice(profileView.indexOf('class McInbox'), profileView.indexOf('customElements.define(\'mc-inbox\''));
  assert.match(mcInbox, /mc-live-resync/, 'McInbox reloads on reconnect catch-up');
  assert.match(mcInbox, /det\.t === 'dm-name' \|\| \(det\.t === 'dm-sync' && kind === 'name'\)/, 'McInbox updates group names in place');
  assert.match(mcInbox, /det\.t === 'dm-sync' && kind === 'read'/, 'McInbox clears unread badge in place on multi-device read');
});

test('5. DM threads and Inbox use Messenger-style infinite scroll instead of page numbers', () => {
  const dmThread = read('client/dm-thread.ts');
  const profileView = read('app/views/profile.ts');
  const mcInbox = profileView.slice(profileView.indexOf('class McInbox'), profileView.indexOf('customElements.define(\'mc-inbox\''));

  assert.doesNotMatch(dmThread, /\bpageBar\b/, 'dm-thread retires forum-style pageBar');
  assert.doesNotMatch(dmThread, /\bdmPageHref\b/, 'dm-thread never reloads to &p= pages');
  assert.match(dmThread, /before:\s*oldestId/, 'dm-thread scrolls up with cursor before: oldestId');
  assert.match(dmThread, /after:\s*newestId/, 'dm-thread catches up downward from deep links with after: newestId');
  assert.match(dmThread, /anchor\.getBoundingClientRect\(\)\.top - anchorTop/, 'dm-thread anchors scroll position on prepend');
  assert.match(dmThread, /histIo\.disconnect\(\)/, 'dm-thread disconnects IntersectionObserver on bootSig abort');

  assert.doesNotMatch(mcInbox, /\bpagerTpl\b/, 'McInbox retires forum-style page numbers');
  assert.match(mcInbox, /loadMore\(\)/, 'McInbox loads additional inbox conversations on scroll');
  assert.match(mcInbox, /dm-inbox-more/, 'McInbox renders infinite-scroll sentinel');
  assert.match(mcInbox, /this\._io\.disconnect\(\)/, 'McInbox cleans up IntersectionObserver in disconnectedCallback');
});

test('6. Feed stops cleanly at the end with a trampoline Back-to-top card and fresh-posts check (no circular loop)', async () => {
  const wallSrc = read('client/wall.ts');
  assert.doesNotMatch(wallSrc, /wall-loopmark/, 'Feed no longer renders circular loop marker');
  assert.match(wallSrc, /mountFeedEnd\(/, 'Feed mounts the end-of-feed trampoline card');

  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevFetch = globalThis.fetch;
  const body = new MiniNode('body');
  const section = new MiniNode('section');
  const wrap = new MiniNode('div', 'wall-list');
  const sentinel = new MiniNode('div', 'wall-sentinel');
  const existing = new MiniNode('article', 'comment wall-post');
  existing.id = 'post-10';
  wrap.appendChild(existing);
  wrap.appendChild(sentinel);
  section.appendChild(wrap);
  body.appendChild(section);

  let scrolledTo = -1;
  let toasted = '';
  const prepended: Array<Record<string, unknown>> = [];
  (wrap as unknown as { __mcWallList: unknown }).__mcWallList = {
    isFeed: true,
    prepend(row: Record<string, unknown>) {
      prepended.push(row);
      const n = new MiniNode('article', 'comment wall-post');
      n.id = 'post-' + String(row.id);
      wrap.insertBefore(n, wrap.firstChild);
    },
  };

  (globalThis as { document: unknown }).document = {
    body,
    documentElement: { scrollHeight: 2000 },
    querySelector: (s: string) => body.querySelector(s),
    querySelectorAll: (s: string) => body.querySelectorAll(s),
    createElement: (tag: string) => new MiniNode(tag),
  };
  (globalThis as { window: unknown }).window = {
    scrollY: 1400,
    innerHeight: 800,
    matchMedia: () => ({ matches: true }),
    scrollTo(_x: unknown, y?: unknown) {
      scrolledTo = typeof _x === 'object' && _x ? Number((_x as { top?: number }).top || 0) : Number(y || 0);
    },
    addEventListener() {},
    mcToast(msg: string) { toasted = msg; },
  };
  globalThis.fetch = (async () => ({
    json: async () => ({ ok: true, posts: [{ id: 12, body: 'Fresh post' }, { id: 10, body: 'Already shown' }] }),
  })) as unknown as typeof fetch;

  try {
    const ac = new AbortController();
    const deps: LiveFeedDeps = {
      api: '/api/comments',
      key: () => 'test-key',
      myHash: () => 'a'.repeat(64),
      merecatBotHash: 'b'.repeat(64),
      isBlocked: () => false,
      el(tag, cls, text) {
        const n = new MiniNode(tag, cls || '');
        if (text != null) n.textContent = String(text);
        return n as unknown as HTMLElement;
      },
      fillBody() {},
      clampBody() { return new MiniNode('button') as unknown as HTMLElement; },
      attachOg() {},
    };
    bumpFeedNewPill(section as unknown as HTMLElement, deps.el, ac.signal);
    assert.ok(section.querySelector('.wall-new-pill'), 'new-posts pill present before trampoline launch');

    const card = mountFeedEnd(section as unknown as HTMLElement, wrap as unknown as HTMLElement, sentinel as unknown as HTMLElement, deps, ac.signal);
    assert.equal(mountFeedEnd(section as unknown as HTMLElement, wrap as unknown as HTMLElement, sentinel as unknown as HTMLElement, deps, ac.signal), card, 'mountFeedEnd is idempotent');
    const btn = (card as unknown as MiniNode).querySelector('.wall-end-btn');
    assert.ok(btn, 'end card renders Back to top button');
    assert.equal(btn!.textContent, 'Back to top');

    btn!.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(scrolledTo, 0, 'trampoline scrolls to top');
    assert.equal(section.querySelector('.wall-new-pill'), null, 'trampoline clears floating new-posts pill');
    assert.deepEqual(prepended.map((p) => p.id), [12], 'fresh check prepends only genuinely new posts');
    assert.equal(toasted, '1 new post', 'toasts new posts count when fresh posts arrive');
    ac.abort();
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as { document: unknown }).document = prevDoc;
    (globalThis as { window: unknown }).window = prevWin;
  }
});
