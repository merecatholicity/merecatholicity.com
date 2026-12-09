/* The board's first two Lit views (interior campaign, Wave B1+B2):
   <mc-board-index> and <mc-board-cat>. Light DOM, today's class names, so
   style.css and every standing behavior contract hold; the DATA is what
   turned reactive — payloads and unread marks flow into templates instead
   of imperative rebuilds. Anything owned by a later wave (identity drawer,
   composer, admin corner) mounts through the kit `comments.js` hands over,
   verbatim machinery untouched. Registration: window.mcViews.* — the old
   view functions delegate here when present, one revertible line each. */

import { LitElement, html, nothing } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { pagerTpl, retryTpl, skelTpl, goto } from './util.ts';
import { ICON } from '../chromebits.ts';
import * as Core from '../core.ts';
import { cachedJson, fetchRetry, freshOpts, freshParam, peekJson, stampFresh } from '../transport.ts';

/* The six confessional "in-house talk for [tradition]" rooms, grouped apart from
   the general rooms on the index so the 14-room wall reads as a map (P3-c). Keys
   match Domain.Board's boardCatRows. */
const TRADITION_CATS = ['rc', 'eo', 'lutheran', 'anglican', 'presbyterian', 'prot'];

/* Category ordering must match the server's ORDER BY: stickies first, then by
   last-activity descending. Used when live events reshuffle the listing. The
   comparator lives in the PureScript Domain.Live (Core.topicCompare). */
function sortTopics(arr: any[]) {
  return arr.slice().sort((a: any, b: any) => Core.topicCompare(a, b));
}

/* A topic's state as quiet word tags (docs/architecture/SOCIAL_UI.md). */
const tags = (t: any) => [t.sticky && 'Pinned', t.locked && 'Locked', t.readonly && 'Read only']
  .map((w) => w ? html` <span class="mc-tag">${w}</span>` : nothing);

