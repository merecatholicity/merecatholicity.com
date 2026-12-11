/* The topic view (interior campaign, Wave B4): <mc-topic>. Renders one
   thread — parent chip, head (state tags), Watch · Save · RSS, the posts
   through the shared renderer (window.mcViews.commentNode), and the pagers —
   reactively over the store; the reply composer, watch control, mentions,
   and draft are the kit's proven machinery mounted in place (Wave C owns the
   composer itself). The scroll-to-comment `find` contract is preserved: a
   bare #comment-N link takes the server's find branch to resolve the page,
   and the target is scrolled into view after paint. An admins-only topic is
   fetched through the keyed door exactly as the old view did — the public
   refusal is indistinguishable from a missing topic, so a keyed reader
   knocks once and the server judges. */

import { LitElement, html, nothing } from 'lit';
import { pagerTpl, retryTpl, skelTpl, goto, mountView} from './util.ts';
import * as Core from '../core.ts';
import { cachedJson, fetchRetry, freshOpts, freshParam, peekJson } from '../transport.ts';

/* A sub-screen's ONE parent chip (desktop; the app bar's Back on phones). */
const upTo = (href: string, label: string) => html`<a class="mc-up" href=${href}>‹ ${label}</a>`;
const COMMUNITY = upTo('community.html', 'Community');

