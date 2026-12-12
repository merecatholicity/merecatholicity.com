/* The app shell: soft navigation for the whole site — THE DEFAULT since
   Phase 1a (2026-07-30); ?app=0 is the standing opt-out latch, ?app=1 the
   way back in.

   Intercepts same-origin page links, fetches the target document, swaps the
   content region in place, and pushes history — no white flash, the nav and
   theme and the audio dock persisting untouched above it. Books and papers
   stay the same server-rendered documents they always were; this only
   changes how they ARRIVE. Anything doubtful — modified clicks, downloads,
   PDFs, cross-origin, oversized volumes, the away interstitial or a page
   marked data-noshell — falls back to an ordinary full navigation: the
   shell is an enhancement, never a cage.

   Every per-page script is a BOOT: the shell tears the old page's client
   down (mcCommentsTeardown aborts pollers and live ask streams — safe by
   the merecat disconnect contract: the question is stored, partials flush,
   re-entering resumes), swaps content, loads any script the new page needs
   that is not yet present, and boots the ones that are. Booting is exactly
   what a hard load always did, so behavior cannot drift.

   Content region: the page's <main> when both sides have one (the
   normalized skeleton), else every body sibling after the nav block's
   <script src=nav.js> — minus the shell's own fixtures. The permalink
   contract rides mcDeeplink.run()/reveal() after each swap.

   Free-tier law: this file talks to GitHub Pages only — it never touches
   /api/* and adds no polling. A small in-memory cache makes back/forward
   instant at zero requests. */

import { LitElement, html } from 'lit';
import * as store from './store.ts';
import * as api from './api.ts';
import * as transport from './transport.ts';
import * as core from './core.ts';
import { installWireCheck } from './wirecheck.ts';
import { installLive } from './live.ts';
import { installCall } from './call.ts';
import { installPtr } from './ptr.ts';
import { installHaptic } from './haptic.ts';
import { installBadges } from './badges.ts';
import { installLazyViews, holdSection } from './lazyviews.ts';
import { installChrome } from './appchrome.ts';
import { installPushHeal, pushOwnerTag, broadcastLogout, AUTH_CHANNEL } from './push.ts';
import './richtext.js';
import './views/post.js';
import './views/board.js';

/* Four of the six view modules load on demand (2026-09-18).

   The shell is on EVERY page, including the 10,583 corpus pages where a reader
   of Augustine never opens the board, a profile, the directory or the admin
   console — and Lighthouse measured 57 of app.js's 80 KiB unused on the home
   page. Deferring admin, topic, member and profile takes 38,561 B (8,672
   gzipped, ~10% of the shell) out of what every page must fetch and parse.

   board.ts and post.ts stay EAGER, each for its own reason. board.ts is
   community.html's first paint, and that page already has the worst LCP on the
   site (4.7 s) — putting a round-trip in front of it would buy bytes with the
   one number we least want to move. post.ts exports `commentNode`, which
   client/board.ts calls for its RETURN VALUE synchronously; it cannot answer
   with a promise.

   The mechanism, each entry a stub that fetches its module and then calls it,
   is app/lazyviews.ts, with the hold that lets a late mount land only for the
   route that asked for it (2026-11-04). */
const LAZY_VIEWS: Record<string, () => Promise<unknown>> = {
  admin: () => import('./views/admin.ts'),
  topic: () => import('./views/topic.ts'),
  search: () => import('./views/topic.ts'),
  users: () => import('./views/member.ts'),
  notifications: () => import('./views/member.ts'),
  profile: () => import('./views/profile.ts'),
  inbox: () => import('./views/profile.ts'),
};
window.mcViews = window.mcViews || {};
installLazyViews(window.mcViews, LAZY_VIEWS, document);
/* The same hold for the classic client's own lazy road (`lazyView` in
   client/comments.ts), which bundles separately and so cannot import it. */
window.mcHoldSection = function (section) { return holdSection(section, document); };

/* Shell-owned window seams (only referenced here among the typed files;
   declared locally to keep them off the shared globals.d.ts). */
declare global {
  interface Window {
    __mcShell?: boolean;
    __mcShellReady?: boolean;
    mcAudioDock?: { audio: HTMLAudioElement; claim: (ctx: any) => void; release: () => void };
  }
}

/* The API store rides the shell (window bridge until the interiors port):
   in-memory TTL + in-flight dedup for the views' reads, invalidated by
   writes and identity changes. See app/store.js. */
window.mcStore = { ...store };

/* The PureScript domain kernel — the app/core.js barrel over the compiled
   purescript/output/. docs/comments.js (the classic client) reads it
   unconditionally — its boot waits for this bundle; the Lit views import
   app/core.js directly. Importing it above is what inlines compiled PureScript
   into docs/app.js (the bundle route). See CLAUDE.md. */
window.mcCore = core;
/* every /api answer's lists are checked before a view reads them (Domain.Wire) */
installWireCheck(window);
try {
  var earlyId = (localStorage.getItem('mc-comment-key') && localStorage.getItem('mc-my-id')) || '';
  if (/^[0-9a-f]{64}$/.test(earlyId)) store.hydrate(earlyId);
} catch {}

/* The read transport (app/transport.js): fetchRetry, the fresh-bypass pair and
   the two store-backed reads. It rides the shell for the classic client, which
   bundles separately and must not import app/store.js a second time (P1,
   2026-09-17 — the module's own header says why). */
window.mcTransport = transport;

/* The headless-API client SDK (app/api.js) rides the shell too — the single
   documented seam (comments-worker/API.md) new features call. Its transport is
   now imported, not handed over: the only thing still wired from outside is the
   identity key, and it is wired as a LAZY GETTER, so the eight-second poll that
   used to wait for window.mcKit to appear is gone (P1, 2026-09-17). The getter
   reads the classic boot's state until P1's identity slice moves it. */
window.mcPushOwnerTag = pushOwnerTag;
window.mcBroadcastLogout = broadcastLogout;

window.mcApi = api as unknown as NonNullable<typeof window.mcApi>;
api.configure({ key: () => {
  let stored = '';
  try { stored = localStorage.getItem('mc-comment-key') || ''; } catch { stored = ''; }
  if (!stored) return '';
  const mem = window.mcKit?.state?.key;
  return mem && mem === stored ? mem : stored;
} });

