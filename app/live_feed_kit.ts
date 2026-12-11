/* Lazy live-update & social UI engine for Feed, Member Walls, Single Post, Media
   Theater, Community Index/Category live updates, and Community -> Recent
   (loaded on demand via import() so docs/app.js and docs/comments.js stay lean
   on cold open). Strict TypeScript, zero `any`. */

export const SOCIAL_SVG: Record<string, string> = {
  website: 'M3.9 12a4.1 4.1 0 014.1-4.1h3v1.9h-3a2.2 2.2 0 000 4.4h3v1.9h-3A4.1 4.1 0 013.9 12zm5.6 1h5v-2h-5v2zm3.5-5.1h3a4.1 4.1 0 010 8.2h-3v-1.9h3a2.2 2.2 0 000-4.4h-3v-1.9z',
  x: 'M18.9 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.153h7.594l5.243 6.932zm-1.29 19.49h2.039L6.486 3.24H4.298z',
  facebook: 'M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z',
  instagram: 'M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163C8.741 0 8.332.014 7.052.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z',
  tiktok: 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
};

export function ensureSocialStyles(elFn: (tag: string) => HTMLElement): void {
  if (document.getElementById('mc-social-css')) return;
  const s = elFn('style');
  s.id = 'mc-social-css';
  s.textContent = '.profile-socials{display:flex;flex-wrap:wrap;gap:0.5rem;margin:0.5rem 0 0.3rem}'
    + '.profile-social{display:inline-flex;align-items:center;justify-content:center;width:2.3rem;height:2.3rem;border-radius:50%;border:1px solid var(--rule);color:var(--maroon);text-decoration:none;transition:background .12s,border-color .12s}'
    + '.profile-social:hover{background:var(--cream);border-color:var(--maroon)}'
    + '.mc-social-svg{display:block}'
    + '.profile-link-row{margin:0 0 0.55rem}'
    + '.profile-link-plat{display:inline-flex;align-items:center;gap:0.35rem;font-size:0.85rem;color:var(--muted);margin:0 0 0.15rem}'
    + '.profile-link-plat .mc-social-svg{width:1rem;height:1rem}';
  document.head.appendChild(s);
}

export interface WallActionsCtrl {
  el: HTMLElement;
  likeBtn: HTMLButtonElement;
  cmtBtn: HTMLButtonElement;
  shareBtn: HTMLButtonElement;
  cmtSum: HTMLButtonElement;
  bumpComment: (delta: number) => void;
  setComments: (count: number) => void;
}

export interface WallCommentsCtrl {
  wrap: HTMLElement;
  list: HTMLElement;
  postId: number;
  load: () => void;
  isLoaded: () => boolean;
  renderComment: (c: Record<string, unknown>) => HTMLElement;
}

export interface WallPostCtrl {
  post: Record<string, unknown>;
  expand: boolean;
  acts: WallActionsCtrl;
  cs: WallCommentsCtrl;
  close?: () => void;
}

export type WallPostEl = HTMLElement & { __mcWallPost?: WallPostCtrl };
export type WallCommentEl = HTMLElement & { __mcWallComment?: Record<string, unknown> };
export type WallListEl = HTMLElement & {
  __mcWallList?: {
    prepend: (row: Record<string, unknown>, live?: boolean) => void;
    isFeed: boolean;
  };
};

export interface LiveFeedDeps {
  api: string;
  key: () => string;
  myHash: () => string;
  merecatBotHash: string;
  isBlocked: (hash: string) => boolean;
  el: (tag: string, cls?: string | null, text?: string | number | null) => HTMLElement;
  fillBody: (node: HTMLElement, text: unknown, plain?: boolean) => unknown;
  clampBody: (bodyEl: HTMLElement, lines: number) => HTMLElement;
  attachOg: (host: HTMLElement, src: unknown, before?: Node | null) => void;
}

export interface LiveRecentDeps {
  api: string;
  isMuted: (hash: string) => boolean;
  displayName: (hash: string) => string;
  fmtTimeCompact: (epoch: unknown) => string;
  fmtDateTime: (epoch: unknown) => string;
  el: (tag: string, cls?: string | null, text?: string | number | null) => HTMLElement;
}

