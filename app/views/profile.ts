/* The profile and inbox read views (Social UI S3): <mc-profile> and <mc-inbox>.
   Both are lazy Lit shells — <mc-profile> owns the read card (header, presence,
   About, Posts/Forum activity tabs, and the admin slot contract) while delegating
   the write paths (editProfile, wallComposer, wallInfiniteList, postMenu) through
   the kit; <mc-inbox> renders Messenger rows (.mc-list/.mc-row.dm-row) with 48px
   avatars/group collages, live presence/typing, tabular timestamps, .mc-badge
   unread counts, and press-and-hold / ⋯ Delete via the shared surface. */

import { LitElement, html, nothing } from 'lit';
import type { DmThreadsPayload, DmThreadsRow } from '../wire.ts';
import type { FaithProfileView } from '../faith_kit.ts';
import { retryTpl, skelTpl, mountView } from './util.ts';
import { cachedJson, fetchRetry, freshOpts, freshParam, peekJson } from '../transport.ts';

interface ProfileData {
  hash: string;
  nick?: string | null;
  assigned?: string | null;
  handle?: string | null;
  avatar?: string | null;
  bio?: string | null;
  signature?: string | null;
  faith?: string | null;
  faith_detail?: unknown;
  posts?: number | null;
  admin?: boolean | number;
  links?: Record<string, string> | null;
  [k: string]: unknown;
}

interface ForumAuthorItem {
  topic_id: number;
  comment_id: number;
  title?: string;
  snippet?: string;
  cat: string;
  created_at: number;
}

interface ForumAuthorPayload {
  ok: boolean;
  items: ForumAuthorItem[];
  total: number;
  per: number;
  page: number;
}

interface ProfilePresState {
  on: boolean;
  seenAt: number;
}

interface InboxPresState {
  online: Record<string, boolean>;
  seen: Record<string, number>;
  known: Record<string, boolean>;
}

const SHARE_ICON = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a2.5 2.5 0 10-2.4-3.2L9 8.2a2.5 2.5 0 100 4.6l6.6 3.4A2.5 2.5 0 1018 15l-6.6-3.4a2.5 2.5 0 000-1.6L18 6.6A2.5 2.5 0 0018 8z"/></svg>`;

function copyProfileUrl(url: string, onDone: () => void) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(onDone).catch(() => { window.prompt('Copy this link:', url); });
    } else {
      window.prompt('Copy this link:', url);
    }
  } catch {
    window.prompt('Copy this link:', url);
  }
}