class McBoardIndex extends LitElement {
  declare kit: any;
  declare stats: any;
  declare unreadTotal: number;
  declare byCat: any;
  declare adminOn: boolean;
  declare door: unknown;
  declare _onLive?: (ev: Event) => void;
  declare _refetchT?: ReturnType<typeof setTimeout>;
  static properties = {
    stats: { attribute: false }, unreadTotal: { attribute: false },
    byCat: { attribute: false }, adminOn: { attribute: false }, door: { attribute: false },
  };
  constructor() {
    super();
    this.kit = null;
    this.stats = null;
    this.unreadTotal = 0;
    this.byCat = null;
    this.adminOn = false;
    this.door = nothing;
  }
  createRenderRoot() { return this; }
  connectedCallback() {
    super.connectedCallback();
    // the front page's affiliate box: its own small chunk, so app.js carries none of it (P2-5)
    import('./board_door.ts').then((m) => { this.door = m.summaTpl; }, () => {});
    document.title = 'Community | Mere Catholicity';
    const kit = this.kit;
    this.adminOn = kit.isAdmin();
    /* Seed from what we already hold — this tab's memory, or disk from a
       previous visit — so the FIRST render is the real thing rather than a
       placeholder that is replaced a moment later. The fetch below still runs
       and patches in whatever changed. */
    const seedIdx = peekJson(kit.API + '/board' + freshParam('?'), freshOpts());
    if (seedIdx && seedIdx.ok) this.stats = seedIdx.cats;
    cachedJson(kit.API + '/board' + freshParam('?'), freshOpts(), 45000)
      .then((d: any) => { if (d.ok) this.stats = d.cats; })
      .catch(() => {});
    if (kit.state.key) {
      cachedJson(kit.API + '/board/unread', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: kit.state.key }),
      }, 45000).then((d: any) => {
        if (kit.blockedOut(d) || !d.ok) return;
        this.unreadTotal = d.total || 0;
        this.byCat = d.byCat || null;
      }).catch(() => {});
    }
    /* Live: the per-category latest-poster / counts update as posts happen. */
    if (window.mcLive) window.mcLive.board.sub(['board:index']);
    this._onLive = (ev: Event) => this._applyLive((ev as CustomEvent).detail);
    document.addEventListener('mc-live', this._onLive);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onLive) document.removeEventListener('mc-live', this._onLive);
    if (this._refetchT) clearTimeout(this._refetchT);
    if (window.mcLive) window.mcLive.board.leave();
  }
  _applyLive(m: any) {
    if (!m || !this.stats) return;   // loading: the initial fetch is already fresh
    /* delete/move change counts and the latest-poster in ways not worth patching
       by hand; they are rare (admin actions), so refetch the whole (tiny) index. */
    if (m.t === 'moderation' || m.t === 'moved') { this._refetchStats(); return; }
    if (!m.cat) return;
    const s = this.stats;
    if (m.t === 'new-topic') {
      const cur = s[m.cat] || { topics: 0, posts: 0 };
      this.stats = { ...s, [m.cat]: { ...cur, topics: (cur.topics || 0) + 1, posts: (cur.posts || 0) + 1,
        last: m.topic.last,
        latest: { topic_id: m.topic.id, id: m.topic.id, title: m.topic.title,
          author_hash: m.topic.author_hash, nick: m.topic.nick, created_at: m.topic.created_at } } };
    } else if (m.t === 'topic-stats') {
      const cur = s[m.cat];
      if (!cur) return;
      this.stats = { ...s, [m.cat]: { ...cur, posts: (cur.posts || 0) + 1, last: m.last,
        latest: { topic_id: m.topic_id, id: m.last_id,
          title: m.title || (cur.latest && cur.latest.title) || 'a thread',
          author_hash: m.author_hash, nick: m.nick, created_at: m.last } } };
    }
  }
  _refetchStats() {
    if (this._refetchT) clearTimeout(this._refetchT);
    const kit = this.kit;
    this._refetchT = setTimeout(() => {
      if (window.mcStore) window.mcStore.invalidate(kit.API + '/board');
      fetchRetry(kit.API + '/board?cb=' + Date.now(), {}, [1000])
        .then((r: Response) => r.json()).then((d: any) => { if (d && d.ok) this.stats = d.cats; }).catch(() => {});
    }, 1500);
  }
  firstUpdated() {
    const kit = this.kit;
    kit.renderIdentity();
    /* admin/member status can land after first paint (the profile fetch): watch
       the identity block and re-take the answer so search, Saved/Members and
       the back room appear as soon as the identity resolves */
    const idBlock = this.querySelector('.comment-identity');
    if (idBlock) {
      new MutationObserver(() => { this.adminOn = kit.isAdmin(); this.requestUpdate(); })
        .observe(idBlock, { childList: true });
    }
  }
  updated() {
    /* the search pill's field is the kit's; Lit reserved its 40px at first paint */
    const pill = this.querySelector('.mc-search');
    if (pill && !pill.querySelector('input')) this.kit.indexSearchBox(pill);
  }
  markAllRead(e: Event) {
    e.preventDefault();
    const kit = this.kit;
    fetch(kit.API + '/board/read-all', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: kit.state.key }),
    }).then(() => { kit.notifCacheSet(0); stampFresh(); location.reload(); })
      .catch(() => {});
  }
  /* The whole category tile is a click target into the category — but a nested
     link (the latest-post link, a "see X" link in the description) still wins,
     and a text selection never navigates. Synthesizing a click on the category
     name link lets the shell soft-navigate it exactly as a direct click would. */
  _catNav(e: Event) {
    if ((e.target as HTMLElement).closest('a, button, select, input, label')) return;
    if (window.getSelection && String(window.getSelection()).length) return;
    const a = (e.currentTarget as HTMLElement).querySelector('.board-cat-name');
    if (a) (a as HTMLElement).click();
  }
  statsCell(catKey: string) {
    const kit = this.kit;
    if (catKey === 'adminsonly') return html`<div class="board-stats"><span class="mc-tag">Admins only</span></div>`;
    const c = this.stats && this.stats[catKey];
    if (this.stats === null) return html`<div class="board-stats">—</div>`;
    if (!c) return html`<div class="board-stats board-stats-empty">No posts yet</div>`;
    const latest = c.latest && c.latest.title
      && !(c.latest.author_hash && kit.isMuted(c.latest.author_hash)) ? (() => {
      const t = String(c.latest.title);
      const titleText = t.length > 42 ? t.slice(0, 42) + '…' : t;
      const who = c.latest.author_hash ? (c.latest.nick || kit.displayName(c.latest.author_hash)) : 'Anonymous';
      const href = 'community.html?topic=' + c.latest.topic_id +
        (c.latest.id ? '#comment-' + c.latest.id : '');
      return html`<div class="board-row-sub" title=${kit.fmtDateTime(c.latest.created_at)}><a href=${href}>${titleText + ' · ' + who}</a> · ${kit.fmtTimeCompact(c.latest.created_at)}</div>`;
    })() : nothing;
    return html`<div class="board-stats">
      <div>${c.topics + (c.topics === 1 ? ' topic · ' : ' topics · ') + c.posts + (c.posts === 1 ? ' post' : ' posts')}</div>
      ${latest}</div>`;
  }
  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    const n = this.unreadTotal;
    /* A top-level screen: the bar's title is the header (docs/architecture/SOCIAL_UI.md).
       The admin door lives in the gear's Settings. */
    return html`
      <div class="comment-identity"></div>
      <div class="key-box" hidden></div>
      ${kit.state.key && kit.state.myHash ? html`<form class="mc-search">${ICON.search}</form>` : nothing}
      <nav class="mc-seg">${[['Rooms', ''], ['Recent', '?recent=1'], ['Saved', '?saved=1'], ['Members', '?users=1']]
        .slice(0, kit.state.key ? 4 : 2).map(([t, q]) => html`<a href=${'community.html' + q} aria-current=${q ? nothing : 'page'}>${t}</a>`)}</nav>
      ${n > 0 ? html`<p class="mc-note">${n + (n === 1 ? ' new thread' : ' new threads')}
          <button class="mc-btn mc-btn-g" type="button" @click=${this.markAllRead}>Mark all read</button></p>` : nothing}
      ${this._catGroup('Common rooms', kit.CATS.filter((c: any) => c[0] !== 'adminsonly' && TRADITION_CATS.indexOf(c[0]) < 0))}
      ${this._catGroup('In-house, by tradition', kit.CATS.filter((c: any) => TRADITION_CATS.indexOf(c[0]) >= 0))}
      ${this.adminOn ? this._catGroup('', kit.CATS.filter((c: any) => c[0] === 'adminsonly')) : nothing}
      ${this.door}
    `;
  }
  /* P3-c: the 14-room wall is grouped so a newcomer gets a map — the general
     rooms, then the confessional in-house rooms — instead of scanning look-alike
     rows. The back room (admin-only) is its own unlabelled group at the foot.
     h2, not h3: the page's own title is the h1 and nothing sits between, so an
     h3 here skipped a level and a screen reader announced a subheading of a
     heading that does not exist (2026-09-18). .board-group-head styles by
     class, so the level is free to be correct. */
  _catGroup(heading: string, cats: any[]) {
    if (!cats.length) return nothing;
    return html`${heading ? html`<h2 class="board-group-head">${heading}</h2>` : nothing}
      <div class="board-cats">
        ${cats.map((cat: any) => {
          const isBack = cat[0] === 'adminsonly';
          const unread = this.byCat && this.byCat[cat[0]];
          return html`<div class=${isBack ? 'board-cat board-cat-admin mc-cardnav' : 'board-cat mc-cardnav'}
              @click=${this._catNav}>
            <div class="board-cat-left">
              <a class="board-cat-name" href=${'community.html?cat=' + cat[0]}>${cat[1]}</a>${unread ? html` <span class="mc-badge">${unread}</span>` : nothing}
              <div class="board-cat-desc">${cat[2]}${cat[3] ? html`<a href=${cat[4]}>${cat[3]}</a>.` : nothing}</div>
            </div>
            ${this.statsCell(cat[0])}
          </div>`;
        })}
      </div>`;
  }
}
customElements.define('mc-board-index', McBoardIndex);