const inFlightPosts = new Set<number>();
const recentTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
const pillStates = new WeakMap<HTMLElement, { count: number; btn: HTMLButtonElement | null }>();

type LiveWindow = Window & {
  mcHaptic?: { haptic?: (kind: string) => void };
  mcToast?: (msg: string) => void;
};

function clearFeedNewPill(section: HTMLElement): void {
  const st = pillStates.get(section);
  if (!st) return;
  st.count = 0;
  if (st.btn) { st.btn.remove(); st.btn = null; }
}

export function trampolineToTop(sig?: AbortSignal): void {
  const win = typeof window !== 'undefined' ? (window as LiveWindow) : null;
  if (!win) return;
  const startY = win.scrollY || 0;
  if (startY <= 0) return;
  try { win.mcHaptic?.haptic?.('tap'); } catch {}
  const setY = function (y: number): void {
    try { win.scrollTo({ top: y, left: 0, behavior: 'instant' as ScrollBehavior }); } catch { win.scrollTo(0, y); }
  };
  const reduced = typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof win.requestAnimationFrame !== 'function') {
    setY(0);
    return;
  }
  const dur = Math.max(260, Math.min(460, Math.round(180 + startY * 0.08)));
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let cancelled = false;
  const stop = function (): void { cancelled = true; };
  const ac = new AbortController();
  const cleanup = function (): void { ac.abort(); };
  win.addEventListener('wheel', stop, { passive: true, signal: ac.signal });
  win.addEventListener('touchstart', stop, { passive: true, signal: ac.signal });
  if (sig) sig.addEventListener('abort', function () { stop(); cleanup(); }, { once: true });
  const step = function (now: number): void {
    if (cancelled || (sig && sig.aborted)) { cleanup(); return; }
    const p = Math.min(1, Math.max(0, (now - t0) / dur));
    /* Quartic ease-in-out: quick trampoline launch, smooth landing at top. */
    const eased = p < 0.5 ? 8 * p * p * p * p : 1 - Math.pow(-2 * p + 2, 4) / 2;
    setY(Math.round(startY * (1 - eased)));
    if (p < 1) win.requestAnimationFrame(step);
    else cleanup();
  };
  win.requestAnimationFrame(step);
}

function checkFreshFeed(wrap: WallListEl, deps: LiveFeedDeps): Promise<number> {
  if (!wrap.__mcWallList || !deps.key()) return Promise.resolve(0);
  let maxId = 0;
  wrap.querySelectorAll('[id^="post-"]').forEach(function (el) {
    const n = Number(el.id.slice(5)) || 0;
    if (n > maxId) maxId = n;
  });
  return fetch(deps.api + '/wall/feed', jsonPost({ key: deps.key(), cursor: 0 }))
    .then(function (r) { return r.json(); })
    .then(function (d: Record<string, unknown>) {
      if (!d || !d.ok || !Array.isArray(d.posts)) return 0;
      const fresh = (d.posts as Array<Record<string, unknown>>)
        .filter(function (p) {
          return !!p && !!p.id && (maxId === 0 || Number(p.id) > maxId) && !wrap.querySelector('#post-' + p.id);
        })
        .sort(function (a, b) { return Number(a.id) - Number(b.id); });
      fresh.forEach(function (p) {
        wrap.__mcWallList?.prepend(p, false);
        const node = wrap.querySelector('#post-' + p.id);
        if (node) {
          node.classList.add('wall-live-new');
          setTimeout(function () { node.classList.remove('wall-live-new'); }, 2200);
        }
      });
      return fresh.length;
    })
    .catch(function () { return 0; });
}