class McProfile extends LitElement {
  static properties = {
    profile: { attribute: false },
    err: { attribute: false },
    editing: { attribute: false },
    pres: { attribute: false },
    faithView: { attribute: false },
    tab: { attribute: false },
    socialOn: { attribute: false },
    forum: { attribute: false },
    forumErr: { attribute: false },
    forumLoading: { attribute: false },
    shareMsg: { attribute: false },
    badAv: { attribute: false },
  };
  declare kit: NonNullable<Window['mcKit']>;
  declare hash: string;
  declare profile: ProfileData | null;
  declare err: string;
  declare editing: boolean;
  declare pres: ProfilePresState | null;
  declare faithView: FaithProfileView | null;
  declare tab: 'posts' | 'forum';
  declare socialOn: boolean;
  declare forum: ForumAuthorPayload | null;
  declare forumErr: boolean;
  declare forumLoading: boolean;
  declare shareMsg: string;
  declare badAv: string;
  declare _painted: string;
  declare _wallMounted: string;
  declare _faithKey: string;
  declare _forumLoaded: boolean;
  declare _forumPage: number;
  declare _onPres: ((h: string, on: boolean) => void) | null;
  declare _shareT: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    super();
    this.kit = null as unknown as NonNullable<Window['mcKit']>;
    this.hash = '';
    this.profile = null;
    this.err = '';
    this.editing = false;
    this.pres = null;
    this.faithView = null;
    this.tab = 'posts';
    this.socialOn = true;
    this.forum = null;
    this.forumErr = false;
    this.forumLoading = false;
    this.shareMsg = '';
    this.badAv = '';
    this._painted = '';
    this._wallMounted = '';
    this._faithKey = '';
    this._forumLoaded = false;
    this._forumPage = 1;
    this._onPres = null;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    const kit = this.kit;
    document.title = 'Profile | Mere Catholicity';
    if (!/^[0-9a-f]{64}$/.test(String(this.hash))) { this.err = 'bad'; return; }
    this.socialOn = kit.socialRead ? !!kit.socialRead() : true;
    if (!this.socialOn) {
      this.tab = 'forum';
      this._ensureForum();
    }
    if (kit.socialCfg) {
      kit.socialCfg().then((on: boolean) => {
        if (!this.isConnected) return;
        const next = !!on;
        if (this.socialOn !== next) {
          this.socialOn = next;
          if (!next) {
            this._wallMounted = '';
            this.tab = 'forum';
            this._ensureForum();
          }
          this._syncLiveSub();
        }
      }).catch(() => {});
    }
    /* Seed from what we already hold — this tab's memory, or disk from a
       previous visit — so the FIRST render is the real thing rather than a
       placeholder that is replaced a moment later. The fetch below still runs
       and patches in whatever changed. */
    const seedP = peekJson(kit.API + '/profile?hash=' + this.hash + freshParam('&'), freshOpts()) as { ok?: boolean; profile?: ProfileData } | null;
    if (seedP && seedP.ok && seedP.profile) this.profile = seedP.profile;
    cachedJson(kit.API + '/profile?hash=' + this.hash + freshParam('&'), freshOpts(), 30000)
      .then((d: unknown) => {
        const res = d as { ok?: boolean; error?: string; profile?: ProfileData };
        if (!res.ok) throw new Error(res.error || 'failed');
        if (this.editing) return;
        this.profile = res.profile || null;
        if (this.editable() && kit.syncMyProfile && res.profile) kit.syncMyProfile(res.profile);
      })
      .catch(() => { if (!this.profile) this.err = 'load'; });
    this._startPresence(this.hash);
    this._syncLiveSub();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.kit && this.kit.state && this.kit.state.profilePresence === this._onPres) {
      this.kit.state.profilePresence = null;
    }
    if (this._shareT) clearTimeout(this._shareT);
    if (window.mcLive && window.mcLive.board) window.mcLive.board.leave();
  }

  _syncLiveSub() {
    const kit = this.kit;
    if (!kit || !(window.mcLive && window.mcLive.board)) return;
    const hash = this.hash;
    const hasPres = !!(kit.state.key && hash && hash !== kit.state.myHash && hash !== kit.MERECAT_BOT_HASH && /^[0-9a-f]{64}$/.test(hash));
    if (hasPres) {
      if (this.socialOn) window.mcLive.board.sub(['presence:' + hash, 'feed:global']);
      else window.mcLive.board.sub(['presence:' + hash]);
    } else if (this.socialOn) {
      window.mcLive.board.sub(['feed:global']);
    } else {
      window.mcLive.board.leave();
    }
  }

  /* Online or offline, under another member's name: one keyed read of
     /dm/presence on open, then the live presence:<hash> frames the hub seeds
     and fans. Not for yourself, not for the bot, never without an identity. */
  _startPresence(hash: string) {
    const kit = this.kit;
    if (!kit || !kit.state.key || !hash || hash === kit.state.myHash || hash === kit.MERECAT_BOT_HASH || !/^[0-9a-f]{64}$/.test(String(hash))) return;
    let seenAt = 0;
    let wasOn: boolean | null = null;
    const paint = (on: boolean) => {
      if (wasOn === true && !on) seenAt = Math.floor(Date.now() / 1000);   // went offline before our eyes
      wasOn = on;
      this.pres = { on, seenAt };
    };
    const onPres = (h: string, on: boolean) => { if (h === hash && this.isConnected) paint(!!on); };
    this._onPres = onPres;
    kit.state.profilePresence = onPres;
    fetch(kit.API + '/dm/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: kit.state.key, hashes: [hash] }),
    })
      .then((r) => r.json())
      .then((d: { ok?: boolean; online?: string[]; seen?: Record<string, number> }) => {
        if (!(d && d.ok && Array.isArray(d.online)) || !this.isConnected) return;
        seenAt = Number((d.seen && d.seen[hash]) || 0);   // absent for a member who hides their presence
        paint(d.online.indexOf(hash) !== -1);
      })
      .catch(() => { /* no line, no harm */ });
  }

  editable() {
    const kit = this.kit;
    return !!kit.state.key && this.hash === kit.state.myHash;
  }

  _shareUrl(p: ProfileData): string {
    return location.origin + (p.handle ? ('/@' + p.handle) : ('/' + this.kit.profileHref(p.hash)));
  }

  _announceCopied() {
    this.shareMsg = 'Link copied';
    if (window.mcToast) window.mcToast('Link copied');
    if (this._shareT) clearTimeout(this._shareT);
    this._shareT = setTimeout(() => { this.shareMsg = ''; }, 2500);
  }

  _loadFaith(p: ProfileData) {
    const pf: [string, unknown] = this.kit.profileFaith ? this.kit.profileFaith(p) : [(p.faith || ''), p.faith_detail || null];
    const [faithCode, faithDetail] = pf;
    const fk = JSON.stringify([faithCode, faithDetail]);
    if (fk === this._faithKey) return;
    this._faithKey = fk;
    if (!faithCode && !faithDetail) { this.faithView = null; return; }
    if (!this.kit.faithProfileView) return;
    this.kit.faithProfileView(faithCode, faithDetail).then((fv: FaithProfileView) => {
      if (!this.isConnected || this._faithKey !== fk) return;
      this.faithView = fv;
    }).catch(() => {});
  }

  _openEdit() {
    const p = this.profile;
    if (!p) return;
    const editHost = this.querySelector('.profile-edit') as HTMLElement | null;
    const readHost = this.querySelector('.profile-read') as HTMLElement | null;
    if (!editHost) return;
    this.editing = true;
    editHost.hidden = false;
    if (readHost) readHost.hidden = true;
    this.kit.editProfile(editHost, p, (p2: ProfileData | null) => {
      this.editing = false;
      editHost.textContent = '';
      editHost.hidden = true;
      if (readHost) readHost.hidden = false;
      if (p2) this.profile = p2;
      this.requestUpdate();
    });
  }

  _selectTab(t: 'posts' | 'forum') {
    this.tab = t;
    if (t === 'forum') this._ensureForum();
  }

  _ensureForum() {
    if (this._forumLoaded) return;
    this._forumLoaded = true;
    this._loadForum(1);
  }

  _loadForum(page: number) {
    const kit = this.kit;
    this._forumPage = page;
    this.forumLoading = true;
    this.forumErr = false;
    fetchRetry(kit.API + '/board/author?hash=' + this.hash + '&p=' + page + freshParam('&'), freshOpts(), [1000, 3000])
      .then((r) => r.json())
      .then((d: ForumAuthorPayload) => {
        if (!d || !d.ok) throw new Error('failed');
        this.forum = d;
        this.forumLoading = false;
      })
      .catch(() => {
        this.forumErr = true;
        this.forumLoading = false;
      });
  }

  updated() {
    if (!this.profile) return;
    const snap = JSON.stringify(this.profile);
    const card = this.querySelector('.profile');
    if (!card) return;
    if (snap !== this._painted) {
      if (this._painted && (this.editing || card.querySelector('.profile-admin-edit input') || (document.activeElement && card.contains(document.activeElement)))) return;
      this._painted = snap;
      const p = this.profile;
      const editable = this.editable();
      document.title = !editable && (p.nick || p.assigned)
        ? (p.nick || p.assigned) + ' | Profile | Mere Catholicity'
        : 'Profile | Mere Catholicity';
      this._loadFaith(p);
      this._mountAdmin();
    }
    this._mountSocials();
    this._mountMore();
    this._mountWall();
  }

  _mountAdmin() {
    const kit = this.kit;
    if (this.editable() || !kit.isAdmin()) return;
    const slot = this.querySelector('.profile-admin') as HTMLElement | null;
    if (!slot) return;
    if (slot.querySelector('.profile-admin-edit input') || (document.activeElement && slot.contains(document.activeElement))) return;
    kit.annotateProfileMeta(this.hash, slot);
    const oldEdit = slot.querySelector('.profile-admin-edit');
    if (oldEdit) oldEdit.remove();
    kit.adminProfileEditor(slot, this.hash, this.profile || {});
  }

  _mountSocials() {
    const kit = this.kit;
    const p = this.profile;
    const host = this.querySelector('.profile-socials') as HTMLElement | null;
    if (!host || !p || !p.links || typeof p.links !== 'object') return;
    const key = JSON.stringify(p.links);
    if (host.dataset.sk === key && host.firstChild) return;
    host.dataset.sk = key;
    host.textContent = '';
    const order: string[] = kit.SOCIAL_ORDER || [];
    const labels: Record<string, string> = kit.SOCIAL_LABEL || {};
    order.forEach((plat) => {
      const url = p.links && p.links[plat];
      if (!url || typeof url !== 'string') return;
      const a = kit.el('a', 'profile-social') as HTMLAnchorElement;
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener nofollow noreferrer';
      a.title = labels[plat] || plat;
      a.setAttribute('aria-label', labels[plat] || plat);
      a.appendChild(kit.mcSocialIcon(plat));
      host.appendChild(a);
    });
  }

  _mountMore() {
    const kit = this.kit;
    const p = this.profile;
    if (!p || this.editable()) return;
    const host = this.querySelector('.profile-more-host') as HTMLElement | null;
    if (!host) return;
    const isMem = !!kit.isMember();
    const blocked = !!kit.isBlocked(p.hash);
    const mk = String(p.hash) + ':' + String(p.handle || '') + ':' + (blocked ? '1' : '0') + ':' + (isMem ? '1' : '0');
    if (host.dataset.mk === mk && host.firstChild) return;
    host.dataset.mk = mk;
    host.textContent = '';
    const items: HTMLElement[] = [];
    const copyBtn = kit.el('a', null, 'Copy link') as HTMLAnchorElement;
    copyBtn.href = '#';
    copyBtn.addEventListener('click', (e: Event) => {
      e.preventDefault();
      copyProfileUrl(this._shareUrl(p), () => this._announceCopied());
    });
    items.push(copyBtn);
    if (isMem && p.hash !== kit.state.myHash && p.hash !== kit.MERECAT_BOT_HASH) {
      const blk = kit.el('a', null, blocked ? 'Unblock' : 'Block') as HTMLAnchorElement;
      blk.href = '#';
      blk.addEventListener('click', (e: Event) => {
        e.preventDefault();
        if (kit.isBlocked(p.hash)) {
          kit.setBlock(p.hash, false, () => this.requestUpdate());
        } else {
          kit.appConfirm(kit.BLOCK_CONFIRM, { okLabel: 'Block', danger: true }, (ok: boolean) => {
            if (ok) kit.setBlock(p.hash, true, () => this.requestUpdate());
          });
        }
      });
      items.push(blk);
    }
    const menu = kit.postMenu({ items }) as HTMLElement;
    const btn = menu.querySelector('button.comment-menu');
    if (btn) btn.classList.add('mc-btn', 'mc-btn-i');
    host.appendChild(menu);
  }

  _mountWall() {
    const kit = this.kit;
    const p = this.profile;
    if (!kit || !p || !this.socialOn || this.editing) return;
    if (!kit.isMember()) return;
    const editable = this.editable();
    if (!editable && p.hash !== kit.state.myHash && kit.isBlocked(p.hash)) return;
    const host = this.querySelector('.profile-wall-host') as HTMLElement | null;
    if (!host) return;
    const wk = String(p.hash) + ':' + (editable ? '1' : '0');
    if (this._wallMounted === wk && host.firstChild) return;
    this._wallMounted = wk;
    host.textContent = '';
    const wrap = kit.wallInfiniteList((cursor: unknown) =>
      fetch(kit.API + '/wall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: kit.state.key, hash: p.hash, cursor }),
      }).then((r) => r.json()),
    ) as { wrap: HTMLElement; prepend?: (row: unknown, live?: boolean) => void };
    wrap.wrap.setAttribute('data-wall-author', String(p.hash));
    if (editable) {
      host.appendChild(kit.wallComposer('post', {}, (row: unknown) => {
        if (row) {
          if (wrap.prepend) wrap.prepend(row);
          else wrap.wrap.insertBefore(kit.wallPostNode(row), wrap.wrap.firstChild);
        }
      }));
    }
    host.appendChild(wrap.wrap);
  }

  _forumPagerTpl(d: ForumAuthorPayload) {
    const items = window.mcCore ? window.mcCore.pagerItems(d.total, d.per, d.page) : [];
    if (!items.length) return nothing;
    return html`<p class="board-pages">${items.map((it) =>
      it.gap ? html`<span class="board-gap">…</span>`
        : it.active ? html`<span class="board-page-cur">${it.n}</span>`
        : html`<a href="#p-${it.n}" @click=${(e: Event) => { e.preventDefault(); this._loadForum(it.n); window.scrollTo(0, 0); }}>${it.n}</a>`)}</p>`;
  }

  _forumTpl() {
    const kit = this.kit;
    if (this.forumLoading) return skelTpl('short');
    if (this.forumErr) {
      return html`<div class="mc-empty"><p class="comments-status">Forum activity could not be loaded</p><button type="button" class="mc-btn mc-btn-g" @click=${() => this._loadForum(this._forumPage)}>Try again</button></div>`;
    }
    if (!this.forum) return nothing;
    const d = this.forum;
    if (!d.items.length) {
      return html`<p class="comments-status mc-empty">${this._forumPage > 1 ? 'No more posts' : 'No forum posts yet'}</p>`;
    }
    return html`
      <div class="mc-list">
        ${d.items.map((it) => {
          const ce = kit.catByKey(it.cat) as [string, string] | null;
          return html`<a class="mc-row" href=${'community.html?topic=' + it.topic_id + '#comment-' + it.comment_id}>
            <div class="mc-row-main">
              <div class="mc-row-t">${it.title || 'a thread'}</div>
              ${it.snippet ? html`<div class="mc-row-s">${it.snippet}</div>` : nothing}
            </div>
            <div class="mc-row-end" title=${kit.fmtDateTime(it.created_at)}>
              <span>${ce ? ce[1] : it.cat}</span>
              <span>${kit.fmtTimeCompact(it.created_at)}</span>
            </div>
          </a>`;
        })}
      </div>
      ${this._forumPagerTpl(d)}`;
  }

  _renderRead(p: ProfileData, editable: boolean) {
    const kit = this.kit;
    /* A blocked member's profile is closed to you — no card, no wall, no posts;
       just the honest line and the way back (the block unification). */
    if (!editable && p.hash !== kit.state.myHash && kit.isBlocked(p.hash)) {
      return html`<div class="mc-card mc-empty">
        <p class="comments-status">You have blocked this member. Their profile and posts are hidden from you.</p>
        <button type="button" class="mc-btn mc-btn-s" @click=${() => kit.setBlock(p.hash, false, () => this.requestUpdate())}>Unblock</button>
      </div>`;
    }

    const name = String(p.nick || p.assigned || '');
    const initial = (name.charAt(0) || '?').toUpperCase();
    const avatarSrc = p.avatar ? kit.API + '/avatar?hash=' + p.hash + '&v=' + encodeURIComponent(p.avatar) : '';
    const zoom = () => { if (avatarSrc) kit.openImage(avatarSrc, 'avatar-' + String(p.hash || '').slice(0, 8) + '.jpg'); };

    const subParts: string[] = [];
    if (p.handle) subParts.push('@' + p.handle);
    if (p.nick && p.assigned) subParts.push(String(p.assigned));
    const subLine = subParts.join(' · ');

    const pf: [string, unknown] = kit.profileFaith ? kit.profileFaith(p) : [(p.faith || ''), p.faith_detail || null];
    const [faithCode] = pf;
    const faithHeadline = (this.faithView && this.faithView.headline) || (faithCode && window.mcCore && window.mcCore.faithLabel(faithCode)) || '';
    const faithSubline = (this.faithView && this.faithView.subline) || '';
    const faithNote = (this.faithView && this.faithView.note) || '';
    const rank = p.posts != null && window.mcCore ? window.mcCore.rankLine(Number(p.posts) || 0) : '';

    const socialOrder: string[] = kit.SOCIAL_ORDER || [];
    const hasLinks = !!(p.links && typeof p.links === 'object' && socialOrder.some((plat) => p.links && typeof p.links[plat] === 'string' && p.links[plat]));
    const hasAbout = !!(p.bio || p.signature || hasLinks);

    const canMessage = !editable && !!kit.isMember() && p.hash !== kit.state.myHash && p.hash !== kit.MERECAT_BOT_HASH;

    return html`
      <div class="mc-card mc-phead">
        <div class="profile-head">
          ${avatarSrc && this.badAv !== avatarSrc
            ? html`<div class="profile-avatar mc-av profile-avatar-zoom" role="button" tabindex="0" title="View picture" aria-label="View the profile picture full size"
                @click=${zoom}
                @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zoom(); } }}><img src=${avatarSrc} alt="" width="96" height="96" @error=${() => { this.badAv = avatarSrc; }}></div>`
            : html`<div class="profile-avatar mc-av mc-av-ph" aria-hidden="true">${initial}</div>`}
          <div class="profile-names">
            <div class="profile-name">${name}${p.admin ? html` <span class="mc-tag">Admin</span>` : nothing}</div>
            ${subLine ? html`<div class="profile-assigned">${subLine}</div>` : nothing}
            ${faithHeadline ? html`<div class="profile-faith">${faithHeadline}${!faithSubline && faithNote ? html` · <span class="profile-faith-note">${faithNote}</span>` : nothing}</div>` : nothing}
            ${faithSubline ? html`<div class="profile-faith">${faithSubline}${faithNote ? html` · <span class="profile-faith-note">${faithNote}</span>` : nothing}</div>` : nothing}
            ${!faithHeadline && !faithSubline && faithNote ? html`<div class="profile-faith"><span class="profile-faith-note">${faithNote}</span></div>` : nothing}
            ${rank ? html`<div class="profile-faith profile-rank">${rank}</div>` : nothing}
            ${this.pres ? html`<div class="profile-presence profile-assigned dm-row-pres"><span class=${'dm-row-dot' + (this.pres.on ? ' on' : '')}></span>${this.pres.on ? 'Online' : (this.pres.seenAt ? 'Last seen ' + kit.dmSeenLabel(this.pres.seenAt) : 'Offline')}</div>` : nothing}
          </div>
        </div>
        <div class="mc-head profile-acts">
          ${editable
            ? html`<button type="button" class="mc-btn mc-btn-s" @click=${this._openEdit}>Edit profile</button>
                <button type="button" class="mc-btn mc-btn-i" aria-label="Share profile" title="Share profile" @click=${() => copyProfileUrl(this._shareUrl(p), () => this._announceCopied())}>${SHARE_ICON}</button>`
            : html`${canMessage ? html`<button type="button" class="mc-btn mc-btn-p" @click=${() => kit.go('messages.html?dm=' + p.hash)}>Message</button>` : nothing}
                <span class="profile-more-host"></span>`}
          <span class="mc-screen-title" aria-live="polite">${this.shareMsg}</span>
        </div>
      </div>

      ${(hasAbout || !editable) ? html`<div class="mc-card profile-about">
        <h2 class="mc-row-t">About</h2>
        ${p.bio ? html`<p class="profile-bio">${p.bio}</p>` : (!hasAbout && !editable ? html`<p class="profile-bio profile-empty">No bio yet</p>` : nothing)}
        ${p.signature ? html`<div class="comment-sig">${p.signature}</div>` : nothing}
        ${hasLinks ? html`<div class="profile-socials"></div>` : nothing}
      </div>` : nothing}

      ${this.socialOn ? html`
        <div class="mc-seg" role="tablist">
          <button type="button" role="tab" aria-selected=${this.tab === 'posts' ? 'true' : 'false'} @click=${() => this._selectTab('posts')}>Posts</button>
          <button type="button" role="tab" aria-selected=${this.tab === 'forum' ? 'true' : 'false'} @click=${() => this._selectTab('forum')}>Forum activity</button>
        </div>
        <div class="profile-wall-panel" ?hidden=${this.tab !== 'posts'}><div class="profile-wall-host"></div></div>
        <div class="profile-posts" ?hidden=${this.tab !== 'forum'}>${this._forumTpl()}</div>
      ` : html`<div class="profile-posts">${this._forumTpl()}</div>`}
    `;
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.err === 'bad') return html`<p class="comments-status mc-empty">No such profile</p>`;
    if (this.err === 'load') return html`<p class="comments-status mc-empty">The profile could not be loaded${retryTpl(this, { kit: this.kit, hash: this.hash })}</p>`;
    if (!this.profile) return skelTpl('card');
    const editable = this.editable();
    const showAdmin = !editable && !!kit.isAdmin();
    return html`${editable ? html`<div class="ts-slot"></div>` : nothing}<div class="profile">
      <div class="profile-read" ?hidden=${this.editing}>${this._renderRead(this.profile, editable)}</div>
      ${editable ? html`<div class="profile-edit" ?hidden=${!this.editing}></div>` : nothing}
      ${showAdmin ? html`<div class="profile-admin"></div>` : nothing}
    </div>`;
  }
}
customElements.define('mc-profile', McProfile);