class McTopic extends LitElement {
  static properties = { d: { attribute: false }, err: { attribute: false },
    newAway: { attribute: false }, newLastPage: { attribute: false } };
  declare kit: any;
  declare topicId: number;
  declare d: any;
  declare err: string;
  declare newAway: number;
  declare newLastPage: number;
  declare _onLive?: (ev: any) => void;
  declare _onResync?: () => void;
  declare _painted: string;
  declare _watchMounted: boolean;
  declare _formMounted: boolean;
  constructor() {
    super();
    this.kit = null;
    this.topicId = 0;
    this.d = null;
    this.err = '';
    this.newAway = 0;      // replies pushed live that live on a later page
    this.newLastPage = 0;  // the page to jump to for them
    this._painted = '';
    this._watchMounted = false;
    this._formMounted = false;
  }
  createRenderRoot() { return this; }
  connectedCallback() {
    super.connectedCallback();
    const kit = this.kit;
    const id = this.topicId;
    const qs = new URLSearchParams(location.search);
    const pNum = Math.floor(Number(qs.get('p')) || 0);
    const hashMatch = /^#comment-(\d+)$/.exec(location.hash);
    const extra = pNum ? '&p=' + pNum : (hashMatch ? '&find=' + hashMatch[1] : '');
    /* Seed from what we already hold — this tab's memory, or disk from a
       previous visit — so the FIRST render is the real thing rather than a
       placeholder that is replaced a moment later. The fetch below still runs
       and patches in whatever changed. */
    const seedT = peekJson(kit.API + '/board/topic?id=' + id + extra + freshParam('&'), freshOpts());
    if (seedT && seedT.ok) {
      this.d = seedT;
      if (seedT.topic && seedT.topic.title) document.title = seedT.topic.title + ' | Community';
    }
    cachedJson(kit.API + '/board/topic?id=' + id + extra + freshParam('&'), freshOpts(), 30000)
      .then((d: any) => {
        if (d && !d.ok && kit.state.key) {
          return fetchRetry(kit.API + '/board/admin', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: kit.state.key, id: id, p: pNum || undefined,
              find: hashMatch ? hashMatch[1] : undefined }),
          }, [1000, 3000]).then((r: Response) => r.json());
        }
        return d;
      })
      .then((d: any) => {
        if (!d.ok) throw new Error(d.error || 'failed');
        this.d = d;
        document.title = d.topic.title + ' | Community';
        /* Mark the thread read (deduped in the kit, so paging within it does not
           re-write on every page turn). */
        if (kit.state.key) kit.markThreadRead(d.topic.id);
      })
      .catch((e: any) => { if (!this.d) this.err = e.message || 'failed'; });

    /* Live: watch this thread and merge pushed replies in place (Facebook-style).
       Optional — if the shell/socket is absent the view behaves exactly as before. */
    if (window.mcLive) window.mcLive.board.sub(['topic:' + id]);
    this._onLive = (ev) => this._applyLive(ev.detail);
    this._onResync = () => this._catchUp();
    document.addEventListener('mc-live', this._onLive);
    document.addEventListener('mc-live-resync', this._onResync);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onLive) document.removeEventListener('mc-live', this._onLive);
    if (this._onResync) document.removeEventListener('mc-live-resync', this._onResync);
    if (window.mcLive) window.mcLive.board.leave();
  }
  /* A pushed reply for this topic: append it if it belongs on the shown page and
     is not already here (dedups the poster's own optimistic append + multi-tab). */
  _applyLive(m: {
    t?: string;
    topic_id?: number;
    id?: number;
    to?: string;
    act?: string;
    comment?: { id?: number; author_hash?: string };
    body?: string;
    og_url?: string | null;
    edited_at?: number;
    author_hash?: string;
  }) {
    if (!m || !this.d) return;
    if (String(m.topic_id) !== String(this.topicId) &&
        !((m.t === 'moderation' || m.t === 'moved') && String(m.id) === String(this.topicId))) return;
    const kit = this.kit;
    const d = this.d;
    if (m.t === 'moved') {
      const toCat = typeof m.to === 'string' ? m.to : '';
      if (!toCat) {
        if (!kit.isAdmin()) { this.err = 'No such topic.'; this.d = null; return; }
        this.d = { ...d, cat: 'adminsonly' };
        return;
      }
      this.d = { ...d, cat: toCat };
      return;
    }
    if (m.t === 'new-reply') {
      if (d.topic.locked) return;
      const c = m.comment;
      if (!c || (c.author_hash && c.author_hash !== kit.state.myHash && kit.isMuted(c.author_hash)) || this.querySelector('#comment-' + c.id)) return;   // dedup own/multi-tab & skip muted
      d.total += 1;
      const replyPage = Core.replyPage(d.total, d.per);
      if (replyPage === d.page) {
        /* it belongs on the page in front of the reader — drop it in live */
        d.replies = (d.replies || []).concat([c]);
        this._painted = JSON.stringify([d.page, d.topic, d.replies]);
        const list = this.querySelector('.comments-list');
        if (list) {
          const node = kit.commentNode(c, false, { topicId: this.topicId });
          list.appendChild(node);
          node.classList.add('mc-live-new');
          setTimeout(() => { node.classList.remove('mc-live-new'); }, 2200);
          import('./board_door.ts').then((m) => m.syncTopic(list, d.cat, d.topic?.title || '', d.page || 1), () => {});
        }
        if (kit.state.key) {
          fetch(kit.API + '/board/read', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: kit.state.key, topic: d.topic.id }),
          }).catch(() => {});
        }
      } else if (replyPage > d.page) {
        /* it opened (or filled) a later page — nudge with a pill to jump there */
        this.newAway = (this.newAway || 0) + 1;
        this.newLastPage = replyPage;
      }
      /* the thread grew: refresh the pagers so the new page count shows. The
         comments-list is a static template node with no bindings inside, so a
         re-render leaves the imperatively-appended posts in place. */
      this.requestUpdate();
    } else if (m.t === 'moderation') {
      if (m.act === 'delete') {
        if (String(m.id) === String(this.topicId)) { this.err = 'No such topic.'; this.d = null; }
        else {
          const node = this.querySelector('#comment-' + m.id);
          if (node) node.remove();
          d.replies = (d.replies || []).filter((r: { id?: number }) => String(r.id) !== String(m.id));
          d.total = Math.max(0, (Number(d.total) || 1) - 1);
          this._painted = JSON.stringify([d.page, d.topic, d.replies]);
          this.requestUpdate();
        }
      } else if (m.act === 'lock' || m.act === 'unlock') {
        this.d = { ...d, topic: { ...d.topic, locked: m.act === 'lock' ? 1 : 0 } };
      } else if (m.act === 'readonly' || m.act === 'unreadonly') {
        this.d = { ...d, topic: { ...d.topic, readonly: m.act === 'readonly' ? 1 : 0 } };
      }
      /* sticky/unsticky change nothing visible inside the thread */
    } else if (m.t === 'edited') {
      /* an author edited a post: re-render its body in place if it is on the
         page in front of the reader (else the fresh text loads when they reach
         its page). window.mcRich is the one living body renderer. */
      if (String(m.id) === String(d.topic.id)) {
        d.topic = { ...d.topic, body: m.body, og_url: m.og_url, edited_at: m.edited_at };
      } else {
        d.replies = (d.replies || []).map((r: { id?: number }) => String(r.id) === String(m.id)
          ? { ...r, body: m.body, og_url: m.og_url, edited_at: m.edited_at }
          : r);
      }
      this._painted = JSON.stringify([d.page, d.topic, d.replies]);
      const art = this.querySelector('#comment-' + m.id) as HTMLElement | null;
      if (art && !art.querySelector('.comment-editor')) {
        const bodyEl = art.querySelector('.comment-body');
        if (bodyEl && window.mcRich) {
          bodyEl.textContent = '';
          window.mcRich.fillBody(bodyEl, m.body);
          bodyEl.classList.add('mc-live-new');
          setTimeout(() => { bodyEl.classList.remove('mc-live-new'); }, 2200);
          if (this.kit && this.kit.attachOg && m.author_hash !== this.kit.MERECAT_BOT_HASH) {
            this.kit.attachOg(art, m, art.querySelector(':scope > .comment-sig, :scope > .wall-media, :scope > .wall-media-gone, :scope > .comment-note, :scope > .mc-acts'));
          }
        }
        const head = art.querySelector('.comment-head');
        if (head && !head.querySelector('.comment-edited')) {
          head.insertBefore(kit.el('span', 'comment-edited', 'edited'), head.querySelector('.comment-edit'));
        }
      }
    }
  }
  /* On reconnect (e.g. tab returned from hidden), pull any replies missed while
     away and append the ones not already shown. */
  _catchUp() {
    const kit = this.kit;
    const d = this.d;
    if (!kit || !d) return;
    if (window.mcStore) window.mcStore.invalidate(kit.API + '/board/topic?id=' + this.topicId);
    type TopicPost = Record<string, unknown> & { id?: number; body?: unknown; author_hash?: string; edited_at?: unknown };
    type TopicPayload = { ok?: boolean; error?: string; page?: number; total?: number; cat?: string; topic?: TopicPost; replies?: TopicPost[] };
    fetchRetry(kit.API + '/board/topic?id=' + this.topicId + '&p=' + d.page + freshParam('&'),
      freshOpts(), [1000]).then((r: Response) => r.json()).then((fresh: TopicPayload) => {
      if (fresh && !fresh.ok && kit.state.key && kit.isAdmin()) {
        return fetchRetry(kit.API + '/board/admin', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: kit.state.key, id: this.topicId, p: d.page }),
        }, [1000]).then((r: Response) => r.json());
      }
      return fresh;
    }).then((fresh: TopicPayload) => {
      if (!fresh || !fresh.ok) {
        if (fresh && fresh.error === 'No such topic.') { this.err = 'No such topic.'; this.d = null; }
        return;
      }
      if (fresh.page !== d.page) return;
      const list = this.querySelector('.comments-list');
      if (!list) return;
      const oldTopic: TopicPost | undefined = d.topic;
      const oldReplies: TopicPost[] = d.replies || [];
      const freshReplies: TopicPost[] = fresh.replies || [];
      const freshIds = new Set(freshReplies.map((c) => String(c.id)));
      list.querySelectorAll(':scope > [id^="comment-"]').forEach((node) => {
        const cid = node.id.slice('comment-'.length);
        if (d.page === 1 && cid === String(d.topic.id)) return;
        if (!freshIds.has(cid)) node.remove();
      });
      const prevById: Record<string, TopicPost> = {};
      if (oldTopic && oldTopic.id != null) prevById[String(oldTopic.id)] = oldTopic;
      oldReplies.forEach((r) => { if (r && r.id != null) prevById[String(r.id)] = r; });
      const syncPost = (post: TopicPost) => {
        const pid = String(post.id);
        const prev = prevById[pid];
        const art = this.querySelector('#comment-' + pid) as HTMLElement | null;
        if (!art || art.querySelector('.comment-editor')) return;
        if (prev && post.edited_at !== prev.edited_at) {
          const bodyEl = art.querySelector('.comment-body');
          if (bodyEl && window.mcRich) {
            bodyEl.textContent = '';
            window.mcRich.fillBody(bodyEl, post.body);
            if (kit.attachOg && post.author_hash !== kit.MERECAT_BOT_HASH) {
              kit.attachOg(art, post, art.querySelector(':scope > .comment-sig, :scope > .wall-media, :scope > .wall-media-gone, :scope > .comment-note, :scope > .mc-acts'));
            }
          }
          const head = art.querySelector('.comment-head');
          if (head && post.edited_at && !head.querySelector('.comment-edited')) {
            head.insertBefore(kit.el('span', 'comment-edited', 'edited'), head.querySelector('.comment-edit'));
          }
        }
      };
      if (d.page === 1 && fresh.topic) syncPost(fresh.topic);
      let added = false;
      freshReplies.forEach((c) => {
        if (!this.querySelector('#comment-' + c.id)) {
          list.appendChild(kit.commentNode(c, false, { topicId: this.topicId }));
          added = true;
        } else {
          syncPost(c);
        }
      });
      this.d = { ...d, topic: fresh.topic, cat: fresh.cat, total: fresh.total, replies: fresh.replies };
      this._painted = JSON.stringify([d.page, fresh.topic, fresh.replies]);
      if (added) import('./board_door.ts').then((m) => m.syncTopic(list, String(fresh.cat || d.cat), String((fresh.topic && fresh.topic.title) || ''), d.page || 1), () => {});
      this.requestUpdate();   // pages/topic state may have changed while we were away
    }).catch(() => {});
  }
  updated() {
    if (!this.d) return;
    /* A Lit update can still be queued when the shell swaps <main> out from
       under this element — soft navigation is instant now, so the race is
       real rather than theoretical. A detached component has no parent to
       mount its composer into (that read threw here), and its work is
       obsolete anyway: the reader is already looking at the next view. */
    if (!this.isConnected || !this.parentElement) return;
    const kit = this.kit;
    const d = this.d;
    const id = this.topicId;
    const section = this.parentElement;
    /* the comment list: topic head on page 1, then replies — rebuilt whenever
       [page, topic, replies] changes (e.g. fresh cachedJson replacing stale
       peekJson), unless the reader is editing or focusing inside the list */
    const list = this.querySelector('.comments-list') as HTMLElement | null;
    const snap = JSON.stringify([d.page, d.topic, d.replies]);
    if (list && snap !== this._painted) {
      const busy = !!this._painted && !!(list.querySelector('.comment-editor')
        || (document.activeElement && list.contains(document.activeElement)));
      if (!busy) {
        this._painted = snap;
        list.textContent = '';
        if (d.page === 1) list.appendChild(kit.commentNode(d.topic, false, { topicId: id }));
        (d.replies || []).forEach((c: any) => list.appendChild(kit.commentNode(c, false, { topicId: id })));
        /* the viewer's own reactions ride a keyed read after the cached payload */
        if (kit.reactLoadMine) kit.reactLoadMine('post', (d.page === 1 ? [d.topic.id] : []).concat((d.replies || []).map((c: any) => c.id)));
        if (!document.activeElement || document.activeElement === document.body) this.scrollToHash();
        kit.annotateMeta('board:' + d.cat);
        import('./board_door.ts').then((m) => m.syncTopic(list, d.cat, d.topic?.title || '', d.page || 1), () => {});
      }
    }
    /* the watch toggle (kit machinery) + the save-for-later toggle */
    const watchSlot = this.querySelector('.mc-watch-slot');
    if (watchSlot && kit.state.key && (!this._watchMounted || !watchSlot.firstChild)) {
      this._watchMounted = true;
      watchSlot.textContent = '';
      watchSlot.appendChild(kit.watchToggle(d.topic.id));
      if (kit.bookmarkToggle) {
        const sv = kit.el('a', 'mc-btn mc-btn-g', 'Save') as HTMLAnchorElement;
        sv.href = '#';
        sv.title = 'Save this topic to your saved posts';
        let on = false;
        sv.addEventListener('click', (e: Event) => {
          e.preventDefault();
          on = !on;
          sv.textContent = on ? 'Saved' : 'Save';
          kit.bookmarkToggle('topic', d.topic.id, on).then((r: any) => {
            if (!r || !r.ok) { on = !on; sv.textContent = on ? 'Saved' : 'Save'; }
          });
        });
        watchSlot.appendChild(sv);
      }
    }
    /* Locked closes the thread to everyone; read-only closes it to non-admins
       only (admins fall through to the composer, as on the classic path). */
    if (d.topic.locked || (d.topic.readonly && !kit.isAdmin())) {
      if (this._formMounted) {
        const oldForm = section.querySelector('.comment-form');
        if (oldForm) oldForm.remove();
        this._formMounted = false;
      }
      return;
    }
    if (this._formMounted && section.querySelector('.comment-form')) return;
    this._formMounted = true;
    /* the reply composer (Wave C machinery) mounts into `section` via the kit,
       exactly as the board-cat view mounts its new-topic form */
    kit.buildBoardForm(false, 'Reply');
    kit.boardButtons('Reply', () => {
      const curSection = this.parentElement || section;
      const ta = curSection.querySelector('.comment-form .comment-text') as any;
      const body = ta.value.replace(/\s+$/, '');
      const status = curSection.querySelector('.form-status') as HTMLElement;
      if (!body.trim()) { if (ta.mcPreview) ta.mcPreview.off(); ta.focus(); return; }
      kit.boardPost({ topic: id, body }, (d2: any) => {
        ta.value = '';
        if (ta.mcDraftDone) ta.mcDraftDone();
        if (ta.mcPreview) ta.mcPreview.off();
        if (d2.status === 'pending') { status.textContent = 'Held for review. It will appear once approved.'; return; }
        const liveD = this.d || d;
        const curList = (this.querySelector('.comments-list') as HTMLElement | null) || list;
        const replyPage = Core.replyPage(liveD.total + 1, liveD.per);
        if (replyPage === liveD.page && curList) {
          /* dedup: the live broadcast of our own reply may have already added it */
          let node: any = curList.querySelector('#comment-' + d2.comment.id);
          if (!node) {
            liveD.total += 1;
            liveD.replies = (liveD.replies || []).concat([d2.comment]);
            this._painted = JSON.stringify([liveD.page, liveD.topic, liveD.replies]);
            node = kit.commentNode(d2.comment, false, { topicId: id });
            curList.appendChild(node);
          }
          status.textContent = 'Posted.';
          node.scrollIntoView();
        } else {
          goto('community.html?topic=' + id + '&p=' + replyPage + '#comment-' + d2.comment.id);
        }
      });
    });
    kit.armBoardForm();
    kit.attachMentions(section.querySelector('.comment-form .comment-text'));
    kit.attachDraft(section.querySelector('.comment-form .comment-text'), 'reply:' + id);
  }
  scrollToHash() {
    if (!/^#comment-\d+$/.test(location.hash)) return;
    const t = document.getElementById(location.hash.slice(1));
    if (t) t.scrollIntoView();
  }
  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.err) {
      return html`${COMMUNITY}
        <p class="comments-status">${this.err === 'No such topic.'
          ? 'No such topic. It may have been removed.'
          : html`The topic could not be loaded.${retryTpl(this, { kit: this.kit, topicId: this.topicId })}`}</p>`;
    }
    if (!this.d) {
      return html`${COMMUNITY}
        ${skelTpl()}`;
    }
    const d = this.d;
    const cat = kit.catByKey(d.cat);
    const href = (i: number) => 'community.html?topic=' + this.topicId + '&p=' + i;
    return html`
      ${upTo('community.html?cat=' + d.cat, cat[1])}
      <h2 class="board-topic-head">${d.topic.title}${[d.topic.sticky && 'Pinned', d.topic.locked && 'Locked', d.topic.readonly && 'Read only']
        .map((w) => w ? html`<span class="mc-tag">${w}</span>` : nothing)}</h2>
      <div class="mc-head">${kit.state.key ? html`<span class="mc-watch-slot"></span>` : nothing}${d.cat === 'adminsonly' ? nothing
        : html`<a class="mc-btn mc-btn-g" href=${kit.API + '/feed?topic=' + d.topic.id} title="Follow this topic with a feed reader">RSS</a>`}</div>
      ${this.newAway ? html`<a class="mc-live-pill" href=${href(this.newLastPage)}>↓ ${this.newAway} new repl${this.newAway === 1 ? 'y' : 'ies'} — go to page ${this.newLastPage}</a>` : nothing}
      ${pagerTpl(d.total, d.per, d.page, href)}
      <div class="comments-list"></div>
      ${pagerTpl(d.total, d.per, d.page, href)}
      ${d.topic.locked ? html`<p class="comments-status">This topic is locked. No new replies.</p>` : nothing}
      ${!d.topic.locked && d.topic.readonly && !kit.isAdmin() ? html`<p class="comments-status">This is a read-only topic. Only the site can post here.</p>` : nothing}
    `;
  }
}
customElements.define('mc-topic', McTopic);