export function mountFeedEnd(
  section: HTMLElement,
  wrap: HTMLElement,
  sentinel: HTMLElement,
  deps: LiveFeedDeps,
  sig: AbortSignal,
): HTMLElement {
  const existing = wrap.querySelector(':scope > .wall-end') as HTMLElement | null;
  if (existing) return existing;
  const defaultSub = 'Pull up or jump back to the top to check for new posts.';
  const card = deps.el('div', 'mc-card wall-end');
  card.setAttribute('role', 'status');
  card.appendChild(deps.el('div', 'wall-end-t', 'You’re all caught up'));
  const sub = deps.el('p', 'wall-end-s', defaultSub);
  card.appendChild(sub);
  const btn = deps.el('button', 'mc-btn mc-btn-g wall-end-btn', 'Back to top') as HTMLButtonElement;
  btn.type = 'button';
  card.appendChild(btn);
  let launching = false;
  const launch = function (): void {
    if (launching || sig.aborted) return;
    launching = true;
    clearFeedNewPill(section);
    sub.textContent = '';
    const sp = deps.el('span', 'mc-load-in');
    const spin = deps.el('span', 'mc-spin');
    spin.setAttribute('aria-hidden', 'true');
    sp.appendChild(spin);
    sp.appendChild(deps.el('span', null, 'Checking for new posts…'));
    sub.appendChild(sp);
    trampolineToTop(sig);
    void checkFreshFeed(wrap as WallListEl, deps).then(function (added) {
      launching = false;
      if (sig.aborted || !card.isConnected) return;
      sub.textContent = defaultSub;
      if (added > 0 && typeof window !== 'undefined') {
        const toast = (window as LiveWindow).mcToast;
        if (toast) toast(added === 1 ? '1 new post' : added + ' new posts');
      }
    });
  };
  btn.addEventListener('click', launch);
  /* Intentional pull-up-at-bottom trampoline gesture: only arms if the touch
     begins while already resting at the bottom of the feed, so reading or
     reacting to the last post is never interrupted. */
  if (typeof window !== 'undefined') {
    const win = window as LiveWindow;
    let startY = -1;
    let armed = false;
    const atBottom = function (): boolean {
      const doc = document.documentElement;
      const sh = doc ? doc.scrollHeight : 0;
      return sh > 0 && (win.scrollY + win.innerHeight >= sh - 20);
    };
    const resetPull = function (): void {
      startY = -1;
      armed = false;
      card.style.transform = '';
      card.classList.remove('wall-end-armed');
      if (!launching) sub.textContent = defaultSub;
    };
    win.addEventListener('touchstart', function (ev: TouchEvent) {
      if (launching || !card.isConnected || ev.touches.length !== 1 || !atBottom()) { startY = -1; return; }
      const tgt = ev.target as Element | null;
      if (tgt && tgt.closest && tgt.closest('input, textarea, select, button, a, .mc-sheet, .wall-lightbox')) { startY = -1; return; }
      startY = ev.touches[0].clientY;
      armed = false;
    }, { passive: true, signal: sig });
    win.addEventListener('touchmove', function (ev: TouchEvent) {
      if (startY < 0 || !card.isConnected || ev.touches.length !== 1) return;
      const dy = startY - ev.touches[0].clientY;
      if (dy <= 0) {
        if (armed) { armed = false; card.classList.remove('wall-end-armed'); sub.textContent = defaultSub; }
        card.style.transform = '';
        return;
      }
      card.style.transform = 'translateY(-' + Math.min(24, Math.round(dy * 0.22)) + 'px)';
      if (dy >= 72 && !armed) {
        armed = true;
        card.classList.add('wall-end-armed');
        sub.textContent = 'Release to launch to top';
        try { win.mcHaptic?.haptic?.('arm'); } catch {}
      } else if (dy < 72 && armed) {
        armed = false;
        card.classList.remove('wall-end-armed');
        sub.textContent = defaultSub;
      }
    }, { passive: true, signal: sig });
    win.addEventListener('touchend', function () {
      if (startY < 0) return;
      const fire = armed;
      resetPull();
      if (fire) launch();
    }, { passive: true, signal: sig });
    win.addEventListener('touchcancel', resetPull, { passive: true, signal: sig });
  }
  wrap.insertBefore(card, sentinel);
  return card;
}

function jsonPost(b: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) };
}