class McBoardCat extends LitElement {
  declare kit: any;
  declare catKey: string;
  declare pageNum: number;
  declare payload: any;
  declare unread: any;
  declare err: string;
  declare _onLive?: (ev: Event) => void;
  declare _refetchT?: ReturnType<typeof setTimeout>;
  static properties = {
    payload: { attribute: false }, unread: { attribute: false }, err: { attribute: false },
  };
  constructor() {
    super();
    this.kit = null;
    this.catKey = '';
    this.pageNum = 1;
    this.payload = null;
    this.unread = null;
    this.err = '';
  }
  createRenderRoot() { return this; }
  connectedCallback() {
    super.connectedCallback();
    const kit = this.kit;
    const cat = kit.catByKey(this.catKey);
    document.title = cat[1] + ' | Community';
    this.pageNum = Math.max(1, Math.floor(Number(new URLSearchParams(location.search).get('p')) || 1));
    /* The most-travelled hop in the forum: seed it from what we already hold so
       the topic list is there on arrival. The back room is never seeded — it is
       never persisted either (Domain.Cache refuses /admin), because a moderation
       surface must not linger on a shared device. */
    if (this.catKey !== 'adminsonly') {
      const seedC = peekJson(
        kit.API + '/board/cat?cat=' + this.catKey + '&p=' + this.pageNum + freshParam('&'),
        freshOpts());
      if (seedC && seedC.ok) this.payload = seedC;
    }
    (this.catKey === 'adminsonly'
      ? cachedJson(kit.API + '/board/admin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: kit.state.key || '', p: this.pageNum }),
        }, 45000)
      : cachedJson(kit.API + '/board/cat?cat=' + this.catKey + '&p=' + this.pageNum + freshParam('&'), freshOpts(), 45000))
      .then((d: any) => {
        if (!d.ok) {
          if (this.catKey === 'adminsonly') { kit.goIndex(); return; }
          throw new Error(d.error || 'failed');
        }
        this.payload = d;
        if (kit.state.key) {
          cachedJson(kit.API + '/board/reads', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: kit.state.key, cat: this.catKey }),
          }, 45000).then((rd: any) => {
            if (kit.blockedOut(rd) || !rd.ok) return;
            this.unread = rd.unread || [];
          }).catch(() => {});
        }
      })
      .catch(() => { if (!this.payload) this.err = 'Could not load the topics.'; });
    /* Live: new topics appear and rows re-sort as posts happen (page 1 only —
       new activity always lands on the first page). The back room isn't broadcast. */
    if (window.mcLive && this.catKey !== 'adminsonly') window.mcLive.board.sub(['cat:' + this.catKey]);
    this._onLive = (ev: Event) => this._applyLive((ev as CustomEvent).detail);
    document.addEventListener('mc-live', this._onLive);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onLive) document.removeEventListener('mc-live', this._onLive);
    if (this._refetchT) clearTimeout(this._refetchT);
    if (window.mcLive) window.mcLive.board.leave();
  }
  _refetchCat() {
    if (this._refetchT) clearTimeout(this._refetchT);
    const kit = this.kit;
    this._refetchT = setTimeout(() => {
      if (window.mcStore) window.mcStore.invalidate(kit.API + '/board/cat?cat=' + this.catKey);
      fetchRetry(kit.API + '/board/cat?cat=' + this.catKey + '&p=1&cb=' + Date.now(), {}, [1000])
        .then((r: Response) => r.json()).then((d: any) => { if (d && d.ok) this.payload = d; }).catch(() => {});
    }, 1500);
  }
  _applyLive(m: any) {
    if (!m || !this.payload) return;
    if (m.cat !== this.catKey && m.from !== this.catKey) return;   // for-this-category only
    const p = this.payload;
    if (m.t === 'new-topic' && m.cat === this.catKey) {
      if (this.pageNum !== 1) return;                       // new topics land on page 1
      if (p.topics.some((t: any) => t.id === m.topic.id)) return;   // dedup (own post / multi-tab)
      this.payload = { ...p, topics: sortTopics([m.topic, ...p.topics]), total: (p.total || 0) + 1 };
    } else if (m.t === 'topic-stats' && m.cat === this.catKey) {
      if (p.topics.some((t: any) => t.id === m.topic_id)) {
        const topics = p.topics.map((x: any) => x.id === m.topic_id
          ? { ...x, replies: m.replies, last: m.last, last_id: m.last_id, author_hash: m.author_hash, nick: m.nick }
          : x);
        this.payload = { ...p, topics: sortTopics(topics) };
      } else if (this.pageNum === 1) {
        /* a topic not on this page got a reply and should bump to the top of
           page 1 — a stats event lacks its full row (author, created_at, flags),
           so refetch page 1 lightly (debounced), exactly as the index does */
        this._refetchCat();
      }
    } else if ((m.t === 'moderation' && m.act === 'delete') || m.t === 'moved') {
      /* a whole topic removed from, or moved out of, this category */
      if (!p.topics.some((t: any) => t.id === m.id)) return;
      this.payload = { ...p, topics: p.topics.filter((t: any) => t.id !== m.id), total: Math.max(0, (p.total || 1) - 1) };
    } else if (m.t === 'moderation' && (m.act === 'lock' || m.act === 'unlock' || m.act === 'sticky' || m.act === 'unsticky' || m.act === 'readonly' || m.act === 'unreadonly')) {
      if (!p.topics.some((t: any) => t.id === m.topic_id)) return;
      const topics = p.topics.map((t: any) => t.id === m.topic_id
        ? { ...t, locked: m.locked != null ? m.locked : t.locked, sticky: m.sticky != null ? m.sticky : t.sticky, readonly: m.readonly != null ? m.readonly : t.readonly }
        : t);
      this.payload = { ...p, topics: sortTopics(topics) };
    }
  }
  firstUpdated() {
    /* the composer below the listing is Wave C's machinery — mounted through
       the kit exactly as the old view mounted it, appended after this element.
       Only if this element is still IN the page: an instant soft navigation
       can swap <main> away with a Lit update still queued, and a detached
       component has no parent to append to. */
    if (!this.isConnected || !this.parentElement) return;
    const kit = this.kit;
    const key = this.catKey;
    kit.buildBoardForm(true, 'Start a topic');
    kit.boardButtons('Post topic', () => {
      const section = this.parentElement!;
      const ta = section.querySelector('.comment-form .comment-text') as HTMLTextAreaElement & { mcPreview?: { off(): void }; mcDraftDone?: () => void };
      const titleBox = section.querySelector('.comment-form .board-title') as HTMLInputElement;
      const title = titleBox.value.replace(/\s+/g, ' ').trim();
      const body = ta.value.replace(/\s+$/, '');
      const status = section.querySelector('.form-status') as HTMLElement;
      if (ta.mcPreview && (title.length < 3 || !body.trim())) ta.mcPreview.off();
      if (title.length < 3) { titleBox.focus(); return; }
      if (!body.trim()) { ta.focus(); return; }
      kit.boardPost({ cat: key, title, body }, (d: any) => {
        if (ta.mcDraftDone) ta.mcDraftDone();
        if (d.status === 'pending') {
          status.textContent = 'Held for review. It will appear once approved.';
          titleBox.value = '';
          ta.value = '';
          if (ta.mcPreview) ta.mcPreview.off();
        } else {
          goto('community.html?topic=' + d.comment.id);
        }
      });
    });
    kit.armBoardForm();
    const section = this.parentElement;
    kit.attachMentions(section.querySelector('.comment-form .comment-text'));
    kit.attachDraft(section.querySelector('.comment-form .comment-text'), 'topic:' + key,
      section.querySelector('.comment-form .board-title'));
  }
  updated() {
    /* admin corners are Wave E machinery: mount imperatively per row, and
       refresh if SWR or live moderation changed the topic's flags/title */
    const kit = this.kit;
    if (!kit.isAdmin() || !this.payload) return;
    this.querySelectorAll('.board-topic[data-tid]').forEach((row) => {
      const t = this.payload.topics.find((x: any) => String(x.id) === row.getAttribute('data-tid'));
      if (!t) return;
      const sig = [t.sticky, t.locked, t.readonly, t.title].join('|');
      if (row.getAttribute('data-corner') === sig) return;
      row.setAttribute('data-corner', sig);
      const old = row.querySelector('.board-admin-corner');
      if (old) old.remove();
      row.appendChild(kit.topicAdminCorner(t, this.catKey));
    });
  }
  /* The whole topic row is a click target into the topic; a nested link (the
     title itself, a pager page, the last-poster jump, an admin control) still
     wins, and a text selection never navigates. */
  _topicNav(e: Event) {
    if ((e.target as HTMLElement).closest('a, button, select, input, label')) return;
    if (window.getSelection && String(window.getSelection()).length) return;
    const a = (e.currentTarget as HTMLElement).querySelector('.board-topic-title');
    if (a) (a as HTMLElement).click();
  }
  topicRow(t: any) {
    const kit = this.kit;
    /* A blocked member's topics do not exist for you (block unification). */
    if (t.author_hash && kit.isMuted(t.author_hash)) return nothing;
    const isNew = this.unread && this.unread.indexOf(t.id) !== -1;
    const who = t.author_hash ? (t.nick || kit.displayName(t.author_hash)) : 'Anonymous';
    return html`<div class="board-topic mc-cardnav" data-tid=${t.id} @click=${this._topicNav}>
      <div class="board-topic-left">
        ${isNew ? html`<span class="mc-dot"></span> ` : nothing}<a class=${isNew ? 'board-topic-title dm-unread' : 'board-topic-title'}
           href=${'community.html?topic=' + t.id}>${t.title}</a>${tags(t)}
        <div class="board-row-sub" title=${kit.fmtDateTime(t.last)}>
          <a href=${'community.html?topic=' + t.id + '#comment-' + (t.last_id || t.id)}>${who}</a>${' · ' + kit.fmtTimeCompact(t.last)}
        </div>
      </div>
      <div class="board-stats" title=${kit.fmtDateTime(t.last)}>${t.replies + (t.replies === 1 ? ' reply' : ' replies')}</div>
    </div>`;
  }
  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    const cat = kit.catByKey(this.catKey);
    const hrefFor = (i: number) => 'community.html?cat=' + this.catKey + '&p=' + i;
    return html`
      <a class="mc-up" href="community.html">‹ Community</a>
      <h1 class="mc-screen-title">${cat[1]}</h1>
      <div class="mc-head">${this.catKey === 'adminsonly' ? nothing : html`<a class="mc-btn mc-btn-g" href=${kit.API + '/feed?cat=' + this.catKey} title="Follow this room with a feed reader">RSS</a>`}
        <button class="mc-btn mc-btn-p" type="button" @click=${() => {
          const f = this.parentElement?.querySelector('.board-title') as HTMLElement | null;
          if (f) { f.scrollIntoView({ block: 'center' }); f.focus(); }
        }}>New topic</button></div>
      <p class="board-cat-desc">${cat[2]}${cat[3] ? html`<a href=${cat[4]}>${cat[3]}</a>.` : nothing}</p>
      ${this.payload ? pagerTpl(this.payload.total, this.payload.per, this.payload.page, hrefFor) : nothing}
      <div class="board-topics">
        ${this.err ? html`<p class="comments-status">${this.err}${retryTpl(this, { kit: this.kit, catKey: this.catKey })}</p>`
        : !this.payload ? skelTpl()
        : this.payload.topics.length === 0
          ? html`<p class="comments-status mc-empty">No topics yet</p>`
          : repeat(this.payload.topics, (t: any) => t.id, (t: any) => this.topicRow(t))}
      </div>
      ${this.payload ? pagerTpl(this.payload.total, this.payload.per, this.payload.page, hrefFor) : nothing}
    `;
  }
}
customElements.define('mc-board-cat', McBoardCat);

window.mcViews = window.mcViews || {};
window.mcViews.boardIndex = function (section, kit) {
  const node = document.createElement('mc-board-index') as McBoardIndex;
  node.kit = kit;
  section.appendChild(node);
};
window.mcViews.boardCat = function (section, kit, key) {
  const node = document.createElement('mc-board-cat') as McBoardCat;
  node.kit = kit;
  node.catKey = key;
  section.appendChild(node);
};