class McSearch extends LitElement {
  static properties = { d: { attribute: false }, count: { attribute: false } };
  declare kit: any;
  declare d: any;
  declare count: string;
  declare q: string;
  declare cat0: string;
  declare author0: string;
  declare sort0: string;
  declare page: number;
  constructor() {
    super();
    this.kit = null;
    this.d = null;
    this.count = '';
  }
  createRenderRoot() { return this; }
  connectedCallback() {
    super.connectedCallback();
    const kit = this.kit;
    document.title = 'Search | Community';
    if (!(kit.state.key && kit.state.myHash)) { this.count = 'gate'; return; }
    const qs = new URLSearchParams(location.search);
    this.q = qs.get('q') || '';
    this.cat0 = qs.get('cat') || '';
    this.author0 = qs.get('author') || '';
    this.sort0 = qs.get('sort') || '';
    this.page = Math.max(1, Math.floor(Number(qs.get('p')) || 1));
    if (!this.q.trim()) { this.count = 'Type a search above. Put "quotes" around an exact phrase.'; return; }
    this.count = 'Searching...';
    let u = kit.API + '/search?q=' + encodeURIComponent(this.q);
    if (this.cat0) u += '&cat=' + encodeURIComponent(this.cat0);
    if (this.author0) u += '&author=' + encodeURIComponent(this.author0);
    if (this.sort0) u += '&sort=' + encodeURIComponent(this.sort0);
    cachedJson(u + '&p=' + this.page + freshParam('&'), freshOpts(), 30000)
      .then((d: any) => {
        if (!d.ok) throw new Error(d.error || 'failed');
        this.d = d;
        this.count = d.items.length ? (d.total + (d.total === 1 ? ' result.' : ' results.')) : 'Nothing found for that search.';
      })
      .catch(() => { this.count = ''; this.d = { error: true }; });
  }
  firstUpdated() { this.mountForm(); this.mountSelects(); }
  updated() {
    this.mountSnippets();
    this.mountSelects();
    if (this.q && this.q.trim()) {
      import('./board_door.ts').then((m) => m.syncSearch(this.querySelector('[data-ad-search]'), this.q, this.cat0), () => {});
    }
  }
  /* App bottom-sheet pickers over the category + sort selects on phones (desktop
     keeps the native selects). Re-applied each render; mcSelectSheet is
     re-entrant, so a Lit reconcile that drops the button rebuilds it. */
  mountSelects() {
    if (!window.mcSelectSheet) return;
    const cat = this.querySelector('.mc-cat');
    const sort = this.querySelector('.mc-sort');
    if (cat) { cat.setAttribute('aria-label', 'Category'); window.mcSelectSheet(cat); }
    if (sort) { sort.setAttribute('aria-label', 'Sort'); window.mcSelectSheet(sort); }
  }
  mountForm() {
    const kit = this.kit;
    const form = this.querySelector('.board-search') as HTMLFormElement;
    if (!form || (form as any)._armed) return;
    (form as any)._armed = true;
    const authorInput = form.querySelector('.mc-author');
    const picker = kit.attachAuthorPicker(authorInput);
    if (/^[0-9a-f]{64}$/.test(this.author0 || '')) picker.set(this.author0, kit.displayName(this.author0));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      let u = 'community.html?q=' + encodeURIComponent((form.querySelector('.mc-q') as HTMLInputElement).value.trim());
      if ((form.querySelector('.mc-cat') as HTMLSelectElement).value) u += '&cat=' + (form.querySelector('.mc-cat') as HTMLSelectElement).value;
      if (picker.hash()) u += '&author=' + picker.hash();
      if ((form.querySelector('.mc-sort') as HTMLSelectElement).value) u += '&sort=' + (form.querySelector('.mc-sort') as HTMLSelectElement).value;
      goto(u);
    });
  }
  mountSnippets() {
    const kit = this.kit;
    if (!this.d || this.d.error) return;
    this.querySelectorAll('.mc-snip[data-snip]').forEach((slot: any) => {
      if (slot._done) return;
      slot._done = true;
      slot.appendChild(kit.searchSnippet(slot.getAttribute('data-snip')));
    });
  }
  resultRow(it: any) {
    const kit = this.kit;
    /* A blocked member's posts do not surface in search (block unification). */
    if (it.author_hash && kit.isMuted(it.author_hash)) return nothing;
    const who = it.nick || (it.author_hash ? kit.displayName(it.author_hash) : 'Anonymous');
    const ce = kit.catByKey(it.cat);
    return html`<div class="board-topic"><div class="board-topic-left">
      <a class="board-topic-title" href=${'community.html?topic=' + it.topic_id + '#comment-' + it.comment_id}>${it.title || 'a thread'}</a>
      ${it.snip ? html`<div class="mc-snip" data-snip=${it.snip}></div>` : nothing}
      </div><div class="board-stats" title=${kit.fmtDateTime(it.created_at)}>${who + ' · ' + (ce ? ce[1] : it.cat) + ' · ' + kit.fmtTimeCompact(it.created_at)}</div></div>`;
  }
  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.count === 'gate') {
      return html`${COMMUNITY}
        <p class="comments-status">Search is for logged-in members. Create an identity or paste your key above, then search the board.</p>`;
    }
    const href = (i: number) => {
      let u = 'community.html?q=' + encodeURIComponent(this.q);
      if (this.cat0) u += '&cat=' + encodeURIComponent(this.cat0);
      if (this.author0) u += '&author=' + encodeURIComponent(this.author0);
      if (this.sort0) u += '&sort=' + encodeURIComponent(this.sort0);
      return u + '&p=' + i;
    };
    const d = this.d && !this.d.error ? this.d : null;
    /* The two "nothing here" messages become app blank slates on phones (a big
       search glyph + roomy text); every other status (Searching…, "3 results.")
       stays the plain inline line. */
    const status = this.count === 'Nothing found for that search.'
      ? html`<p class="comments-status mc-empty">Nothing found for that search. Try fewer or different words.</p>`
      : this.count === 'Type a search above. Put "quotes" around an exact phrase.'
        ? html`<p class="comments-status mc-empty">Search the board. Put "quotes" around an exact phrase.</p>`
        : this.count === 'Searching...'
          ? html`<p class="comments-status" role="status"><span class="mc-load-in" aria-hidden="true"></span>Searching…</p>`
          : html`<p class="comments-status">${this.count}</p>`;
    return html`
      ${COMMUNITY}
      <h1 class="mc-screen-title">Search</h1>
      <form class="board-search">
        <div class="key-row">
          <input class="key-input mc-q" type="search" .value=${this.q || ''}
            placeholder='Search the board... "quotes" for an exact phrase'>
          <button class="btn btn-send" type="submit">Search</button>
        </div>
        <div class="key-row">
          <select class="board-move mc-cat">
            <option value="">All categories</option>
            ${kit.CATS.filter((c: any) => c[0] !== 'adminsonly').map((c: any) =>
              html`<option value=${c[0]} ?selected=${c[0] === this.cat0}>${c[1]}</option>`)}
          </select>
          <input class="key-input mc-author" type="text" placeholder="@author (optional)">
          <select class="board-move mc-sort">
            <option value="" ?selected=${!this.sort0}>Most relevant</option>
            <option value="new" ?selected=${this.sort0 === 'new'}>Newest first</option>
          </select>
        </div>
      </form>
      ${status}
      <div class="board-topics">
        ${d && d.items && d.items.length ? d.items.map((it: any) => this.resultRow(it)) : nothing}
        ${this.d && this.d.error ? html`<p class="comments-status">Search could not be run.${retryTpl(this, { kit: this.kit })}</p>` : nothing}
      </div>
      ${d && d.items && d.items.length ? pagerTpl(d.total, d.per, d.page, href) : nothing}
      ${this.q && this.q.trim() ? html`<div data-ad-search></div>` : nothing}
    `;
  }
}
customElements.define('mc-search', McSearch);

window.mcViews = window.mcViews || {};
window.mcViews.topic = function (section, kit, id) {
  const n = document.createElement('mc-topic') as McTopic;
  n.kit = kit; n.topicId = id;
  mountView(section, n);
};
window.mcViews.search = function (section, kit) {
  const n = document.createElement('mc-search') as McSearch;
  n.kit = kit;
  mountView(section, n);
};