export function bumpFeedNewPill(
  section: HTMLElement,
  elFn: (tag: string, cls?: string | null, text?: string | number | null) => HTMLElement,
  sig: AbortSignal,
): void {
  let st = pillStates.get(section);
  if (!st) {
    st = { count: 0, btn: null };
    pillStates.set(section, st);
    window.addEventListener('scroll', function () {
      if (st && st.btn && window.scrollY <= 120) clearFeedNewPill(section);
    }, { passive: true, signal: sig });
  }
  st.count += 1;
  if (!st.btn) {
    const btn = elFn('button', 'mc-btn mc-btn-p wall-new-pill') as HTMLButtonElement;
    btn.type = 'button';
    btn.addEventListener('click', function () {
      clearFeedNewPill(section);
      trampolineToTop(sig);
    });
    section.appendChild(btn);
    st.btn = btn;
  }
  st.btn.textContent = st.count === 1 ? '1 new post' : st.count + ' new posts';
}

function appendLiveComment(cs: WallCommentsCtrl, c: Record<string, unknown>, deps: LiveFeedDeps): boolean {
  if (!c || !c.id || cs.list.querySelector('#wc-' + c.id)) return false;
  const ah = typeof c.author_hash === 'string' ? c.author_hash : '';
  if (ah && ah !== deps.myHash() && deps.isBlocked(ah)) return false;
  const cn = cs.renderComment(c);
  cn.classList.add('wall-live-new');
  setTimeout(function () { cn.classList.remove('wall-live-new'); }, 2200);
  cs.list.appendChild(cn);
  return true;
}

function applyCommentSync(cs: WallCommentsCtrl, d: Record<string, unknown> | null, deps: LiveFeedDeps): Record<string, unknown> | null {
  if (!d || !d.ok) return d || null;
  const comments = Array.isArray(d.comments) ? (d.comments as Array<Record<string, unknown>>) : [];
  const keep: Record<string, boolean> = {};
  comments.forEach(function (c) {
    if (!c || !c.id) return;
    keep['wc-' + String(c.id)] = true;
    if (!cs.list.querySelector('#wc-' + c.id)) {
      const ah = typeof c.author_hash === 'string' ? c.author_hash : '';
      if (!(ah && ah !== deps.myHash() && deps.isBlocked(ah))) cs.list.appendChild(cs.renderComment(c));
    }
  });
  cs.list.querySelectorAll('.wall-comment[id^="wc-"]').forEach(function (elNode: Element) {
    if (!keep[elNode.id]) elNode.remove();
  });
  return d;
}

function syncCommentsFromServer(
  cs: WallCommentsCtrl,
  deps: LiveFeedDeps,
  preloaded?: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (!cs.isLoaded()) return Promise.resolve(null);
  if (preloaded) return Promise.resolve(applyCommentSync(cs, preloaded, deps));
  return fetch(deps.api + '/wall/post/get', jsonPost({ key: deps.key(), id: cs.postId }))
    .then(function (r) { return r.json(); })
    .then(function (d: Record<string, unknown>) { return applyCommentSync(cs, d, deps); })
    .catch(function () { return null; });
}

function flashLive(node: HTMLElement): void {
  node.classList.remove('wall-live-new');
  void node.offsetWidth;
  node.classList.add('wall-live-new');
  setTimeout(function () { node.classList.remove('wall-live-new'); }, 2200);
}

function stampEdited(root: ParentNode, elFn: LiveFeedDeps['el']): void {
  const who = root.querySelector(':scope > .comment-head .wall-who');
  if (!who || who.querySelector('.comment-edited')) return;
  who.appendChild(elFn('span', 'comment-edited', ' · edited'));
}

function applyPostEdit(
  postEl: WallPostEl,
  body: string,
  ogUrl: string | null,
  editedAt: number,
  deps: LiveFeedDeps,
  flash: boolean,
): void {
  const ctrl = postEl.__mcWallPost;
  if (!ctrl || postEl.querySelector('.wall-edit-box')) return;
  ctrl.post.body = body;
  ctrl.post.og_url = ogUrl;
  ctrl.post.edited_at = editedAt;
  const root = (postEl.querySelector(':scope > .wall-lb-inner > .wall-lb-rail') as HTMLElement | null) || postEl;
  const head = root.querySelector(':scope > .comment-head');
  let bodyEl = root.querySelector(':scope > .comment-body') as HTMLElement | null;
  root.querySelectorAll(':scope > .wall-seemore, :scope > .comment-more').forEach(function (b) { b.remove(); });
  if (body) {
    if (!bodyEl) {
      bodyEl = deps.el('div', 'comment-body');
      if (head && head.parentNode) head.parentNode.insertBefore(bodyEl, head.nextSibling);
      else root.insertBefore(bodyEl, root.firstChild);
    }
    bodyEl.textContent = '';
    bodyEl.classList.remove('wall-clamp');
    deps.fillBody(bodyEl, body);
    if (!ctrl.expand) {
      const moreBtn = deps.clampBody(bodyEl, ctrl.post.media_key ? 3 : 9);
      if (bodyEl.parentNode) bodyEl.parentNode.insertBefore(moreBtn, bodyEl.nextSibling);
    }
  } else if (bodyEl) {
    bodyEl.remove();
  }
  stampEdited(root, deps.el);
  if (!ctrl.close && ctrl.post.author_hash !== deps.merecatBotHash) {
    deps.attachOg(postEl, ctrl.post, root.querySelector(':scope > .wall-actions'));
  }
  if (flash) flashLive(postEl);
}