export function handleCrossTabLogout(win: Window = window): void {
  try { store.forget(); } catch {}
  try { win.mcLive?.member?.disable?.(); } catch {}
  try { win.mcBadges?.set('dm', 0); win.mcBadges?.set('notif', 0); } catch {}
  try { win.mcSheet?.close?.(); } catch {}
  try { if (win.mcKit && typeof win.mcKit.purgeAuth === 'function') win.mcKit.purgeAuth(); } catch {}
  if (/\/(admin|inbox|messages|profile|merecat|merecat-ai)\.html$/i.test(win.location?.pathname || '')) {
    win.location.replace('index.html');
  }
}

const wAuth = window as unknown as { __mcAuthWatch?: boolean };
if (!wAuth.__mcAuthWatch) {
  wAuth.__mcAuthWatch = true;
  window.addEventListener('storage', (e: StorageEvent) => {
    if ((e.key === 'mc-comment-key' && !e.newValue) || (e.key === null && !localStorage.getItem('mc-comment-key'))) {
      handleCrossTabLogout(window);
    } else if (e.key === 'mc-comment-key' && e.newValue && e.newValue !== e.oldValue) {
      try { store.forget(); } catch {}
      if (window.mcCommentsTeardown) window.mcCommentsTeardown();
      if (window.mcCommentsBoot) window.mcCommentsBoot();
    }
  });
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const authCh = new BroadcastChannel(AUTH_CHANNEL);
      authCh.addEventListener('message', (ev) => {
        if (ev?.data && ev.data.type === 'logout') handleCrossTabLogout(window);
      });
    } catch {}
  }
}

/* A thin top progress bar while a page is on its way. Light DOM so
   style.css and the theme own it. */
class McProgress extends LitElement {
  static properties = { active: { type: Boolean } };
  declare active: boolean;
  constructor() { super(); this.active = false; }
  createRenderRoot() { return this; }
  render() {
    return html`<div class="mc-progress-bar${this.active ? ' on' : ''}"></div>`;
  }
}
customElements.define('mc-progress', McProgress);

/* The persistent audio dock: ONE Audio element owned here, claimed by the
   Bible reader while its page stands, surfacing as a corner mini-player
   when the reader page is swapped away mid-listen — the sound never stops
   with the page. */
const dockAudio = new Audio();
dockAudio.preload = 'none';

/* Continuous ("keep reading") play: when on, a finished chapter auto-advances to
   the next. Default ON. Shared (via localStorage) between this dock and the Bible
   reader's own player, so the one toggle governs both. */
function continuousOn(): boolean {
  try { return localStorage.getItem('mc-audio-continuous') !== '0'; } catch (e) { return true; }
}

/* The dock is a FULL mini-player. The reader hands it a context (the whole
   book table + audio base + reader page + current position), so once the
   reader page is swapped away the dock can still step chapters, auto-advance,
   label itself, and link back to the exact chapter in the reader — all on its
   own. It sits in a fixed corner (not draggable), with a continuous-play toggle
   that keeps reading into the next chapter when a file ends. */
class McAudioDock extends LitElement {
  static properties = {
    label: { type: String }, playing: { type: Boolean }, shown: { type: Boolean },
    href: { type: String }, canStep: { type: Boolean }, cont: { state: true },
  };
  declare label: string;
  declare playing: boolean;
  declare shown: boolean;
  declare href: string;
  declare canStep: boolean;
  declare cont: boolean;
  declare claimed: boolean;
  declare ctx: any;
  constructor() {
    super();
    this.label = ''; this.playing = false; this.shown = false;
    this.href = ''; this.canStep = false; this.claimed = false;
    this.ctx = null;    // { books:[{slug,name,chapters}], audioBase, page, reader, b, c }
    this.cont = continuousOn();   // keep-reading toggle, shared with the reader
    dockAudio.addEventListener('play', () => this.sync());
    dockAudio.addEventListener('pause', () => this.sync());
    dockAudio.addEventListener('ended', () => this.onEnded());
  }
  toggleCont() {
    const next = !continuousOn();
    try { localStorage.setItem('mc-audio-continuous', next ? '1' : '0'); } catch (e) { /* blocked */ }
    this.cont = next;
  }
  createRenderRoot() { return this; }
  sync() {
    this.playing = !dockAudio.paused;
    /* show when the reader is gone and there is sound (playing, or paused with
       a chapter still loaded so it can be resumed). The ✕ is the way to dismiss. */
    this.shown = !this.claimed && (this.playing || (!!dockAudio.src && !!this.ctx));
    var c = this.ctx;
    this.canStep = !!(c && c.books && c.books.length);
    if (c && c.books && c.books[c.b]) {
      var bk = c.books[c.b];
      this.label = '♪ ' + (c.reader ? c.reader + ' — ' : '') + bk.name + ' ' + c.c;
      this.href = (c.page || 'kjv.html') + '#' + bk.slug + '-' + c.c;
    }
  }
  /* the reader calls this on every chapter it opens */
  claim(ctx: any) {
    if (ctx && typeof ctx === 'object') this.ctx = Object.assign(this.ctx || {}, ctx);
    this.claimed = true;
    this.sync();
  }
  release() { this.claimed = false; this.sync(); }
  toggle() { if (dockAudio.paused) dockAudio.play().catch(() => {}); else dockAudio.pause(); }
  dismiss() {
    dockAudio.pause();
    try { dockAudio.removeAttribute('src'); dockAudio.load(); } catch (e) { /* fine */ }
    this.shown = false;
  }
  skip(d: number) {
    try { dockAudio.currentTime = Math.max(0, Math.min(dockAudio.duration || Infinity, (dockAudio.currentTime || 0) + d)); } catch (e) { /* not seekable yet */ }
  }
  /* step chapters, crossing book boundaries, entirely from ctx (no reader needed) */
  step(dir: number) {
    var c = this.ctx;
    if (!c || !c.books || !c.books.length) return;
    var b = c.b, ch = (c.c || 1) + dir;
    if (ch < 1) { if (b > 0) { b -= 1; ch = c.books[b].chapters; } else return; }
    else if (ch > c.books[b].chapters) { if (b < c.books.length - 1) { b += 1; ch = 1; } else return; }
    c.b = b; c.c = ch;
    dockAudio.src = c.audioBase + '/' + c.books[b].slug + '/' + ch + '.mp3';
    dockAudio.play().catch(() => {});
    this.sync();
  }
  onEnded() {
    /* auto-advance only when the reader is gone (it advances when present) AND
       continuous play is on; otherwise just settle the controls. */
    if (!this.claimed && this.ctx && this.ctx.books && continuousOn()) this.step(1);
    else this.sync();
  }
  render() {
    if (!this.shown) return html``;
    return html`<div class="mc-dock">
      <button type="button" class="mc-dock-btn" @click=${() => this.step(-1)} ?disabled=${!this.canStep}
        title="Previous chapter" aria-label="Previous chapter">⏮</button>
      <button type="button" class="mc-dock-btn" @click=${() => this.skip(-10)}
        title="Back 10 seconds" aria-label="Back 10 seconds">«10</button>
      <button type="button" class="mc-dock-play" @click=${() => this.toggle()}
        title="Play / pause" aria-label="Play / pause">${this.playing ? '❙❙' : '▶'}</button>
      <button type="button" class="mc-dock-btn" @click=${() => this.skip(10)}
        title="Forward 10 seconds" aria-label="Forward 10 seconds">10»</button>
      <button type="button" class="mc-dock-btn" @click=${() => this.step(1)} ?disabled=${!this.canStep}
        title="Next chapter" aria-label="Next chapter">⏭</button>
      <button type="button" class=${'mc-dock-btn mc-dock-cont' + (this.cont ? ' on' : '')} @click=${() => this.toggleCont()}
        title=${this.cont ? 'Continuous play is on — keep reading into the next chapter' : 'Continuous play is off — stop at the end of this chapter'}
        aria-label="Continuous play" aria-pressed=${this.cont ? 'true' : 'false'}>🔁</button>
      <a class="mc-dock-label" href=${this.href || '#'} title="Open this chapter in the reader">${this.label}</a>
      <button type="button" class="mc-dock-x" @click=${() => this.dismiss()}
        title="Stop listening" aria-label="Stop listening">×</button>
    </div>`;
  }
}
customElements.define('mc-audio-dock', McAudioDock);