type DmRowEl = HTMLElement & { __mcThread?: DmThreadsRow };

class McInbox extends LitElement {
  static properties = { d: { attribute: false }, err: { attribute: false }, pres: { attribute: false }, typing: { attribute: false }, loadingMore: { attribute: false } };
  declare kit: NonNullable<Window['mcKit']>;
  declare d: DmThreadsPayload | null;
  declare err: string;
  declare pres: InboxPresState | null;
  declare typing: Record<string, string>;
  declare loadingMore: boolean;
  declare _page: number;
  declare _io: IntersectionObserver | null;
  declare _typingT: Record<string, ReturnType<typeof setTimeout>>;
  declare _onLive: (ev: Event) => void;
  declare _onResync?: () => void;

  constructor() {
    super();
    this.kit = null as unknown as NonNullable<Window['mcKit']>;
    this.d = null;
    this.err = '';
    this.pres = null;
    this.typing = {};
    this.loadingMore = false;
    this._page = 1;
    this._io = null;
    this._typingT = {};
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    document.title = 'Inbox | Mere Catholicity';
    if (!this.kit.state.key) { this.err = 'gate'; return; }
    this.load();
    /* Live: a DM pushed over the private user scope bumps its thread to the top
       and rings the count, so the inbox stays current while it is open. */
    this._onLive = (ev: Event) => {
      const det = (ev as CustomEvent).detail as Record<string, unknown> | null;
      if (!det) return;
      const kind = String(det.kind || '');
      if (det.t === 'dm' || det.t === 'dm-members' || (det.t === 'dm-sync' && (kind === 'send' || kind === 'members' || kind === 'clear'))) {
        this.load();
      } else if (det.t === 'dm-name' || (det.t === 'dm-sync' && kind === 'name')) {
        if (this.d && det.thread_id) {
          const tid = Number(det.thread_id);
          const nm = det.name ? String(det.name) : null;
          this.d = {
            ...this.d,
            threads: this.d.threads.map((t) => Number(t.thread_id || t.id) === tid ? { ...t, name: nm } : t),
          };
        }
      } else if (det.t === 'dm-sync' && kind === 'read') {
        if (this.d && det.thread_id) {
          const tid = Number(det.thread_id);
          const hit = this.d.threads.find((t) => Number(t.thread_id || t.id) === tid);
          if (hit) {
            const cleared = Number(hit.unread) || 0;
            const unread_total = Math.max(0, (Number(this.d.unread_total) || 0) - cleared);
            this.d = {
              ...this.d,
              unread_total,
              threads: this.d.threads.map((t) => Number(t.thread_id || t.id) === tid ? { ...t, unread: 0 } : t),
            };
            this.kit.dmCacheSet(unread_total);
          }
        }
      } else if (det.t === 'typing' && det.from) this._typing(String(det.from), det.state !== 'stop', Number(det.thread) || 0);
    };
    this._onResync = () => this.load();
    document.addEventListener('mc-live', this._onLive);
    document.addEventListener('mc-live-resync', this._onResync);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._onLive) document.removeEventListener('mc-live', this._onLive);
    if (this._onResync) document.removeEventListener('mc-live-resync', this._onResync);
    if (this._io) { this._io.disconnect(); this._io = null; }
    Object.keys(this._typingT).forEach((h) => clearTimeout(this._typingT[h]));
    if (window.mcLive && window.mcLive.board) window.mcLive.board.leave();
  }

  _typing(h: string, on: boolean, thread?: number) {
    const k = thread ? 't' + thread : h;
    clearTimeout(this._typingT[k]);
    const t = Object.assign({}, this.typing);
    if (on) { t[k] = h; this._typingT[k] = setTimeout(() => this._typing(h, false, thread), 6000); } else delete t[k];
    this.typing = t;
  }

  _rowLabel(t: DmThreadsRow): string {
    if (Number(t.kind) === 1) {
      if (t.name) return String(t.name);
      const names = (t.members || []).map((m) => m.nick || m.assigned || this.kit.displayName(m.hash));
      return names.length ? names.join(', ') : 'Group';
    }
    return this.kit.dmLabel(t.other_hash, t.nick);
  }

  _rowHref(t: DmThreadsRow): string { return t.thread_id ? 'messages.html?t=' + t.thread_id : 'messages.html?dm=' + t.other_hash; }

  _rowKey(t: DmThreadsRow): string { return t.thread_id ? 't' + t.thread_id : String(t.other_hash || t.id); }

  _avatarTpl(t: DmThreadsRow) {
    const kit = this.kit;
    if (Number(t.kind) === 1) {
      const pick = (t.members || []).slice(0, 3);
      if (!pick.length) {
        const ch = (this._rowLabel(t).charAt(0) || 'G').toUpperCase();
        return html`<span class="mc-av mc-av-ph" aria-hidden="true">${ch}</span>`;
      }
      return html`<span class=${'mc-av dm-col dm-col-' + pick.length} aria-hidden="true">${pick.map((m) =>
        m.avatar
          ? html`<img src=${kit.API + '/avatar?hash=' + m.hash + '&v=' + encodeURIComponent(m.avatar)} alt="" loading="lazy">`
          : html`<span class="dm-col-ph">${String(m.nick || m.assigned || '?').charAt(0).toUpperCase()}</span>`)}</span>`;
    }
    if (t.avatar && t.other_hash) {
      return html`<img class="mc-av" src=${kit.API + '/avatar?hash=' + t.other_hash + '&v=' + encodeURIComponent(t.avatar)} alt="" width="48" height="48" loading="lazy">`;
    }
    const ch = String(t.nick || t.assigned || (t.other_hash ? kit.displayName(t.other_hash) : '') || '?').charAt(0).toUpperCase();
    return html`<span class="mc-av mc-av-ph" aria-hidden="true">${ch}</span>`;
  }

  _groupTpl(t: DmThreadsRow) {
    const typist = this.typing && this.typing['t' + (t.thread_id || t.id)];
    if (typist) {
      const row = (t.members || []).find((m) => m.hash === typist);
      const who = row ? (row.nick || row.assigned || this.kit.displayName(typist)) : this.kit.displayName(typist);
      return html`<div class="mc-row-s dm-row-pres"><span class="dm-row-dot on"></span><span class="dm-sub-typing">${who} is typing…</span></div>`;
    }
    const n = Number(t.member_count) || ((t.members || []).length + 1);
    return html`<div class="mc-row-s dm-row-pres">${n} members</div>`;
  }

  load() {
    const kit = this.kit;
    fetchRetry(kit.API + '/dm/threads', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: kit.state.key, p: 1 }),
    }, [1000, 3000]).then((r: Response) => r.json()).then((d: DmThreadsPayload & { error?: string }) => {
      if (!d.ok) throw new Error(d.error || 'failed');
      kit.dmCacheSet(d.unread_total);
      if (this.d && this._page > 1 && this.d.threads.length > d.threads.length) {
        const seen = new Set(d.threads.map((t) => this._rowKey(t)));
        const tail = this.d.threads.filter((t) => !seen.has(this._rowKey(t)));
        this.d = { ...d, threads: d.threads.concat(tail) };
      } else {
        this._page = 1;
        this.d = d;
      }
      this._presence(this.d.threads.map((t: DmThreadsRow) => t.other_hash).filter((h): h is string => !!h));
    }).catch(() => { if (!this.d) this.err = 'load'; });
  }

  loadMore() {
    const kit = this.kit;
    if (this.loadingMore || !this.d || this.d.threads.length >= this.d.total) return;
    this.loadingMore = true;
    const nextPage = this._page + 1;
    fetchRetry(kit.API + '/dm/threads', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: kit.state.key, p: nextPage }),
    }, [1000, 2500]).then((r: Response) => r.json()).then((d: DmThreadsPayload & { error?: string }) => {
      this.loadingMore = false;
      if (!d || !d.ok || !this.d) return;
      kit.dmCacheSet(d.unread_total);
      const seen = new Set(this.d.threads.map((t) => this._rowKey(t)));
      const extra = (d.threads || []).filter((t) => !seen.has(this._rowKey(t)));
      this._page = nextPage;
      const merged = this.d.threads.concat(extra);
      this.d = { ...this.d, total: extra.length ? d.total : merged.length, unread_total: d.unread_total, threads: merged };
      if (extra.length) {
        const extraHashes = extra.map((t) => t.other_hash).filter((h): h is string => !!h);
        if (extraHashes.length) this._presence(merged.map((t) => t.other_hash).filter((h): h is string => !!h));
      }
    }).catch(() => { this.loadingMore = false; });
  }

  _presence(hashes: string[]) {
    const kit = this.kit;
    if (!hashes.length) { this.pres = null; return; }
    kit.state.inboxPresence = (h: string, on: boolean) => {
      if (!this.pres || !(h in this.pres.known)) return;
      const online = Object.assign({}, this.pres.online);
      const seen = Object.assign({}, this.pres.seen);
      const wasOn = !!online[h];
      if (on) online[h] = true; else { delete online[h]; if (wasOn) seen[h] = Math.floor(Date.now() / 1000); }
      this.pres = { online, seen, known: this.pres.known };
    };
    fetch(kit.API + '/dm/presence', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: kit.state.key, hashes }) })
      .then((r: Response) => r.json())
      .then((pd: { ok?: boolean; online?: string[]; seen?: Record<string, number> }) => {
        if (!(pd && pd.ok && Array.isArray(pd.online))) return;
        const online: Record<string, boolean> = {};
        pd.online.forEach((h: string) => { online[h] = true; });
        const known: Record<string, boolean> = {};
        hashes.forEach((h) => { known[h] = true; });
        this.pres = { online, seen: Object.assign({}, pd.seen || {}), known };
      })
      .catch(() => { /* no line, no harm */ });
    if (window.mcLive && window.mcLive.board) window.mcLive.board.sub(hashes.slice(0, 5).map((h: string) => 'presence:' + h));
  }

  _presTpl(h: string) {
    if (this.typing && this.typing[h]) return html`<div class="mc-row-s dm-row-pres"><span class="dm-row-dot on"></span><span class="dm-sub-typing">typing…</span></div>`;
    const p = this.pres;
    if (!p || !p.known[h]) return nothing;
    if (p.online[h]) return html`<div class="mc-row-s dm-row-pres"><span class="dm-row-dot on"></span>Online</div>`;
    const s = Number(p.seen[h] || 0);
    return html`<div class="mc-row-s dm-row-pres"><span class="dm-row-dot"></span>${s ? 'Last seen ' + this.kit.dmSeenLabel(s) : 'Offline'}</div>`;
  }

  updated() {
    const kit = this.kit;
    if (!kit || !kit.state.key) return;
    const host = this.querySelector('.mc-dmsearch');
    if (host && !host.firstChild) host.appendChild(kit.dmSearchBox());
    if (!this.d || !this.d.threads.length) return;
    const rows = this.querySelectorAll('.dm-row');
    this.d.threads.forEach((t, idx) => {
      const row = rows[idx] as DmRowEl | undefined;
      if (!row) return;
      row.__mcThread = t;
      const more = row.querySelector('.dm-row-more') as HTMLElement | null;
      if (!more || more.firstChild) return;
      const delItem = kit.el('a', 'trust-toggle', 'Delete') as HTMLAnchorElement;
      delItem.href = '#';
      delItem.addEventListener('click', (e: Event) => {
        if (row.__mcThread) this.del(e, row.__mcThread, row);
      });
      const menu = kit.postMenu({ items: [delItem], hold: row }) as HTMLElement;
      const btn = menu.querySelector('button.comment-menu');
      if (btn) btn.classList.add('mc-btn', 'mc-btn-i');
      more.appendChild(menu);
    });
    const sent = this.querySelector('.dm-inbox-more');
    if (sent && this.d.threads.length < this.d.total && typeof IntersectionObserver === 'function') {
      if (!this._io) {
        this._io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) this.loadMore();
        }, { rootMargin: '240px 0px' });
      }
      this._io.disconnect();
      this._io.observe(sent);
    } else if (this._io) {
      this._io.disconnect();
    }
  }

  del(e: Event, t: DmThreadsRow, row: HTMLElement) {
    e.preventDefault();
    const kit = this.kit;
    const target = t && t.thread_id ? { thread_id: t.thread_id } : { with: t && t.other_hash };
    const go = (ok: boolean) => {
      if (!ok) return;
      fetch(kit.API + '/dm/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ key: kit.state.key }, target)),
      }).then((r) => r.json()).then((d2: { ok?: boolean }) => {
        if (d2.ok) {
          if (this.d) {
            const removedUnread = Number(t.unread) || 0;
            const nextUnread = Math.max(0, (Number(this.d.unread_total) || 0) - removedUnread);
            this.d = {
              ...this.d,
              total: Math.max(0, (Number(this.d.total) || 1) - 1),
              unread_total: nextUnread,
              threads: this.d.threads.filter((x) => x !== t),
            };
            kit.dmCacheSet(nextUnread);
          } else {
            row.remove();
            try { localStorage.removeItem('mc-dm-unread'); } catch {}
            kit.dmUnreadCheck();
          }
        }
      }).catch(() => {});
    };
    const msg = 'Delete this conversation? It is cleared from your inbox; the other members keep their copies until they delete it too.';
    if (window.mcConfirm) window.mcConfirm(msg, { okLabel: 'Delete', danger: true }).then(go);
    else go(confirm(msg));
  }

  _dmNav(e: Event) {
    if ((e.target as HTMLElement).closest('a, button, select, input, label, .comment-menu-wrap')) return;
    if (window.getSelection && String(window.getSelection()).length) return;
    const a = (e.currentTarget as HTMLElement).querySelector('.mc-row-t');
    if (a) (a as HTMLElement).click();
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.err === 'gate') return html`<p class="comments-status mc-empty">Messages need an identity. Create one on the board front page.</p>`;
    if (this.err === 'load') return html`<div class="mc-dmsearch"></div><p class="comments-status mc-empty">The inbox could not be loaded${retryTpl(this, { kit: this.kit })}</p>`;
    if (!this.d) return html`<div class="mc-dmsearch"></div>${skelTpl()}`;
    const d = this.d;
    const hasMore = d.threads.length < d.total;
    return html`
      <div class="mc-dmsearch"></div>
      ${!d.threads.length
        ? html`<div class="mc-empty"><p class="comments-status mc-row-t">No messages yet</p><p class="mc-row-s">Find a member above, or press Message on any post</p></div>`
        : html`<div class="mc-list">
            ${d.threads.map((t) => html`<div class=${'mc-row dm-row mc-cardnav' + (t.unread ? ' dm-row-unread' : '')} data-dm-key=${this._rowKey(t)} @click=${this._dmNav}>
              <div class="mc-row-lead">${this._avatarTpl(t)}</div>
              <div class="mc-row-main">
                <a class=${'mc-row-t dm-t' + (t.unread ? ' dm-unread' : '')} href=${this._rowHref(t)}>${t.unread ? html`<span class="mc-dot" aria-hidden="true"></span>` : nothing}${this._rowLabel(t)}</a>
                ${Number(t.kind) === 1 ? this._groupTpl(t) : this._presTpl(t.other_hash || '')}
              </div>
              <div class="mc-row-end">
                <span class="dm-row-time" title=${kit.fmtDateTime(t.last_at)}>${kit.fmtTimeCompact(t.last_at)}</span>
                ${t.unread ? html`<span class="mc-badge">${t.unread}</span>` : nothing}
              </div>
              <span class="dm-row-more"></span>
            </div>`)}
          </div>`}
      ${hasMore ? html`<div class="dm-inbox-more">${this.loadingMore ? html`<p class="mc-load-in"><span class="mc-spin" aria-hidden="true"></span><span>Loading more…</span></p>` : nothing}</div>` : nothing}`;
  }
}
customElements.define('mc-inbox', McInbox);

window.mcViews = window.mcViews || {};
window.mcViews.profile = function (section, kit, hash) {
  const n = document.createElement('mc-profile') as McProfile; n.kit = kit; n.hash = hash; mountView(section, n);
};
window.mcViews.inbox = function (section, kit) {
  const n = document.createElement('mc-inbox') as McInbox; n.kit = kit; mountView(section, n);
};