function deliverPost(post: Record<string, unknown>, deps: LiveFeedDeps): void {
  const ah = typeof post.author_hash === 'string' ? post.author_hash : '';
  const mine = deps.myHash();
  if (ah && ah !== mine && deps.isBlocked(ah)) return;
  document.querySelectorAll('.wall-list[data-wall-feed], .wall-list[data-wall-author]').forEach(function (node) {
    const wrap = node as WallListEl;
    const ctrl = wrap.__mcWallList;
    if (!ctrl) return;
    if (wrap.hasAttribute('data-wall-feed') || (ah && wrap.dataset.wallAuthor === ah)) {
      ctrl.prepend(post, true);
    }
  });
}

export function handleLiveWall(m: Record<string, unknown>, deps: LiveFeedDeps): void {
  const t = m.t;
  if (t === 'wall-post') {
    const id = Number(m.id) || 0;
    if (!id) return;
    if (m.post && typeof m.post === 'object') {
      deliverPost(m.post as Record<string, unknown>, deps);
      return;
    }
    const targets = document.querySelectorAll('.wall-list[data-wall-feed], .wall-list[data-wall-author]');
    if (!targets.length || inFlightPosts.has(id)) return;
    inFlightPosts.add(id);
    fetch(deps.api + '/wall/post/get', jsonPost({ key: deps.key(), id: id }))
      .then(function (r) { return r.json(); })
      .then(function (d: Record<string, unknown>) {
        if (d && d.ok && d.post && typeof d.post === 'object') {
          deliverPost(d.post as Record<string, unknown>, deps);
        }
      })
      .catch(function () {})
      .finally(function () { inFlightPosts.delete(id); });
    return;
  }
  if (t === 'wall-comment') {
    const postId = Number(m.post) || 0;
    const cid = Number(m.id) || 0;
    if (!postId || !cid) return;
    const commentObj = m.comment && typeof m.comment === 'object' ? (m.comment as Record<string, unknown>) : null;
    if (commentObj) {
      const ah = typeof commentObj.author_hash === 'string' ? commentObj.author_hash : '';
      if (ah && ah !== deps.myHash() && deps.isBlocked(ah)) return;
    }
    document.querySelectorAll('[data-wall-post="' + postId + '"]').forEach(function (node) {
      const ctrl = (node as WallPostEl).__mcWallPost;
      if (!ctrl) return;
      if (ctrl.cs.wrap.querySelector('#wc-' + cid)) return;
      ctrl.acts.bumpComment(1);
      if (ctrl.cs.isLoaded()) {
        if (commentObj) appendLiveComment(ctrl.cs, commentObj, deps);
        else void syncCommentsFromServer(ctrl.cs, deps);
      }
    });
    return;
  }
  if (t === 'wall-edit') {
    const kind = m.kind;
    const id = Number(m.id) || 0;
    if (!id) return;
    const body = typeof m.body === 'string' ? m.body : '';
    const ogUrl = typeof m.og_url === 'string' ? m.og_url : null;
    const editedAt = Number(m.edited_at) || Math.floor(Date.now() / 1000);
    if (kind === 'comment') {
      document.querySelectorAll('#wc-' + id).forEach(function (node) {
        const wcNode = node as WallCommentEl;
        if (wcNode.querySelector('.wall-edit-box')) return;
        const c = wcNode.__mcWallComment;
        if (c) {
          c.body = body;
          c.og_url = ogUrl;
          c.edited_at = editedAt;
        }
        const bodyEl = wcNode.querySelector(':scope > .comment-body') as HTMLElement | null;
        if (bodyEl) {
          bodyEl.textContent = '';
          deps.fillBody(bodyEl, body);
        }
        stampEdited(wcNode, deps.el);
        if (!c || c.author_hash !== deps.merecatBotHash) {
          deps.attachOg(wcNode, c || { body: body, og_url: ogUrl }, wcNode.querySelector(':scope > .wall-comment-actions'));
        }
        flashLive(wcNode);
      });
    } else if (kind === 'post') {
      document.querySelectorAll('[data-wall-post="' + id + '"]').forEach(function (node) {
        applyPostEdit(node as WallPostEl, body, ogUrl, editedAt, deps, true);
      });
    }
    return;
  }
  if (t === 'wall-delete') {
    const kind = m.kind;
    const id = Number(m.id) || 0;
    const postId = Number(m.post) || 0;
    if (kind === 'post' && id) {
      document.querySelectorAll('[data-wall-post="' + id + '"]').forEach(function (node) {
        const postEl = node as WallPostEl;
        const ctrl = postEl.__mcWallPost;
        if (ctrl && ctrl.close) {
          ctrl.close();
          return;
        }
        const single = postEl.closest('[data-wall-single]') as HTMLElement | null;
        if (single) {
          single.textContent = '';
          single.appendChild(deps.el('p', 'comments-status', 'That post is gone.'));
        } else {
          postEl.remove();
        }
      });
    } else if (kind === 'comment' && postId && id) {
      document.querySelectorAll('[data-wall-post="' + postId + '"]').forEach(function (node) {
        const ctrl = (node as WallPostEl).__mcWallPost;
        if (!ctrl) return;
        if (ctrl.cs.isLoaded()) {
          const wcEl = ctrl.cs.wrap.querySelector('#wc-' + id) as HTMLElement | null;
          if (wcEl && !wcEl.getAttribute('data-wall-deleted')) {
            wcEl.remove();
            ctrl.acts.bumpComment(-1);
          }
        } else {
          ctrl.acts.bumpComment(-1);
        }
      });
    }
  }
}