(function () {
  'use strict';
  if (window.__mcShell) return;   // one shell per page lifetime
  window.__mcShell = true;
  /* The ?app=0 latch now means "no soft navigation, no dock, no SW" — the
     MODULES (store, richtext, views) always stand, so there is exactly one
     living render path either way. */
  var latchOff = false;
  try { latchOff = localStorage.getItem('mc-app') === '0'; } catch (e) { latchOff = false; }

  var SIZE_CAP = 2000000;         // volumes past ~2 MB take the ordinary road
  var cache = new Map();          // pathname -> html text
  /* 12, not 8: the six tab destinations plus a handful of content pages — a
     round-robin power user must never evict their own loop mid-lap. */
  var CACHE_MAX = 12;

  var style = document.createElement('style');
  style.id = 'mc-app-css';
  style.textContent =
    '.mc-progress-bar{position:fixed;top:env(safe-area-inset-top,0px);left:0;height:2px;width:0;' +
    'background:var(--maroon,#8b1a1a);z-index:9999;opacity:0;' +
    'transition:width .3s ease,opacity .3s ease}' +
    '.mc-progress-bar.on{opacity:1;width:70%;transition:width 8s cubic-bezier(.1,.7,.1,1),opacity .2s ease}' +
    /* The visible "we're on it" pill: a slow navigation must never look like a
       dead page. Shown ~300ms into a fetch (fast hops never see it), cleared on
       swap or fallback. Safe-area aware so iOS standalone doesn't hide it. */
    '.mc-navload{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 64px);' +
    'transform:translateX(-50%);z-index:9999;display:flex;align-items:center;gap:.5rem;' +
    'background:var(--surface,#fffdf7);border:1px solid var(--rule,#d9cfb8);border-radius:999px;' +
    'padding:.4rem .9rem;box-shadow:0 2px 12px rgba(0,0,0,.18);font-size:.85rem;' +
    'color:var(--maroon,#8b1a1a);opacity:0;pointer-events:none;transition:opacity .15s ease}' +
    '.mc-navload.on{opacity:1}' +
    '.mc-navload-spin{width:14px;height:14px;border:2px solid var(--rule,#d9cfb8);' +
    'border-top-color:var(--maroon,#8b1a1a);border-radius:50%;flex:none;' +
    'animation:mc-navspin .7s linear infinite}' +
    '@keyframes mc-navspin{to{transform:rotate(360deg)}}' +
    '.mc-dock{position:fixed;right:12px;bottom:12px;z-index:9998;display:flex;align-items:center;gap:.3rem;' +
    'background:var(--surface,#fffdf7);border:1px solid var(--rule,#d9cfb8);border-radius:8px;' +
    'padding:.4rem .5rem;box-shadow:0 2px 10px rgba(0,0,0,.15);max-width:min(94vw,34rem);' +
    'cursor:grab;touch-action:none;user-select:none}' +
    '.mc-dock:active{cursor:grabbing}' +
    '.mc-dock-btn{font:inherit;cursor:pointer;border:1px solid var(--rule,#d9cfb8);background:none;' +
    'color:var(--maroon,#8b1a1a);border-radius:6px;padding:.2rem .3rem;line-height:1;white-space:nowrap;font-size:.8rem}' +
    '.mc-dock-btn[disabled]{opacity:.4;cursor:default}' +
    '.mc-dock-play{font:inherit;cursor:pointer;border:1px solid var(--rule,#d9cfb8);background:none;' +
    'color:var(--maroon,#8b1a1a);border-radius:50%;width:2rem;height:2rem;line-height:1;flex:none}' +
    '.mc-dock-label{font-size:.85rem;color:var(--maroon,#8b1a1a);text-decoration:none;white-space:nowrap;' +
    'overflow:hidden;text-overflow:ellipsis;max-width:11rem}' +
    '.mc-dock-label:hover{text-decoration:underline}' +
    '.mc-dock-cont{font-size:.9rem}' +
    '.mc-dock-cont.on{background:var(--maroon,#8b1a1a);color:#fff;border-color:var(--maroon,#8b1a1a)}' +
    '.mc-dock-x{font:inherit;cursor:pointer;border:0;background:none;color:var(--faint,#8a7f6a);font-size:1.1rem;flex:none}';
  document.head.appendChild(style);

  /* ---- the per-page boot registry ---- */
  var REG: Record<string, { boot: string; down?: string }> = {
    'comments.js': { boot: 'mcCommentsBoot', down: 'mcCommentsTeardown' },
    'bible-reader.js': { boot: 'mcBibleBoot', down: 'mcBibleTeardown' },
    'contact.js': { boot: 'mcContactBoot' },
    'index.js': { boot: 'mcIndexBoot' },
    'flash.js': { boot: 'mcFlashBoot' },
  };
  const baseName = (src: string | null) => (src || '').split('?')[0].split('/').pop()!;
  var loadedScripts: Record<string, boolean> = {};
  document.querySelectorAll('script[src]').forEach((s) => {
    loadedScripts[baseName(s.getAttribute('src'))] = true;
  });
  const loadScript = (src: string) => new Promise<boolean>((resolve) => {
    var s = document.createElement('script');
    s.src = src; s.defer = true;
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  /* Boot the client for a LOCALLY built platform page or an article comments
     mount whose script is already loaded in this tab. */
  function bootLoaded() {
    var reg = REG['comments.js'];
    if (!loadedScripts['comments.js'] || !reg) return false;
    var fn = (window as any)[reg.boot];
    if (typeof fn !== 'function') return false;
    try { fn(); } catch {}
    return true;
  }
  /* ---- the article pages' comments client, fetched only if there is one ---- */
  function pagePath() {
    var p = location.pathname;
    if (p.slice(-1) === '/') p += 'index.html';
    if (p.slice(-5) !== '.html') p += '.html';
    return p;
  }
  var commentsAsked: Record<string, boolean> = {};
  function commentsClientIfOpen() {
    if (!document.querySelector('section[data-comments]')) return;   // no mount: nothing to open
    if (loadedScripts['comments.js']) { bootLoaded(); return; }      // already fetched: boot into this mount
    var path = pagePath();
    if (commentsAsked[path] && !transport.freshOpts()) return;       // one ask per path unless freshly written
    commentsAsked[path] = true;
    type Cfg = { ok?: boolean; comments?: { pages?: unknown } };
    transport.cachedJson('/api/comments/config', undefined, 300000).then((d: Cfg) => {
      var pages: string[] = Array.isArray(d?.comments?.pages) ? d.comments!.pages : [];
      if (!d?.ok || pages.indexOf(path) === -1 || loadedScripts['comments.js']) return;
      loadedScripts['comments.js'] = true;
      loadScript(window.mcAsset ? window.mcAsset('comments.js') : 'comments.js').then((ok) => {
        if (!ok) { delete loadedScripts['comments.js']; delete commentsAsked[path]; }
      });
    }).catch(() => { delete commentsAsked[path]; });
  }

  if (latchOff) {
    window.__mcShellReady = true;
    document.dispatchEvent(new CustomEvent('mc-shell-ready'));
    commentsClientIfOpen();
    return;
  }
  const dropCache = () => cache.clear();
  document.addEventListener('mc-refresh', dropCache);
  document.addEventListener('mc-sw-cache-bust', dropCache);
  var progress = document.createElement('mc-progress') as McProgress;
  progress.setAttribute('data-mc-app', '');
  document.body.appendChild(progress);

  /* The loading pill: visible feedback for any navigation that takes real time.
     Armed on every soft-nav, it appears only after a 300ms grace (instant hops
     never flash it) and stands until the swap lands or the fallback takes over. */
  var navload = document.createElement('div');
  navload.className = 'mc-navload';
  navload.setAttribute('data-mc-app', '');
  navload.setAttribute('role', 'status');
  navload.setAttribute('aria-live', 'polite');
  var navloadSpin = document.createElement('span');
  navloadSpin.className = 'mc-navload-spin';
  navload.appendChild(navloadSpin);
  navload.appendChild(document.createTextNode('Loading…'));
  document.body.appendChild(navload);
  /* The pill is now the SECOND tier, not the first. Since every navigation puts
     a spinner in the content area immediately, showing the pill at 300ms too
     meant two spinners on screen at once — noisier, and neither one told the
     reader more than the other. Its original job stands, though: a navigation
     that is genuinely stuck must not look like a dead page. So it waits until
     the wait is abnormal and then speaks in words, which the content spinner
     cannot. */
  var NAVLOAD_MS = 4000;
  var navloadTimer = 0;
  function armNavload() {
    if (navloadTimer) clearTimeout(navloadTimer);
    navloadTimer = window.setTimeout(function () { navload.classList.add('on'); }, NAVLOAD_MS);
  }
  function disarmNavload() {
    if (navloadTimer) { clearTimeout(navloadTimer); navloadTimer = 0; }
    navload.classList.remove('on');
  }

  var dock = document.createElement('mc-audio-dock') as McAudioDock;
  dock.setAttribute('data-mc-app', '');
  document.body.appendChild(dock);
  window.mcAudioDock = {
    audio: dockAudio,
    /* ctx = { books:[{slug,name,chapters}], audioBase, page, reader, b, c } —
       enough for the dock to step chapters and link back on its own. */
    claim: function (ctx: any) { dock.claim(ctx); },
    release: function () { dock.release(); },
  };

  /* Live updates: the shell-owned WebSocket to the board hub (window.mcLive).
     Forum views subscribe on mount; idle tabs close it and reopen on return. */
  installHaptic();   // the page's one haptic engine, before anything that buzzes
  installLive();
  installBadges();   // the Inbox count and the bell, refreshed on every page a live frame reaches

  /* Voice calls: the shell-owned engine (banner/answer/decline on ANY page —
     it self-enables the member's live socket wherever a key exists). The DM
     composer's 📞 button delegates here via window.mcCall.place(). */
  installCall();

  /* Pull to refresh, on every page — a paper as much as the forum. Touch only;
     an ordinary pull refetches in place, three in quick succession reload. */
  installPtr();

  /* The mobile app chrome: the persistent bottom tab bar, top app bar, sheet,
     and Home launcher. Phones only (CSS-gated); desktop renders none of it.
     chrome.sync() re-syncs the active tab, badges, and Home mount in boots(). */
  var chrome = installChrome();

  /* PWA: the installable face. The worker caches only the small shell
     assets; documents and the API always ride the network. */
  if ('serviceWorker' in navigator) {
    try { navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {}); } catch (e) { /* no sw */ }
  }
  /* Keep a member's push subscription on the worker's current VAPID key, once
     per document, after first paint (app/push.ts). Here and not in boots():
     it is a per-open repair, never a per-hop one. */
  installPushHeal();
  if (!document.querySelector('link[rel="manifest"]')) {
    var mf = document.createElement('link');
    mf.rel = 'manifest';
    mf.href = 'manifest.webmanifest';
    document.head.appendChild(mf);
  }

  /* Capture the browser's install prompt so the settings gear can offer an
     "Install app" row only when it is actually available (and hide it once
     installed). No effect where the browser doesn't fire the event. */
  window.mcInstall = window.mcInstall || {
    evt: null,
    available: function () { return !!(window.mcInstall && window.mcInstall.evt); },
    prompt: function () {
      var e = window.mcInstall!.evt;
      if (!e) return;
      window.mcInstall!.evt = null;
      try { e.prompt(); } catch (err) { /* dismissed */ }
    },
  };
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.mcInstall!.evt = e;
    document.dispatchEvent(new CustomEvent('mc-install-available'));
  });
  window.addEventListener('appinstalled', function () {
    window.mcInstall!.evt = null;
    document.dispatchEvent(new CustomEvent('mc-install-available'));
  });

  function teardownPage() {
    Object.keys(REG).forEach((name) => {
      var down = REG[name].down;
      if (down && loadedScripts[name] && typeof (window as any)[down] === 'function') {
        try { (window as any)[down](); } catch {}
      }
    });
  }
  function pageScripts(doc: Document) {
    var out: Array<{ name: string; src: string }> = [];
    doc.querySelectorAll('body script[src]').forEach((s) => {
      var name = baseName(s.getAttribute('src'));
      if (name !== 'nav.js' && name !== 'app.js') out.push({ name, src: s.getAttribute('src')! });
    });
    return out;
  }
  const vOf = (s: string | null | undefined) => (/[?&]v=([^&#"']+)/.exec(s || '') || [])[1] || '';
  const scriptStamp = (root: ParentNode, name: string) => vOf(root.querySelector('script[src*="' + name + '"]')?.getAttribute('src'));
  function bootPage(doc: Document, url?: URL) {
    const cross = () => { if (url) location.href = url.href; return Promise.reject(new Error('cross-deploy')); };
    var da = scriptStamp(doc, 'app.js'), ca = scriptStamp(document, 'app.js') || window.mcAssets?.['app.js'] || '';
    if (da && ca && da !== ca) return cross();
    var dn = scriptStamp(doc, 'nav.js'), cn = scriptStamp(document, 'nav.js'), navMoved = !!(dn && cn && dn !== cn);
    return Promise.all(pageScripts(doc).map((want) => {
      if (!loadedScripts[want.name]) {
        var wv = vOf(want.src), av = window.mcAssets?.[want.name] || '';
        if (navMoved || (wv && av && wv !== av)) return cross();
        loadedScripts[want.name] = true;
        return loadScript(want.src).then((ok) => ok || navSleep(500).then(() => loadScript(want.src)).then((ok2) => {
          if (!ok2) delete loadedScripts[want.name];
          return ok2;
        }));
      }
      var reg = REG[want.name];
      if (reg && typeof (window as any)[reg.boot] === 'function') {
        try { (window as any)[reg.boot](); } catch {}
      }
      return true;
    }));
  }

  function navScript(doc: Document) {
    return doc.querySelector('body script[src*="nav.js"]');
  }
  function contentNodes(doc: Document) {
    var anchor = navScript(doc);
    if (!anchor) return null;
    var out = [];
    var n = anchor.nextSibling;
    while (n) {
      if (!(n.nodeType === 1 && ((n as Element).hasAttribute('data-mc-app') ||
            (n as Element).tagName === 'MC-PROGRESS' || (n as Element).tagName === 'MC-AUDIO-DOCK'))) out.push(n);
      n = n.nextSibling;
    }
    return out;
  }
  function swapContent(doc: Document) {
    var mineMain = document.querySelector('main');
    var theirMain = doc.querySelector('main');
    if (mineMain && theirMain) {
      mineMain.replaceWith(document.importNode(theirMain, true));
      return true;
    }
    var fresh = contentNodes(doc);
    var old = contentNodes(document);
    if (!fresh || !old) return false;
    old.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    var frag = document.createDocumentFragment();
    fresh.forEach(function (n) { frag.appendChild(document.importNode(n, true)); });
    document.body.appendChild(frag);
    return true;
  }
  function noShell(doc: Document) {
    return !!doc.querySelector('.away, [data-noshell]');
  }

  /* ---- The instant destination -------------------------------------------
     Every platform page is the SAME thin shell — an <h1> and an empty
     <section class="comments board" data-board> that comments.js fills in.
     They differ in exactly one string, so the destination can be built here,
     with no network at all, and put on screen inside the click event. The
     document is still fetched afterwards to reconcile the title and keep the
     doc cache warm, but <main> is never re-swapped once the client has booted
     into it.
     `tests/js/shell_template.test.ts` asserts the served pages still match
     this table, so a future edit to one of them fails loudly here rather than
     quietly serving a wrong-looking flash. */
  var PLATFORM_PAGES: Record<string, { h1: string; title: string }> = {
    'community.html': { h1: 'Community', title: 'Community | Mere Catholicity' },
    'feed.html': { h1: 'Feed', title: 'Feed | Mere Catholicity' },
    'profile.html': { h1: 'Profile', title: 'Profile | Mere Catholicity' },
    'messages.html': { h1: 'Inbox', title: 'Inbox | Mere Catholicity' },
    /* merecat's page serves no name (2026-12-03): it is the same document with
       the switch off, so the client (client/comments.ts) names it only once
       /config says merecat is on. */
    'merecat-ai.html': { h1: 'Mere Catholicity', title: 'Mere Catholicity' },
    'admin.html': { h1: 'Administration', title: 'Administration | Mere Catholicity' },
  };
  function platformPage(path: string) {
    return PLATFORM_PAGES[path.split('/').pop() || ''] || null;
  }
  /* The shaped placeholder that stands where the content will be. Deliberately
     NOT a spinner: a grey echo of the coming layout reads as "your page is
     here and filling in", where a spinner reads as "wait". */
  function skeletonInto(section: HTMLElement, _kind?: string) {
    /* one ring per screen: retire whatever the last navigation left standing
       before adding this one (the same rule client/comments.ts skeleton() and
       app/views/util.ts mountView() keep — between the three, every producer
       of a .mc-load sweeps before it paints). */
    var main = section.closest('main') || section;
    main.querySelectorAll('.mc-load').forEach(function (n) { n.remove(); });
    var wrap = document.createElement('div');
    wrap.className = 'mc-load';
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', 'Loading');
    section.appendChild(wrap);
  }
  /* A document-driven page (a paper, the library, about…) has no local template:
     the document IS the content, so there is nothing to build locally and the
     old page would otherwise sit there looking untouched.
     This used to wait 120ms before showing anything, to avoid flashing a
     placeholder on a hop that did not need one. The spinner's 180ms fade-in
     (styles/main.css .mc-load) now does that job better — a 50ms hop never
     paints a visible spinner — so the placeholder goes up IMMEDIATELY and a
     tap on a book is answered in the same frame. */
  var DOC_SKEL_MS = 0;
  var docSkelTimer = 0;
  function armDocSkeleton(seq: number, path: string) {
    if (docSkelTimer) clearTimeout(docSkelTimer);
    docSkelTimer = window.setTimeout(function () {
      docSkelTimer = 0;
      if (seq !== navSeq) return;
      var mine = document.querySelector('main');
      if (!mine) return;
      var main = document.createElement('main');
      main.className = 'prose mc-doc-skel';
      var holder = document.createElement('div');
      skeletonInto(holder);
      main.appendChild(holder);
      mine.replaceWith(main);
      try { chrome.swap(path); } catch (e) { /* courtesy only */ }
    }, DOC_SKEL_MS);
  }
  function disarmDocSkeleton() {
    if (docSkelTimer) { clearTimeout(docSkelTimer); docSkelTimer = 0; }
  }

  function instantMain(path: string) {
    var meta = platformPage(path);
    if (!meta) return false;
    var mine = document.querySelector('main');
    if (!mine) return false;
    var main = document.createElement('main');
    main.className = 'prose';
    var h1 = document.createElement('h1');
    h1.className = 'home-title';
    h1.textContent = meta.h1;
    main.appendChild(h1);
    var section = document.createElement('section');
    section.className = 'comments board';
    section.setAttribute('data-board', '');
    skeletonInto(section);
    main.appendChild(section);
    mine.replaceWith(main);
    document.title = meta.title;
    return true;
  }
  function isHomePath(path: string) {
    var leaf = path.split('/').pop() || '';
    return path === '/' || leaf === '' || leaf === 'index.html';
  }
  function instantHome(path: string) {
    if (!isHomePath(path)) return false;
    var mine = document.querySelector('main');
    if (!mine) return false;
    var main = document.createElement('main');
    main.className = 'prose mc-app-home';
    main.appendChild(document.createElement('mc-home'));
    mine.replaceWith(main);
    document.title = 'Mere Catholicity';
    return true;
  }
  var commentsWarmed = false;
  function warmPlatformClient() {
    if (commentsWarmed || loadedScripts['comments.js'] || !window.mcAsset) return;
    commentsWarmed = true;
    var link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    link.href = window.mcAsset('comments.js');
    document.head.appendChild(link);
  }
  function sameOrigin(url: URL) { return url.origin === location.origin; }
  function pageish(url: URL) {
    var p = url.pathname;
    return p === '/' || /\.html$/.test(p);
  }
  /* Pages the app reaches by a FULL document load on purpose. contact.html
     (2026-09-09): its Turnstile challenge has nobody to spare — no identity —
     so it must run, and the postmortem's one solid fact about the challenge is
     that it completes on a hard-loaded document and took soft-navigated ones
     down. A deliberate load is the same document the reader got after the
     kill, minus the kill. Both doors (the click interceptor, mcNav) and the
     history walk consult this, so no road arrives softly. */
  var DOCUMENT_PAGES = ['contact.html'];
  function documentPage(url: URL) {
    return DOCUMENT_PAGES.indexOf(url.pathname.split('/').pop() || '') !== -1;
  }

  function markHere() {
    var nav = document.querySelector('nav.site');
    if (!nav) return;
    var here = location.pathname.split('/').pop() || 'index.html';
    nav.querySelectorAll('a.here, .sub-toggle.here').forEach(function (a) { a.classList.remove('here'); });
    nav.querySelectorAll('a').forEach(function (a) {
      if (a.getAttribute('href') === here) {
        a.classList.add('here');
        var sub = a.closest('.sub');
        if (sub) sub.parentElement!.querySelector('.sub-toggle')!.classList.add('here');
      }
    });
  }

  function boots() {
    /* The Home FOUT gate (html.mc-home-boot, an inline <head> script on the
       index) hides main's non-launcher children and deliberately PERSISTS on
       a healthy Home — but <html> survives every soft swap, so carried into
       any other page it hid that page's entire content (live 2026-08-02:
       "shell only, no content" on every tab after launching from Home, cured
       only by a hard refresh). The shell owns navigation, so it clears the
       launch gate on every swap; Home's own hiding is re-applied per-swap by
       mountHome's main.mc-app-home. */
    document.documentElement.classList.remove('mc-home-boot');
    if (window.mcDeeplink) {
      window.mcDeeplink.run();
      if (location.hash) window.mcDeeplink.reveal();
    }
    markHere();
    dock.sync();
    chrome.sync();
    commentsClientIfOpen();
  }

  /* ---- robust document fetch: per-attempt timeout + retries ----
     A phone's network hangs and drops; a navigation must survive both. Each
     attempt is aborted after TIMEOUT ms (a stalled fetch once froze the whole
     shell forever — every later tap silently dropped); a network failure, a
     timeout, or a 429/5xx retries after a short breath. `outer` is the
     navigation's own abort (a newer click supersedes this one): it cancels the
     in-flight attempt and stops the retry ladder cold. */
  /* ---- the one HTML parse (Trusted Types, 2026-10-08) ----
     The zone's CSP carries Trusted Types (Report-Only), and the soft navigation is the only
     place the site turns a string into markup: OUR page, fetched by fetchDoc
     from this origin by path, parsed into an inert document whose scripts never
     run. That parse, and nothing else, goes through the named policy `mc-doc`
     (the CSP's trusted-types list names it; tests/js/no_html_sinks.test.ts
     admits parseFromString only through docHTML). Kept on window so a
     re-injected bundle reuses it rather than asking for the name twice. */
  type DocPolicy = { createHTML(s: string): string };
  type DocWindow = Window & {
    trustedTypes?: { createPolicy(name: string, rules: { createHTML(s: string): string }): DocPolicy };
    __mcDocPolicy?: DocPolicy | null;
  };
  function docHTML(text: string): string {
    var w = window as DocWindow;
    if (w.__mcDocPolicy === undefined) {
      try {
        w.__mcDocPolicy = w.trustedTypes && w.trustedTypes.createPolicy
          ? w.trustedTypes.createPolicy('mc-doc', { createHTML: function (s: string) { return s; } })
          : null;
      } catch (e) { w.__mcDocPolicy = null; }
    }
    return w.__mcDocPolicy ? w.__mcDocPolicy.createHTML(text) : text;
  }

  var NAV_WAITS = [400, 1200];
  var NAV_TIMEOUT = 9000;
  const navSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  function fetchDoc(path: string, outer: AbortSignal | null): Promise<string> {
    function attempt(i: number): Promise<string> {
      if (outer?.aborted) return Promise.reject(new Error('superseded'));
      var ctrl: AbortController | null = null, timer = 0, onOuter: (() => void) | null = null;
      var init: RequestInit = {};
      if (typeof AbortController === 'function') {
        ctrl = new AbortController();
        init.signal = ctrl.signal;
        timer = window.setTimeout(() => ctrl?.abort(), NAV_TIMEOUT);
        if (outer) {
          onOuter = () => ctrl?.abort();
          outer.addEventListener('abort', onOuter);
        }
      }
      var cleanup = () => {
        if (timer) { clearTimeout(timer); timer = 0; }
        if (outer && onOuter) { outer.removeEventListener('abort', onOuter); onOuter = null; }
      };
      return fetch(path, init).then((res) => {
        if (!res.ok) {
          var httpErr = new Error('status ' + res.status) as Error & { retryable?: boolean };
          httpErr.retryable = res.status === 429 || res.status >= 500;
          throw httpErr;
        }
        var len = Number(res.headers.get('Content-Length') || 0);
        if (len > SIZE_CAP) {
          var big = new Error('oversize') as Error & { terminal?: boolean };
          big.terminal = true;
          throw big;
        }
        return res.text().then((t) => (cleanup(), t));
      }).catch((err: Error & { retryable?: boolean; terminal?: boolean }) => {
        cleanup();
        if (err?.terminal || outer?.aborted) throw err;
        var retryable = err && /^status /.test(err.message || '') ? !!err.retryable : true;
        if (retryable && i < NAV_WAITS.length) return navSleep(NAV_WAITS[i]).then(() => attempt(i + 1));
        throw err;
      });
    }
    return attempt(0);
  }

  /* ---- latest-wins navigation ----
     Every click starts a navigation; a newer click supersedes an older one
     (aborting its fetch) instead of being dropped. The old model swallowed any
     tap made while a navigation was in flight — preventDefault had already
     fired, so fast tapping "did nothing" — and a hung fetch wedged the flag
     forever. seq guards every mutation: a superseded navigation never touches
     the DOM, history, or the spinner. On any terminal failure the ordinary
     road (a full page load) takes over — the shell never strands an empty or
     stale page. */
  var navSeq = 0;
  var navCtrl: AbortController | null = null;
  var lastPath = location.pathname;
  var lastSearch = location.search;
  function softNav(url: URL, push: boolean) {
    var seq = ++navSeq;
    if (navCtrl) { try { navCtrl.abort(); } catch (e) { /* already done */ } }
    navCtrl = typeof AbortController === 'function' ? new AbortController() : null;
    var signal = navCtrl ? navCtrl.signal : null;
    /* Any navigation closes the app menus/sheets so a chosen link never loads
       behind an open one (the mobile Settings sheet + the desktop account
       dropdown, which its own outside-click can't catch for an in-menu link). */
    try { if (window.mcSheet) window.mcSheet.close(); } catch (e) { /* ignore */ }
    try { document.dispatchEvent(new CustomEvent('mc-navigate', { detail: { url: url } })); } catch (e) { /* ignore */ }
    progress.active = true;
    armNavload();

    /* ---- Everything below, up to the fetch, happens INSIDE the click event.
       This is the whole point: the app arrives where the finger asked before
       any byte is requested. Previously nothing moved until the document AND
       the client boot had both finished, so a tap read as "did nothing", then
       the page jumped — the ping-pong. */

    /* The chrome moves first: destination tab lit, background art cross-faded.
       The path is passed EXPLICITLY rather than read from location, because a
       document-driven page has not changed the URL yet at this point. */
    try { chrome.pending(url.pathname); } catch (e) { /* courtesy only */ }

    /* The content area. A platform page is a known template, so it is built
       locally and shown at once with a shaped skeleton; the client boots
       against it and fills it in. Anything else is document-driven (the
       document IS the content), so we leave the old page up and arm a
       skeleton only if the fetch is slow enough to be felt — a fast hop must
       never flash a placeholder it did not need. */
    /* Only worth doing when comments.js is already loaded: without it the local
       page would stand there empty until the document arrived anyway, and the
       real document is the honest way to discover the script. */
    var instant = false;
    var localHome = false;
    if (platformPage(url.pathname) && loadedScripts['comments.js']) {
      if (typeof window.mcCommentsBoot === 'function') {
        teardownPage();
        instant = instantMain(url.pathname);
      }
    } else if (isHomePath(url.pathname)) {
      teardownPage();
      instant = localHome = instantHome(url.pathname);
    } else if (platformPage(url.pathname)) {
      warmPlatformClient();
    }
    if (instant) {
      /* The URL moves with the paint, never before it: this page IS on
         screen now, so the address bar must agree and Back must return to
         where the reader actually was. A document-driven page pushes later,
         at ITS swap, so a navigation that never painted leaves no entry. */
      if (push) history.pushState({ mcApp: true }, '', url.pathname + url.search + url.hash);
      lastPath = location.pathname;
      lastSearch = location.search;
      if (!url.hash) window.scrollTo(0, 0);
      /* Boot the client against the local page NOW, so its own data fetches
         start in this same tick rather than one network round trip later. */
      if (!localHome && !bootLoaded()) instant = false;
      if (instant) {
        boots();
        disarmNavload();
      }
    }
    if (!instant) armDocSkeleton(seq, url.pathname);

    var key = url.pathname;
    var cached = cache.get(key);
    (cached
      ? Promise.resolve(cached)
      : fetchDoc(url.pathname, signal)
    ).then(function (text) {
      if (seq !== navSeq) return;               // a newer navigation owns the page
      var doc = new DOMParser().parseFromString(docHTML(text), 'text/html');
      if (noShell(doc)) throw new Error('noshell');
      if (!cached) {
        cache.set(key, text);
        if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      }
      if (instant) {
        /* Reconcile only. The client is already live in the local <main>;
           re-swapping it would destroy a booted view (and any data it has
           already painted) for no gain. The served title only fills in when
           the view itself has not already chosen a more specific one. */
        disarmDocSkeleton();
        var meta = platformPage(url.pathname);
        if (doc.title && (!meta || document.title === meta.title)) document.title = doc.title;
        progress.active = false;
        disarmNavload();
        return;
      }
      teardownPage();
      disarmDocSkeleton();
      if (!swapContent(doc)) throw new Error('no anchor');
      document.title = doc.title || document.title;
      if (push) history.pushState({ mcApp: true }, '', url.pathname + url.search + url.hash);
      lastPath = location.pathname;
      lastSearch = location.search;
      if (!url.hash) window.scrollTo(0, 0);
      chrome.sync();
      return bootPage(doc, url).then(function () {
        if (seq !== navSeq) return;             // superseded mid-boot: the newer nav repaints
        boots();
        progress.active = false;
        disarmNavload();
      });
    }).catch(function () {
      if (seq !== navSeq) return;               // superseded: the newer nav owns the UI
      disarmDocSkeleton();
      progress.active = false;
      disarmNavload();
      /* An instant page is already standing and booted: a failed RECONCILE is
         not worth throwing the reader out of it — the title simply stays as
         our template wrote it. Only a genuine navigation failure takes the
         ordinary road. */
      if (instant) return;
      cache.delete(key);
      /* A full page load, and until now an anonymous one: the crumb ring showed
         only 'pagehide' with no cause. Name it. */
      try { if (window.mcCrumb) window.mcCrumb('shell: soft-nav failed -> hard load ' + url.pathname); } catch (e) { /* ignore */ }
      location.href = url.href;
    });
  }

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = (e.target && (e.target as Element).closest && (e.target as Element).closest('a[href]')) as HTMLAnchorElement | null;
    if (!a) return;
    if (a.target && a.target !== '_self') return;
    if (a.hasAttribute('download') || a.hasAttribute('data-noshell')) return;
    if (a.classList.contains('dl-anchor')) return;   // the ¶ copies, never navigates
    var url;
    try { url = new URL(a.href, location.href); } catch (_) { return; }
    if (!sameOrigin(url) || !pageish(url)) return;
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;   // same-page anchor: native
    if (document.querySelector('.away')) return;     // the interstitial stays ordinary
    if (documentPage(url)) return;                   // a page that must arrive by a full load
    e.preventDefault();
    softNav(url, true);
  });

  /* The one programmatic door into soft navigation. Code that moves the app
     itself — after a post lands, when a conversation is opened, when a search
     is submitted — calls this. A raw `location.href` assignment is a FULL
     DOCUMENT LOAD: on a phone that is a white flash, a lost scroll position,
     a dropped live socket and a re-run of every boot, which is exactly what
     readers reported as "it reloaded the whole page when I opened my
     messages". Anything this cannot carry (cross-origin, a file, the away
     interstitial) falls through to the ordinary load, so a caller never has
     to know which kind of link it is holding. */
  window.mcNav = function (href, replace) {
    var url;
    try { url = new URL(String(href), location.href); } catch (e) { location.href = String(href); return; }
    if (!sameOrigin(url) || !pageish(url) || document.querySelector('.away') || documentPage(url)) { location.href = url.href; return; }
    if (url.pathname === location.pathname && url.search === location.search) {
      /* The same view: at most the hash moved. Tearing the page down and
         rebuilding it would lose exactly what the caller wants to show. */
      if (url.hash && url.hash !== location.hash) location.hash = url.hash;
      return;
    }
    if (replace) {
      try { history.replaceState({ mcApp: true }, '', url.pathname + url.search + url.hash); } catch (e) { /* ignore */ }
    }
    softNav(url, !replace);
  };

  window.addEventListener('popstate', function () {
    /* back/forward through ANCHOR history stays a scroll, never a swap —
       a changed pathname OR search re-enters the soft path (the board's
       views live in the query string); cache makes it instant. */
    var u = new URL(location.href);
    if (u.pathname === lastPath && u.search === lastSearch) return;   // hash-only travel
    if (document.querySelector('.away')) { location.reload(); return; }
    if (documentPage(u)) { location.reload(); return; }   // back/forward INTO a document page arrives by a full load too
    softNav(u, false);
  });

  /* Tell the page clients the shell (and its registered views) stand — the
     deferred comments.js waits for this before booting, so the Lit views
     win the load-order race deterministically instead of by luck. */
  window.__mcShellReady = true;
  document.dispatchEvent(new CustomEvent('mc-shell-ready'));
  commentsClientIfOpen();
})();