export function handleLiveWallResync(deps: LiveFeedDeps): void {
  const feedWrap = document.querySelector('.wall-list[data-wall-feed]') as WallListEl | null;
  if (feedWrap && feedWrap.__mcWallList && deps.key()) {
    let maxId = 0;
    feedWrap.querySelectorAll('[id^="post-"]').forEach(function (el) {
      const n = Number(el.id.slice(5)) || 0;
      if (n > maxId) maxId = n;
    });
    fetch(deps.api + '/wall/feed', jsonPost({ key: deps.key(), cursor: 0 }))
      .then(function (r) { return r.json(); })
      .then(function (d: Record<string, unknown>) {
        if (!d || !d.ok || !Array.isArray(d.posts)) return;
        const fresh = (d.posts as Array<Record<string, unknown>>)
          .filter(function (p) {
            return !!p && !!p.id && (maxId === 0 || Number(p.id) > maxId) && !feedWrap.querySelector('#post-' + p.id);
          })
          .sort(function (a, b) { return Number(a.id) - Number(b.id); });
        fresh.forEach(function (p) { feedWrap.__mcWallList?.prepend(p, true); });
      })
      .catch(function () {});
    document.querySelectorAll('[data-wall-post]').forEach(function (node) {
      if (node.closest('[data-wall-single]')) return;
      const ctrl = (node as WallPostEl).__mcWallPost;
      if (ctrl && ctrl.cs.isLoaded()) {
        void syncCommentsFromServer(ctrl.cs, deps).then(function (d) {
          if (d && d.ok && Array.isArray(d.comments)) ctrl.acts.setComments(d.comments.length);
        });
      }
    });
  }
  const single = document.querySelector('[data-wall-single]') as HTMLElement | null;
  if (single) {
    const postId = Number(single.getAttribute('data-wall-single')) || 0;
    if (postId > 0) {
      fetch(deps.api + '/wall/post/get', jsonPost({ key: deps.key(), id: postId }))
        .then(function (r) { return r.json(); })
        .then(function (d: Record<string, unknown>) {
          if (!d || !d.ok) {
            single.textContent = '';
            single.appendChild(deps.el('p', 'comments-status', (d && typeof d.error === 'string' && d.error) || 'That post is gone.'));
            return;
          }
          if (!d.post || typeof d.post !== 'object') return;
          const p = d.post as Record<string, unknown>;
          const comments = Array.isArray(d.comments) ? d.comments : [];
          const postEl = single.querySelector('[data-wall-post="' + postId + '"]') as WallPostEl | null;
          if (postEl && postEl.__mcWallPost) {
            const ctrl = postEl.__mcWallPost;
            ctrl.acts.setComments(comments.length);
            const nextBody = typeof p.body === 'string' ? p.body : '';
            const nextOg = typeof p.og_url === 'string' ? p.og_url : null;
            const nextEdited = Number(p.edited_at) || 0;
            if (nextEdited && (nextBody !== String(ctrl.post.body || '') || nextOg !== (ctrl.post.og_url ?? null) || nextEdited !== (Number(ctrl.post.edited_at) || 0))) {
              applyPostEdit(postEl, nextBody, nextOg, nextEdited, deps, false);
            }
            if (ctrl.cs.isLoaded()) void syncCommentsFromServer(ctrl.cs, deps, d);
          }
          document.querySelectorAll('.wall-lightbox[data-wall-post="' + postId + '"]').forEach(function (lb) {
            const ctrl = (lb as WallPostEl).__mcWallPost;
            if (!ctrl) return;
            ctrl.acts.setComments(comments.length);
            if (ctrl.cs.isLoaded()) void syncCommentsFromServer(ctrl.cs, deps, d);
          });
        })
        .catch(function () {});
    }
  }
}

function buildRecentRow(
  opts: { href: string; title: string; subtitle: string; body?: string; ts: unknown; live?: boolean },
  deps: LiveRecentDeps,
): HTMLElement {
  const row = deps.el('a', 'mc-row' + (opts.live ? ' wall-live-new' : '')) as HTMLAnchorElement;
  row.href = opts.href;
  const main = deps.el('div', 'mc-row-main');
  main.appendChild(deps.el('div', 'mc-row-t', opts.title));
  main.appendChild(deps.el('div', 'mc-row-s', opts.subtitle));
  if (opts.body) main.appendChild(deps.el('div', 'mc-row-s', opts.body.slice(0, 160)));
  row.appendChild(main);
  const svs = deps.el('div', 'mc-row-end', deps.fmtTimeCompact(opts.ts));
  svs.title = deps.fmtDateTime(opts.ts);
  row.appendChild(svs);
  if (opts.live) setTimeout(function () { row.classList.remove('wall-live-new'); }, 2200);
  return row;
}

export function renderRecentItems(
  section: HTMLElement | null,
  box: HTMLElement,
  page: number,
  d: Record<string, unknown>,
  deps: LiveRecentDeps,
): void {
  box.textContent = '';
  const items = Array.isArray(d.items) ? (d.items as Array<Record<string, unknown>>) : [];
  if (!items.length) {
    box.appendChild(deps.el('p', 'comments-status', 'Nothing here yet.'));
    return;
  }
  items.forEach(function (it) {
    const ah = typeof it.author_hash === 'string' ? it.author_hash : '';
    const who = (typeof it.nick === 'string' && it.nick) || (ah ? deps.displayName(ah) : 'Anonymous');
    const href = 'community.html?topic=' + String(it.topic_id) + (it.parent_id ? '#comment-' + String(it.id) : '');
    box.appendChild(buildRecentRow({
      href: href,
      title: (typeof it.topic_title === 'string' && it.topic_title) || 'A topic',
      subtitle: who + (it.parent_id ? ' replied' : ' opened the topic'),
      body: typeof it.body === 'string' ? it.body : undefined,
      ts: it.created_at,
    }, deps));
  });
  if (section) {
    const pager = deps.el('p', 'board-pages');
    if (page > 1) {
      const pv = deps.el('a', null, 'Newer') as HTMLAnchorElement;
      pv.href = 'community.html?recent=1&p=' + (page - 1);
      pager.appendChild(pv);
      pager.appendChild(document.createTextNode(' '));
    }
    if (d.more) {
      const nx = deps.el('a', null, 'Older') as HTMLAnchorElement;
      nx.href = 'community.html?recent=1&p=' + (page + 1);
      pager.appendChild(nx);
    }
    if (pager.firstChild) section.appendChild(pager);
  }
}

export function refetchRecent(box: HTMLElement, deps: LiveRecentDeps, sig: AbortSignal): void {
  const prev = recentTimers.get(box);
  if (prev) clearTimeout(prev);
  const t = setTimeout(function () {
    recentTimers.delete(box);
    if (sig.aborted || !box.isConnected) return;
    (window as unknown as { mcStore?: { invalidate: (prefix: string) => void } }).mcStore?.invalidate(deps.api + '/recent');
    fetch(deps.api + '/recent?p=1&cb=' + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (d: Record<string, unknown>) {
        if (sig.aborted || !box.isConnected || !d || !d.ok || !Array.isArray(d.items)) return;
        renderRecentItems(null, box, 1, d, deps);
      })
      .catch(function () {});
  }, 600);
  recentTimers.set(box, t);
  if (!prev) {
    sig.addEventListener('abort', function () {
      const cur = recentTimers.get(box);
      if (cur) { clearTimeout(cur); recentTimers.delete(box); }
    }, { once: true });
  }
}

export function handleLiveRecent(box: HTMLElement, m: Record<string, unknown>, deps: LiveRecentDeps, sig: AbortSignal): void {
  if (!box.isConnected || box.querySelector('.mc-skel')) return;
  const prependRow = function (row: HTMLElement): void {
    const empty = box.querySelector(':scope > .comments-status');
    if (empty) empty.remove();
    box.insertBefore(row, box.firstChild);
    const rows = box.querySelectorAll(':scope > .mc-row');
    for (let i = rows.length - 1; i >= 20; i--) rows[i].remove();
  };
  if (m.t === 'new-topic') {
    const topic = m.topic && typeof m.topic === 'object' ? (m.topic as Record<string, unknown>) : null;
    if (!topic || !topic.id) return;
    const ah = typeof topic.author_hash === 'string' ? topic.author_hash : '';
    if (ah && deps.isMuted(ah)) return;
    const href = 'community.html?topic=' + String(topic.id);
    const top = box.querySelector(':scope > .mc-row') as HTMLAnchorElement | null;
    if (top && top.getAttribute('href') === href) return;
    const who = (typeof topic.nick === 'string' && topic.nick) || (ah ? deps.displayName(ah) : 'Anonymous');
    prependRow(buildRecentRow({
      href: href,
      title: (typeof topic.title === 'string' && topic.title) || 'A topic',
      subtitle: who + ' opened the topic',
      ts: topic.created_at || topic.last,
      live: true,
    }, deps));
    return;
  }
  if (m.t === 'topic-stats') {
    if (m.retracted) {
      refetchRecent(box, deps, sig);
      return;
    }
    const topicId = Number(m.topic_id) || 0;
    const lastId = Number(m.last_id) || 0;
    if (!topicId || !lastId) return;
    const ah = typeof m.author_hash === 'string' ? m.author_hash : '';
    if (ah && deps.isMuted(ah)) return;
    const href = 'community.html?topic=' + topicId + '#comment-' + lastId;
    const top = box.querySelector(':scope > .mc-row') as HTMLAnchorElement | null;
    const topHref = top ? (top.getAttribute('href') || '') : '';
    if (topHref.endsWith('#comment-' + lastId)) return;
    const who = (typeof m.nick === 'string' && m.nick) || (ah ? deps.displayName(ah) : 'Anonymous');
    prependRow(buildRecentRow({
      href: href,
      title: (typeof m.title === 'string' && m.title) || 'A topic',
      subtitle: who + ' replied',
      ts: m.last,
      live: true,
    }, deps));
    return;
  }
  if (m.t === 'moved' || (m.t === 'moderation' && (!m.act || m.act === 'delete'))) {
    refetchRecent(box, deps, sig);
  }
}
