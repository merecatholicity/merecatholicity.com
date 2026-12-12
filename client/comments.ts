/* Comments client. A page opts in with <section class="comments" data-comments>
   before its footer plus this script. The thread loads only when the section
   scrolls into view, so readers who never reach it cost no API request.

   Identity is a random key generated in the browser and kept in localStorage.
   The server stores only SHA-256(key). Everyone else sees a pseudonym derived
   from that hash, so the same person keeps the same name and nobody can
   recover the key from it. Losing the key loses the identity, which is why
   the key is shown once with a copy button. All rendering goes through
   textContent, never innerHTML, so comment text cannot inject markup. */

import { installComposer } from './composer';
import { installProfile } from './profile';
import { installBoard } from './board';
import { installWall } from './wall';
import { installSurface } from './surface';
import { installDmCrypto } from './dm-crypto';
import { installDmMessage } from './dm-message';
import { installDmPickers } from './dm-pickers';
import { installDmInbox } from './dm-inbox';
import { installDmStyles } from './dm-styles';
import { installAdminCore } from './admin-core';
import type { Boot } from './boot';
type OgKit = typeof import('../app/og_kit.ts');

(function () {
  'use strict';

  /* SWAP-AWARENESS (the app shell, 2026-07-30). The whole client is one
     boot function — booting is exactly what a page load always did, so the
     shell can tear a page down and boot the next with reload parity and
     zero behavioral drift. Teardown = bump the epoch (every long-lived
     poller checks stale() and stands down), abort the boot's global
     listeners (all registered with this boot's signal), and abort any
     in-flight ask streams (the merecat disconnect contract makes that
     SAFE: the question is stored server-side, partials keep flushing, and
     re-entering the thread resumes — a soft swap away is a refresh). */
  var MC_EPOCH = 0;
  var mcDown: any = null;
  /* mcBoot() IS the whole client body, so everything declared inside it is
     rebuilt on every soft navigation — which quietly made two session-stable
     calls fire on EVERY hop: /dm/pubkey (an idempotent WRITE) and /prefs,
     ~190ms each, measured on prod. Both answers hold for the page's life, so
     their "already done" markers live out here, where a boot cannot reset them.
     Deliberately page-scoped rather than persisted: a fresh load still
     republishes once, so a pubkey row lost server-side heals on the next visit
     instead of never. Both are keyed by identity, so switching accounts
     re-does the work. */
  var mcPubkeyFor: any = null;
  var mcPrefsFor: any = null;
  /* The Turnstile widget and its token live OUT here, above mcBoot, because
     mcBoot runs again on every soft navigation. Kept per-boot, the widget was
     torn down and a fresh Cloudflare challenge iframe built EVERY time a view
     changed — its mount point (.ts-slot) sits inside <main>, which the shell
     replaces wholesale. In an installed iOS app that churn is what takes the
     page down. One widget per DOCUMENT now, in a host that survives the swap. */
  var mcTsWidget: any = null;
  var mcTsToken: { token: any; at: number } | null = null;
  /* Is a challenge RUNNING right now? The widget answers exactly once per
     mount-or-reset ('refresh-expired' and 'retry' are both 'never', by the
     2026-09-08 postmortem), so "mounted" says nothing about whether a token is
     on its way: a widget that has already answered is mounted, live, and
     silent for ever. Without this flag the only cure for one was a reload —
     2026-09-19, the owner's ring: every press after the first wrote "token
     wanted" and, ten seconds later, "token timed out". */
  var mcTsArmed = false;
  /* The challenge runs inside a same-origin iframe (docs/turnstile.html) so
     that a challenge-platform navigation can only ever take THAT document, not
     the app. Page-scoped like the widget id: one frame for the life of the
     document, never rebuilt by a soft navigation. `mcTsFell` records that the
     frame did not come up and the in-page widget is carrying it instead — the
     old road, kept so no branch of this is worse than what shipped before. */
  var mcTsFrame: HTMLIFrameElement | null = null;
  var mcTsFrameReady = false;
  var mcTsFell = false;
  /* The lazy feature modules (P2-5, 2026-09-16): the admin views, merecat and the
     DM thread ride their own chunks, fetched by import() the first time a route
     needs them — a reader of a KJV chapter no longer downloads the admin console.
     PAGE-SCOPED like the DM blob cache: a chunk once loaded is kept here, above
     the boot, and every later mcBoot() installs it eagerly with the rest, so its
     bind() and run() behave exactly as a bundled module's. The seam's law
     (tests/js/client_modules): nothing eager binds a name a lazy module exports;
     the router reaches a lazy view through B.ensure(name), never a copied binding. */
  type Installed = { bind: () => void; run: () => void; exports: Record<string, unknown> };
  type LazyNs = Record<string, unknown>;
  var LAZY_MODULES: Record<string, { load: () => Promise<LazyNs>; install: (ns: LazyNs, boot: Boot) => Installed }> = {
    admin: { load: function () { return import('./admin'); }, install: function (ns, boot) { return (ns.installAdmin as (b: Boot) => Installed)(boot); } },
    merecat: { load: function () { return import('./merecat'); }, install: function (ns, boot) { return (ns.installMerecat as (b: Boot) => Installed)(boot); } },
    'dm-thread': { load: function () { return import('./dm-thread'); }, install: function (ns, boot) { return (ns.installDmThread as (b: Boot) => Installed)(boot); } },
  };
  var lazyLoaded: Record<string, LazyNs> = {};
  var _ogKitP: Promise<OgKit> | null = null;
  function loadOgKit(): Promise<OgKit> {
    if (!_ogKitP) _ogKitP = import('../app/og_kit.ts');
    return _ogKitP;
  }
  /* Decrypted DM attachments, as blob: URLs — PAGE-SCOPED, above mcBoot.

     A blob URL pins its bytes in memory until something revokes it, and
     mcBoot() is the whole client: it re-runs on EVERY soft navigation. So a
     cache declared inside it was replaced with a fresh {} on each hop and
     every URL it held was orphaned WITHOUT being revoked — the decrypted
     bytes stayed resident for the life of the document, and a reader moving
     between conversations climbed until the installed app was killed outright.
     From the inside that looks like nothing at all: no pagehide, no
     beforeunload, no error, then a fresh load of the same URL. Which is
     exactly the crumb ring a reader sent on 2026-09-08.

     One store for the document, oldest-untouched out past either budget, and
     eviction actually revokes. An element whose blob was evicted re-requests
     rather than breaking (see dmMediaNode). */
  var MC_DM_BLOB_MAX = 16;
  var MC_DM_BLOB_BYTES = 32 * 1024 * 1024;
  var mcDmBlobs: { key: string; url: string; bytes: number }[] = [];
  function mcDmBlobGet(key: string): string | null {
    for (var i = 0; i < mcDmBlobs.length; i++) {
      if (mcDmBlobs[i].key === key) {
        var hit = mcDmBlobs.splice(i, 1)[0];       // wanted now: it goes to the back
        mcDmBlobs.push(hit);
        return hit.url;
      }
    }
    return null;
  }
  function mcDmBlobPut(key: string, url: string, bytes: number) {
    if (mcDmBlobGet(key)) { try { URL.revokeObjectURL(url); } catch (e) { /* fine */ } return; }
    mcDmBlobs.push({ key: key, url: url, bytes: bytes || 0 });
    var total = 0, i;
    for (i = 0; i < mcDmBlobs.length; i++) total += mcDmBlobs[i].bytes;
    /* Never evict the one just added, however large: a single attachment over
       the whole budget must still be viewable. */
    while (mcDmBlobs.length > 1 && (mcDmBlobs.length > MC_DM_BLOB_MAX || total > MC_DM_BLOB_BYTES)) {
      var out = mcDmBlobs.shift()!;
      total -= out.bytes;
      try { URL.revokeObjectURL(out.url); } catch (e) { /* already gone */ }
    }
  }

  /* A runtime-fetched asset's URL, carrying its current cache key. The keys are
     stamped into nav.js (window.mcAssets), never into this file: a key written
     here would change comments.js, which would change comments.js's own key.
     Bare if nav.js has not arrived — an unkeyed URL still works, it is merely
     cacheable, and the ten-minute Pages TTL heals it. */
  function asset(name: string): string {
    var f = window.mcAsset;
    return f ? f(name) : name;
  }

  function mcBoot() {
  /* The boot object: the root's helpers the feature modules take, filled below
     once they exist; the modules' exports land on it too, and the few pieces
     of state more than one module writes live on it outright (B.x). */
  const B: Boot = Object.create(null) as Boot;
  /* The modules' functions the root calls (the router, the kit): bound after install. */
  let BLOCK_CONFIRM: any;
  let CATS: any;
  let MUTED_STORE: any;
  let NOTIF_CACHE: any;
  let SOCIAL_LABEL: Record<string, string>;
  let SOCIAL_ORDER: string[];
  let adminProfileEditor: (card: any, hash: any, prof: any) => any;
  let annotateMeta: (forPage?: any) => any;
  let annotateProfileMeta: (hash: string, card: HTMLElement) => void;
  let armBoardForm: () => any;
  let attachAuthorPicker: (input: any, actionLabel?: any) => any;
  let attachDraft: (ta: any, ctx: string, titleInput?: any, overwrite?: boolean) => any;
  let attachMentions: (textarea: any) => any;
  let blockedOut: (d: any) => any;
  let boardButtons: (labelBase: any, submit: any) => any;
  let boardPost: (payload: any, onSuccess: any) => any;
  let bookmarkToggle: (kind: any, ref: any, on: any) => any;
  let buildBoardForm: (withTitle: any, heading: any) => any;
  let catByKey: (key: any) => any;
  let commentNode: (c: any, pending: any, quoteCtx: any, reveal?: boolean) => any;
  let dmB64uEnc: (bytes: any) => any;
  let dmCacheSet: (n: any) => any;
  let dmClearKeys: () => void;
  let dmLabel: (hash: any, nick: any) => any;
  let dmPublishAndMigrate: (api: string, forKey: string) => Promise<boolean>;
  let dmScore: (q: any, name: any) => any;
  let dmSearchBox: () => any;
  let dmSeenLabel: (epoch: any) => any;
  let dmUnreadCheck: (force?: boolean) => any;
  let editProfile: (card: HTMLElement, p: Record<string, unknown>, done?: (p2: Record<string, unknown>) => void) => void;
  let ensureEmojiStyles: () => any;
  let ensureNacl: () => Promise<any>;
  let faithLabel: (code: any) => any;
  let faithProfileView: (code: string, detail: unknown) => Promise<{ headline: string; subline: string; note: string }>;
  let getMuted: () => any;
  let identityAction: (label: any, onClick: any) => any;
  let indexSearchBox: () => any;
  let isAdmin: () => any;
  let isBlocked: any;
  let isMember: () => any;
  let isMuted: (hash: any) => any;
  let keyFromFragment: () => any;
  let keyNudge: () => any;
  let loadMyProfile: () => any;
  let loginWithKey: (key: any) => any;
  let mcSocialIcon: (name: string) => SVGElement;
  let mdEditor: (textarea: any, titleInput?: any) => any;
  let mintIdentity: (faith: string, detail?: unknown, nick?: string) => Promise<{ key: string; hash: string; nickError?: string }>;
  let mountFaithPicker: (host: HTMLElement, init: { code?: string | null; detail?: unknown; allowClear?: boolean; legend?: string }, onChange: (sel: { code: string; detail: unknown }) => void) => void;
  let myDmKeypair: () => any;
  let notifCacheSet: (n: any) => any;
  let notifUnreadCheck: (force?: boolean) => any;
  let permalinkFor: (c: any, ctx: any) => any;
  let postMenu: (opts: any) => any;
  let armHold: (node: any, open: (at: any) => void, opts?: any) => any;
  let openActs: (spec: any) => any;
  let openImage: (src: string, filename: string) => void;
  let reactLoadMine: (target: any, ids: any[]) => any;
  let reactMine: (target: any, id: any) => string;
  let reactRegister: (target: any, id: any, host: any, seed: any, paint?: any) => any;
  let reactSend: (target: any, id: any, emoji: any) => any;
  let profileFaith: (p: Record<string, unknown>) => [string, unknown];
  let profileHref: (hash: any) => any;
  let quoteInto: (c: any, excerpt: any, url: any) => any;
  let renderButtons: () => any;
  let renderIdentity: () => any;
  let scriptureDecor: (a: any, url: any) => any;
  let searchSnippet: (snip: any) => any;
  let selectionInPost: (c: any) => any;
  let setBlock: (hash: any, on: any, done?: any) => any;
  let setStatus: (text: any) => any;
  let socialCfg: () => Promise<any>;
  let socialRead: () => any;
  let startEdit: (c: any, article: any) => any;
  let syncMutedUp: () => any;
  let syncMyProfile: (p: Record<string, unknown> | null) => void;
  let toggleMute: (hash: any) => any;
  let topicAdminCorner: (topic: any, curCat: any) => any;
  let truncate: (s: any, n: any) => any;
  let viewCat: (key: any) => any;
  let viewFeed: () => any;
  let viewInbox: () => any;
  let viewIndex: () => any;
  let viewJoin: (what: any) => any;
  let viewJournal: () => any;
  let viewJournalArticle: (id: any) => any;
  let viewNoSuchPage: () => any;
  let viewNotifications: () => any;
  let viewPost: (id: any) => any;
  let viewProfile: (hash: any) => any;
  let viewProfileByHandle: (handle: any) => any;
  let viewRecent: (p: any) => any;
  let viewSaved: (p: any) => any;
  let viewSearch: () => any;
  let viewTopic: (id: any) => any;
  let wallComposer: (kind: string, extra: Record<string, unknown>, onDone: (row: unknown) => void) => HTMLElement;
  let wallInfiniteList: (fetcher: (cursor: unknown) => Promise<unknown>, opts?: Record<string, unknown>) => { wrap: HTMLElement };
  let wallMediaNode: (mediaKey: any, post: any) => any;
  let wallPostNode: (p: unknown, expand?: boolean) => HTMLElement;
  let watchToggle: (topicId: any) => any;
  if (mcDown) { try { mcDown(); } catch (e) { /* half-torn is still torn */ } mcDown = null; }
  var epoch = ++MC_EPOCH;
  var bootCtl = new AbortController();
  var bootSig = bootCtl.signal;
  var liveStreams: any[] = [];
  function stale() { return epoch !== MC_EPOCH; }
  mcDown = function () {
    MC_EPOCH++;
    window.mcKit = undefined;
    try { bootCtl.abort(); } catch (e) { /* already */ }
    liveStreams.forEach(function (c) { try { c.abort(); } catch (e) { /* already */ } });
    liveStreams.length = 0;
  };

  var API = '/api/comments';
  /* The librarian's door and its fixed pseudo-identity (moved here from merecat.ts on
     2026-09-16, P2-5: merecat is a lazy module and every eager module binds the bot's
     hash). Mentionable in posts and comments (type @merecat), never DMable, summoned
     server-side; the hash has no possible key, so nobody can post as it. */
  var MERECAT_API = '/api/merecat';
  var MERECAT_BOT_HASH = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc';
  var SITEKEY = '0x4AAAAAAD8IYH9_xQ0HE0yB';
  var STORAGE = 'mc-comment-key';

  /* The scriptorium rank ladder: a member's standing by total live forum posts.
     Thresholds ascend; rankFor returns the highest one reached. The count itself
     rides each post and the profile from the worker (postCountsFor). */
  /* The rank ladder is the first slice migrated to the PureScript domain layer
     (Domain.Rank): the kernel computes rank, through window.mcCore. See CLAUDE.md. */
  function rankFor(n: any) {
    return window.mcCore!.rankFor(n);
  }
  function rankLine(posts: any) {
    return window.mcCore!.rankLine(posts);
  }


  function displayName(hash: any) {
    return window.mcCore!.displayName(hash);
  }

  function pagePath() {
    var p = location.pathname;
    if (p.slice(-1) === '/') p += 'index.html';
    if (p.slice(-5) !== '.html') p += '.html';
    return p;
  }

  /* The comments section this boot speaks for. Null = the page's own path (an
     article page: the key and the permalink are one). The journal view sets
     both before it mounts a section under an article, where they differ: the
     API key is 'journal:<id>', the permalink '/journal.html?a=<id>'. Declared
     inside the boot on purpose — a soft navigation rebuilds them with the page. */
  B.COMMENTS_KEY = null;
  B.COMMENTS_HREF = null;
  function pageKey() { return B.COMMENTS_KEY || pagePath(); }
  function pageHref() { return B.COMMENTS_HREF || pagePath(); }

  function el(tag: string, cls?: string | null, text?: string | number | null): any {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text as string;
    return node;
  }

  /* Inline markup, parsed left-to-right in one pass and built ONLY from
     createElement + text nodes (never innerHTML), so nothing a user writes can
     inject markup. Precedence: **bold**, then *italic*, then a link written
     [text](url) or as a bare URL, then a :shortcode: emoji. Only http(s) URLs
     are ever linkified, so javascript: and data: (and any stray marker) stay
     inert text; a same-site link goes straight through, an off-site one is
     routed via the away.html warning page (see appendRich). The ONLY images are
     :shortcode: emoji resolved against a fixed whitelist to a same-origin path
     (CUSTOM_EMOJI); an unknown :token: stays literal text, so a body can never
     name an arbitrary image source. */
  /* The scripture map (BIBLE), the inline grammar (INLINE_BASE) and the
     matcher spliced from them (INLINE_MD) went with the frozen renderer in
     P1 (2026-09-18): app/richtext.ts holds the living copies, and these were
     read by nothing else here. Sixty-nine lines, every one of them a twin. */

  /* Append rich inline text to a node: the marked spans above become <strong>,
     <em>, and same-site <a> nodes, everything else plain text. Emphasis nests
     (a link inside bold works) by recursing on the strictly-shorter inner text.
     Shared by the body renderer and each quoted/list line. */
  /* The living renderer is app/richtext.ts (window.mcRich) and always has been
     the one that runs: the boot waits for the bundle, so the plain-mode copy
     that sat here rendered for nobody. Deleted with P1 (2026-09-18) — the law
     is CLAUDE.md's "never re-inline a copy", and a frozen twin of the body
     renderer is the largest clone the codebase had (CODEBASE.md measured it at
     78.8% of richtext.ts). */
  function appendRich(target: HTMLElement, str: any, plain?: boolean): any {
    return window.mcRich!.appendRich(target, str, plain);
  }

  /* Render a body as text (trusted links clickable), with runs of lines that
     begin with ">" drawn as a blockquote — the quoting convention the Quote
     button writes and anyone may type by hand. Built entirely from text nodes
     and anchors, never innerHTML, so a body can never inject markup. Use this
     in place of a plain textContent wherever a user body is shown. */
  function fillBody(node: HTMLElement, text: any, plain?: boolean): any {
    return window.mcRich!.fillBody(node, text, plain);
  }

  /* An author's visible name: the custom nick when set, the assigned pseudonym
     otherwise, always a link to the profile. Anonymous authors have no profile
     and stay plain text. With a nick set, the assigned name rides along as a
     muted, equally-clickable line (withSub), so the authoritative identifier
     is never lost. Text goes through el()/textContent, never innerHTML. */
  function authorNode(hash: any, nick: any, withSub: any, faith?: any, posts?: any) {
    if (!hash) return el('span', 'comment-author', 'Anonymous');
    var wrap = el('span', 'comment-author');
    var primary = el('a', 'comment-author-link', nick || displayName(hash));
    primary.href = profileHref(hash);
    /* ONE quiet line (the readability standard): the assigned pseudonym and
       the exact post count ride the link's title (and the profile page) —
       the old stacked sub/faith/rank lines are gone. withSub now gates only
       the tooltip's pseudonym half. */
    var tip: string[] = [];
    if (withSub && nick) tip.push(displayName(hash));
    if (posts != null) tip.push((Number(posts) || 0) + ' posts');
    if (tip.length) primary.title = tip.join(' · ');
    wrap.appendChild(primary);
    /* Faith + rank: dim inline suffixes beside the name (CSS supplies the `·`
       separators as pseudo-content, so textContent stays clean). Rank shows
       the LABEL alone — the count lives in the tooltip. */
    var fl = faith && faithLabel(faith);
    if (fl) wrap.appendChild(el('span', 'comment-faith', fl));
    if (posts != null) wrap.appendChild(el('span', 'comment-faith comment-rank', rankFor(Number(posts) || 0)));
    return wrap;
  }

  function browserTz() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }

  /* A dual-stack browser reaches us on only one address family, so the other
     stays invisible to the server. So we ask two single-family echoes (run by
     Cloudflare, CORS-open) what address each family sees and send them along,
     so a ban can later close both doors. Best-effort and time-boxed: if an echo
     is slow or down we simply lack that family and the post proceeds anyway. */
  /* One family can be genuinely absent: a v4-only network cannot reach
     ipv6.icanhazip.com AT ALL. The browser logs that failed load as a console
     ERROR from its own network stack, before any promise settles, so the
     .catch below cannot silence it — every v6-less reader takes a doomed
     DNS+connect on each boot and each post, and every headless suite's
     console gate fails on it. So remember a family that had no road and skip
     it for a day. Only a real refusal is remembered, never an abort (a slow
     link must not cost a reader their address for a day); a success clears
     the mark at once, so gaining IPv6 heals on the next successful call.
     Blocked storage falls back to always trying — the old behaviour exactly. */
  var ALTIP_SKIP_MS = 86400000;
  function altIpSkipped(fam: string) {
    try {
      var t = Number(localStorage.getItem('mc-altip-fail:' + fam) || 0);
      if (!t) return false;
      if (Date.now() - t < ALTIP_SKIP_MS) return true;
      localStorage.removeItem('mc-altip-fail:' + fam);
    } catch (e) { /* blocked storage: always try */ }
    return false;
  }
  function altIpMark(fam: string, failed: boolean) {
    try {
      if (failed) localStorage.setItem('mc-altip-fail:' + fam, String(Date.now()));
      else localStorage.removeItem('mc-altip-fail:' + fam);
    } catch (e) { /* blocked storage: nothing to remember */ }
  }
  function collectAltIps() {
    ['ipv4', 'ipv6'].forEach(function (fam) {
      if (altIpSkipped(fam)) return;
      var ctl = ('AbortController' in window) ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl!.abort(); }, 2000) : null;
      fetch('https://' + fam + '.icanhazip.com', ctl ? { signal: ctl.signal } : {})
        /* A non-ok RESPONSE is not a missing road — the host answered — so it
           leaves the mark alone rather than banking a day's skip. */
        .then(function (r) { return r.ok ? r.text() : ''; })
        .then(function (txt) {
          var ip = String(txt || '').trim();
          if (ip && ip.length <= 45 && /^[0-9a-fA-F:.]+$/.test(ip)) {
            (state.altIps as any)[fam] = ip;
            altIpMark(fam, false);
          }
        })
        .catch(function (e: any) {
          if (!e || e.name !== 'AbortError') altIpMark(fam, true);
        })
        .finally(function () { if (timer) clearTimeout(timer); });
    });
  }

  /* Carrier-grade NAT (100.64.0.0/10) is shared by many customers, so the
     drawer warns before an admin bans such a v4. */
  function isSharedV4Client(ip: any) {
    var m = /^(\d{1,3})\.(\d{1,3})\./.exec(ip || '');
    return !!m && +m[1] === 100 && +m[2] >= 64 && +m[2] <= 127;
  }

  /* The read transport moved to app/transport.ts (P1, 2026-09-17): the bounded
     retry with its per-attempt timeout, the fresh-bypass pair, freshParam and
     the two store-backed reads all live in the shell bundle now, and these six
     names are the classic client's doors to them — every caller in client/*
     keeps calling the name it always called. Reached through the shell's
     window, never by import: client/ is a SEPARATE esbuild graph, and an
     import here would bundle a second copy of app/store.ts (two caches, one
     invalidating nothing). The boot waits for the shell, so mcTransport
     always stands by the time any of these runs. */
  var txKeyed = false;
  function tx() {
    var t = window.mcTransport!;
    /* freshParam's key is THIS boot's state, handed over as a live getter the
       first time anything actually reads — not at boot top: under ?app=0 the
       client boots without waiting for app.js, and a hard dereference there
       would be a new way to fail where today only an actual read can. By the
       time one runs, the shell stands (the same requirement window.mcCore
       already carries). */
    if (t && !txKeyed) { txKeyed = true; t.configure({ key: function () { return state.key || ''; } }); }
    return t;
  }
  function fetchRetry(url: string, opts: RequestInit | undefined, delays: number[], onRetry?: () => void): Promise<Response> {
    return tx().fetchRetry(url, opts, delays, onRetry);
  }

  /* ---- The shared read budget: one brain over every polling limb. ----
     Each quiet endpoint draws from a single per-IP server bucket (READ_LIMIT,
     120 reads a minute). A page can keep several background polls alive at
     once — a resume watching a thread grow, the reconciler guarding a live
     answer, a recovery poll after a dropped stream, the two unread badges —
     and the reader's own clicks (opening Past conversations, a thread) draw
     from that very same bucket. Cadences tuned in isolation cannot feel one
     another and can sum past the ceiling, throttling the reader through no
     fault of theirs. So the pollers share one sense of pressure here: every
     polled read is stamped in a rolling minute, a throttle felt ANYWHERE eases
     them all at once, and a poll about to fire stretches its own gap when the
     minute is nearly full — keeping background traffic clear of the ceiling so
     the reader's own reads always have room to land. A page reload starts this
     ledger empty while the server's window lives on, so the reactive ease (any
     429, from any poller or click) is the true safety net; the ledger only
     smooths the steady state. */
  var READ_CEIL = 120;                // the server bucket: reads per minute per member (keep in step with wrangler.jsonc READ_LIMIT)
  var readStamps: any[] = [];                // times of recent polled reads
  var readEaseUntil = 0;              // a throttle anywhere eases every poller until here
  function readTrim(now: any) { while (readStamps.length && readStamps[0] <= now - 60000) readStamps.shift(); }
  function readMark() { var now = Date.now(); readTrim(now); readStamps.push(now); }
  function readEase() { readEaseUntil = Date.now() + 15000; }
  function readThrottled(d: any) { return !!(d && d.error && /too many|slow down/i.test(String(d.error))); }
  /* The gap a background poll honours before its next tick: its own base
     cadence, stretched while a throttle is easing everyone or the rolling
     minute is within two of the ceiling, so contention slows the whole body
     as one and the reader's reads keep their headroom. A quiet page leaves the
     base untouched, so a lone poll stays as snappy as it was tuned to be. */
  function readPace(base: any) {
    var now = Date.now();
    readTrim(now);
    var gap = base;
    if (now < readEaseUntil) gap = Math.max(gap, readEaseUntil - now, 8000);
    if (readStamps.length >= READ_CEIL - 2) gap = Math.max(gap, 12000);
    return gap;
  }

  /* Timestamps are stored as UTC epochs; toLocaleString renders them in each
     reader's own timezone, date and time together. */
  function fmtDateTime(epoch: any) {
    return new Date(epoch * 1000).toLocaleString('en-US',
      { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  /* Compact timestamps for post heads and list rows (the readability standard):
     today -> '2:49 PM', this year -> 'Jul 31', older -> 'Jul 2025'. Consumers
     put the full fmtDateTime on the title attribute; prose sentences keep the
     full form. */
  function fmtTimeCompact(epoch: any) {
    var d = new Date(epoch * 1000), now = new Date();
    if (d.toDateString() === now.toDateString())
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    if (d.getFullYear() === now.getFullYear())
      return d.toLocaleString('en-US', { month: 'short', day: 'numeric' });
    return d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
  }

  function sha256hex(text: any): Promise<string> {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (x) {
        return ('0' + x.toString(16)).slice(-2);
      }).join('');
    });
  }

  function jsonPost(body: unknown): RequestInit {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  }
  function getKey() {
    try { return localStorage.getItem(STORAGE) || ''; } catch (e) { return ''; }
  }
  function setKey(key: any) {
    dropKeyCaches();
    try { localStorage.setItem(STORAGE, key); } catch (e) {}
    setMyId('');            // the public id belongs to the OLD key: never carry it over
    state.adminHint = false;
  }
  function dropKeyCaches() {
    if (typeof dmClearKeys === 'function') dmClearKeys();
    if (window.mcStore) { if (window.mcStore.forget) window.mcStore.forget(); else window.mcStore.invalidate(); }
    try {
      localStorage.removeItem('mc-admin');
      ['mc-dm-unread', 'mc-notif-unread', 'mc-muted', 'mc-dm-verified', 'mc-key-nudged', 'mc-key-boots', 'mc-my-prof']
        .forEach((k) => localStorage.removeItem(k));
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var lk = localStorage.key(i);
        if (lk && lk.slice(0, 9) === 'mc-draft:') localStorage.removeItem(lk);
      }
    } catch {}
    mcPrefsFor = mcPubkeyFor = null;
    window.mcPrefs = undefined;
    state.profile = null;
    state.myNick = '';
    while (mcDmBlobs.length) { try { URL.revokeObjectURL(mcDmBlobs.pop()!.url); } catch {} }
  }
  function clearKey() {
    dropKeyCaches();
    try { [STORAGE, 'mc-my-id', 'mc-faith-v2', 'mc-faith-d2', 'mc-push-owner', 'mc-push-resub'].forEach((k) => localStorage.removeItem(k)); } catch {}
    state.key = '';
    setMyId('');
    state.adminHint = false;
    state.myAdmin = false;
    if (window.mcLive && window.mcLive.member) { try { window.mcLive.member.disable(); } catch (e) {} }
    if (window.mcBroadcastLogout) { try { window.mcBroadcastLogout(); } catch (e) {} }
  }
  /* What this device last heard from the server about this key's admin status
     (loadMyProfile writes the flag, setKey and clearKey drop it): the pre-load
     hint authSig carries, read once per boot. */
  function lastAdminAnswer() {
    try { return localStorage.getItem('mc-admin') === '1'; } catch (e) { return false; }
  }
  function purgeAuth() {
    state.key = '';
    dropKeyCaches();
    state.myHash = '';
    state.myAdmin = false;
    state.adminHint = false;
    state.profileLoaded = true;
    if (window.mcLive && window.mcLive.member) { try { window.mcLive.member.disable(); } catch (e) {} }
    try { document.querySelectorAll('.mc-dialog-scrim').forEach(function (n) { n.remove(); }); } catch (e) {}
    try { if (window.mcSheet && window.mcSheet.close) window.mcSheet.close(); } catch (e) {}
    if (BOARD && section.isConnected) {
      if (!/\/(admin|inbox|messages|profile|merecat|merecat-ai)\.html$/i.test(location.pathname || '')) routeSafe();
    } else if (!BOARD && state.started && section.isConnected) {
      load();
    }
  }

  /* ---- The two identities, which are NOT the same thing (2026-09-19) -------
     A member has an ACCOUNT hash (SHA-256 of their key, D1's primary key, what
     the hub authenticates and shards on) and a PUBLIC id (the pubid the worker
     mints with its pepper, the only one that crosses the wire on a served row).
     Before the L3 flip they were the same string and one variable did both
     jobs; after it they are different, and every place that used the wrong one
     failed SILENTLY — a reader became a stranger to their own conversation
     (their own messages drawn as the other party's, the thread titled with
     their own name, a pair's E1 words unopenable because the "other" member
     resolved to themselves) and their live socket subscribed to a scope the
     worker never publishes to. So they are two names here, and neither is
     computed where the other belongs:

       state.myHash — the PUBLIC id. The server's word (/prefs `me`), cached
                      beside the key. Compared against every served row. The
                      client CANNOT compute it: the pepper is the worker's.
       myRoute()    — the ACCOUNT hash. sha256hex(key), used for the hub's
                      `?h=` shard hint and its `user:` scope and NOTHING else
                      (pure.ts admits a `user:` scope only when it equals the
                      key's own hash). It is a private channel to a worker that
                      already holds the key, never a published identity. */
  var MYID = 'mc-my-id';
  function getMyId() {
    try { return localStorage.getItem(MYID) || ''; } catch (e) { return ''; }
  }
  function setMyId(id: unknown) {
    var v = (typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)) ? id : '';
    state.myHash = v;
    try { if (v) localStorage.setItem(MYID, v); else localStorage.removeItem(MYID); } catch (e) {}
  }
  /* The account hash, for hub routing only — derived from the secret on
     demand and never stored. Not cached: mcLive.member.enable already ignores
     a repeat of the scope it holds, so this digest is paid about once per
     sign-in, and one SHA-256 of a short string is cheaper than the bytes a
     cache costs in the bundle. */
  function myRoute(): Promise<string> {
    return state.key ? sha256hex(state.key) : Promise.resolve('');
  }
  /* Resolve this identity's PUBLIC id before anything renders. The cache makes
     it free on every load after the first; a miss asks the server and waits,
     because rendering with the wrong id is worse than rendering a moment
     later. A failure leaves it empty — "not me anywhere", which reads as a
     logged-out view — rather than guessing with the account hash, which reads
     as a confident lie. */
  function resolveMyId(): Promise<string> {
    if (!state.key) { setMyId(''); return Promise.resolve(''); }
    var cached = getMyId();
    if (cached) { state.myHash = cached; return Promise.resolve(cached); }
    return loadPrefs().then(function () { return state.myHash || ''; });
  }
  function makeKey() {
    var bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode.apply(null, bytes as unknown as number[]))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /* ---- End-to-end-encrypted DM crypto (TweetNaCl, loaded on demand) ---------
     Each identity derives an X25519 keypair deterministically from the secret
     behind its localStorage key, so nothing new is stored and carrying the key to
     another browser reproduces the same keypair. Only the PUBLIC half is ever
     published (/dm/pubkey). A message is sealed with the pair's shared secret
     X25519(mine, theirs), which both sides compute identically — so one
     ciphertext is opened by the recipient AND re-read later by the sender. The
     server only ever holds the opaque "E1.<nonce>.<ct>" blob and cannot decrypt.
     nacl is tweetnacl's nacl.min.js (npm, written by scripts/vendor.ts),
     injected once on first use. */
  var NACL_SRC = asset('tweetnacl.min.js');
  /* Publish my public key once per session (idempotent server-side). Fired when
     an identity goes live, so any active member is reachable for an encrypted DM. */

  function ensureMyPubkey() {
    if (!state.key || !state.myHash || mcPubkeyFor === state.key) return;
    var forKey = state.key;
    mcPubkeyFor = forKey;
    ensureNacl().then(function () {
      return dmPublishAndMigrate(API, forKey);
    }).then(function (ok: any) { if (!ok) { if (mcPubkeyFor === forKey) mcPubkeyFor = null; } })
      .catch(function (_err: any) { if (mcPubkeyFor === forKey) mcPubkeyFor = null; });
  }
  function fmtSecs(s: any) {
    s = Math.max(0, Math.floor(Number(s) || 0));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  var section = document.querySelector('section[data-comments], section[data-board]') as HTMLElement;
  if (!section) return;
  var BOARD = section.hasAttribute('data-board');

  var state: any = {
    key: getKey(),
    myHash: '',
    myNick: '',
    profile: null,
    myAdmin: false,
    adminHint: lastAdminAnswer(),
    profileLoaded: false,
    started: false,
    tokenWait: null,
    anonAllowed: false,
    altIps: { ipv4: '', ipv6: '' },
    dmView: null,   // set by viewDm: the open thread's live drop-in hook
    profilePresence: null,   // set by McProfile: the open profile's presence line
  };


  /* ---- Turnstile. Loaded lazily, challenge run only at post time so the
     token cannot expire while a long comment is being written. ---- */

  /* Render (or re-render) the invisible widget into the current view's slot.
     Idempotent and safe to call repeatedly: it keeps a widget that is still live
     in the DOM and only (re)renders when there is none, or when the one we had
     was torn out with its old composer/view. This is the load-bearing fix for
     the SPA: once the Turnstile script is loaded (page-wide, it lives on
     document.head), any later boot/view has a fresh boot-scoped `state`
     (a fresh state) but window.turnstile already exists — without an explicit
     re-render here the widget was never created for the new view and every
     getToken() timed out ("Verification is taking a moment to load"). */
  /* One host for the life of the document. `data-mc-app` is the shell's own
     marker for furniture that must survive a <main> swap (the progress bar and
     the audio dock use it), so the widget is built once and never churned.
     It shows nothing unless Turnstile asks for a human check, at which point
     before-interactive-callback brings it forward. */
  /* The host's stylesheet, injected the moment the host exists and by nothing
     else. It used to ride in ensureDmStyles(), which only the DM, wall and
     board-media paths inject — so on the profile view the frame had no rule
     at all and stood at the iframe default of 300×150, opaque white in a dark
     theme (2026-09-09: "an out-of-place white box" on the first open of
     Profile). A rule that can be absent while its element is present will be. */
  function ensureTsStyles() {
    if (document.getElementById('mc-ts-css')) return;
    var css = '' +
      /* The single Turnstile host. It is REAL: on screen, laid out, opaque,
         interactable. The previous version parked it at left:-9999px with
         opacity:0 and pointer-events:none, which is the one thing a challenge
         container must never be — Cloudflare's widget hides ITSELF through
         appearance:'interaction-only', and an invisible cross-origin challenge
         iframe in an installed iOS web view is a document that gets taken away
         (2026-09-08: the app died about a second after every mount, with no
         pagehide and no error). So the host is a normal fixed element pinned
         to the bottom edge with nothing visible in it until the widget decides
         otherwise, and `.on` only lifts it clear of the composer so a human
         check can actually be reached. */
      '.mc-ts-frame{border:0;width:300px;max-width:100vw;height:0;display:block}' +
      '.mc-ts-host.on .mc-ts-frame{height:70px}' +
      '.mc-ts-host{position:fixed;left:50%;transform:translateX(-50%);bottom:0;' +
      'z-index:9998;line-height:0;transition:bottom .15s ease}' +
      '.mc-ts-host.on{bottom:calc(env(safe-area-inset-bottom,0px) + 84px);' +
      'padding:10px;border-radius:12px;line-height:normal;' +
      'background:var(--surface,#fffdf7);box-shadow:0 4px 20px rgba(0,0,0,.3)}';
    var st = el('style');
    st.id = 'mc-ts-css';
    st.textContent = css;
    document.head.appendChild(st);
  }
  function tsHost() {
    ensureTsStyles();
    /* Only the document's own host counts. A view that rendered a
       `.mc-ts-host` of its own inside <main> (the Lit profile did, until
       2026-09-09) was found first, took the frame, and lost it with the next
       swap — leaving a handle that read as mounted with nothing behind it. */
    var h = document.querySelector('body > .mc-ts-host[data-mc-app]') as HTMLElement;
    if (h) return h;
    h = el('div', 'mc-ts-host');
    h.setAttribute('data-mc-app', '');
    document.body.appendChild(h);
    return h;
  }
  /* The frame, if it is still in the document. A handle to an iframe that
     something tore out is worse than none: it reads as "mounted" and every
     wait on it runs to its timeout. */
  function tsFrameLive() {
    return !!(mcTsFrame && mcTsFrame.isConnected && mcTsFrame.contentWindow);
  }
  /* Is the challenge mounted and able to answer? Either road counts. */
  function tsMounted() {
    return (mcTsFrameReady && tsFrameLive()) || (!!window.turnstile && mcTsWidget !== null);
  }
  /* Build the isolating frame once. If it cannot report itself ready within a
     few seconds — blocked, offline, an engine that will not run it — the
     in-page widget takes over, which is exactly the behaviour that shipped
     before this, so the frame is only ever an improvement or a no-op. */
  function tsEnsureFrame() {
    if (mcTsFell) return;
    if (mcTsFrame) {
      if (mcTsFrame.isConnected) return;
      /* Torn out of the document — a swapped host, a view that owned it. The
         old handle would sit "ready" for ever with nobody behind it. */
      trace('turnstile: frame was torn out -> rebuilding');
      mcTsFrame = null;
      mcTsFrameReady = false;
      mcTsToken = null;
      mcTsArmed = false;
    }
    var f = document.createElement('iframe');
    f.className = 'mc-ts-frame';
    f.title = 'Verification';
    f.setAttribute('aria-hidden', 'true');
    f.src = asset('turnstile.html');
    mcTsFrame = f;
    tsHost().appendChild(f);
    trace('turnstile: isolating frame requested');
    window.setTimeout(function () {
      if (mcTsFrameReady || mcTsFell) return;
      trace('turnstile: frame never readied -> in-page widget');
      mcTsFell = true;
      renderTurnstileWidget();
    }, 6000);
  }
  /* The in-page widget: the fallback road only. */
  function renderTurnstileWidget() {
    if (!window.turnstile) return;
    var slot = tsHost();
    if (mcTsWidget !== null && slot.querySelector('iframe:not(.mc-ts-frame)')) return;
    /* The mount is the challenge, so it is the moment worth naming. Without
       this crumb the ring showed a view rendering and a document dying a
       second later with nothing in between to connect them. */
    trace('turnstile: mounting the widget');
    try {
      /* execution:'execute' is GONE, and that is the whole point (2026-09-08).
         With it, the challenge only ran when turnstile.execute() was called —
         and in the installed iOS app that call took the page down: the document
         was replaced with no pagehide, no error, and no token, which is a web
         view being killed rather than anything navigating. Warming it earlier
         only moved the crash to a nicer moment; it still flashed white while
         the reader was typing.

         Default execution ('render') runs the challenge as the widget MOUNTS,
         through the ordinary embedded path rather than an on-demand
         interstitial, and hands the token to `callback`. Nothing ever calls
         execute() now.

         appearance:'interaction-only' stays: the widget shows nothing unless a
         human check is genuinely needed, so composers look exactly as before. */
      mcTsArmed = true;   // in render mode the mount IS the challenge: one is running now
      mcTsWidget = turnstile.render(slot, {
        sitekey: SITEKEY,
        appearance: 'interaction-only',
        'before-interactive-callback': function () {
          /* A human check is wanted: bring the widget where it can be reached.
             Without this it would sit invisible at the foot of the body and the
             reader would simply never be able to finish. */
          trace('turnstile: interaction wanted');
          tsHost().classList.add('on');
        },
        'after-interactive-callback': function () { tsHost().classList.remove('on'); },
        callback: function (token: any) {
          /* Tokens are single-use, so this is a one-deep queue: held until a
             submit spends it, after which reset() earns the next one. */
          mcTsToken = { token: token, at: Date.now() };
          mcTsArmed = false;   // it has answered; only a reset earns the next
          trace('turnstile: token ready');
          if (state.tokenWait) { state.tokenWait.resolve(token); state.tokenWait = null; }
        },
        'error-callback': function () {
          /* Crumb it here, not only on the tokenWait path: a refusal that
             happens while WARMING has no waiter to reject, so it used to leave
             no trace whatsoever — and "no token and no reason" is the hardest
             possible thing to diagnose from a phone. */
          trace('turnstile: challenge refused');
          mcTsToken = null;
          mcTsArmed = false;
          if (state.tokenWait) { state.tokenWait.reject(new Error('challenge failed')); state.tokenWait = null; }
          return true;
        },
        'expired-callback': function () { mcTsToken = null; },
        /* Never re-run the challenge on a timer, and never retry a failed one
           on a loop — see docs/turnstile.html for why. Token freshness is
           getToken()'s business, at the moment of the press. */
        'refresh-expired': 'never',
        retry: 'never',
      });
    } catch (e) { mcTsArmed = false; /* a double-render into the same slot throws; ignore */ }
  }

  function loadTurnstile() {
    /* The gate lives HERE, on the one road every mount takes, not only in
       warmToken(): four views were still calling this directly as they opened
       (the board form, the profile, the feed composer, the page comments —
       2026-09-09), which bypassed the sparing entirely and ran the challenge
       for a member who had merely arrived. Whoever asks, a spared identity
       mounts nothing; an unknown one is asked about first. */
    if (tsSpared()) return;
    if (tsSpared() === null) {
      tsSkipCfg().then(function (spare: boolean) {
        tsSparedIs(spare);
        if (spare) { trace('turnstile: spared, nothing mounted'); return; }
        loadTurnstile();
      });
      return;
    }
    /* The isolated frame is the road. The parent page never loads Cloudflare's
       script at all unless the frame has failed — that script is what mounts
       the challenge, and the challenge is what was taking the document. */
    if (!mcTsFell) { tsEnsureFrame(); return; }
    if (window.turnstile) { renderTurnstileWidget(); return; }
    if (document.getElementById('mc-ts-script')) return;   // loading; onload renders
    (window as any).__mcCommentsTs = function () { renderTurnstileWidget(); };
    var script = document.createElement('script');
    script.id = 'mc-ts-script';
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?onload=__mcCommentsTs&render=explicit';
    script.async = true;
    script.onerror = function () { state.tsError = true; };
    document.head.appendChild(script);
  }

  /* Get a fresh Turnstile token. The widget loads lazily and asynchronously, so a
     reader who clicks Post/Send the instant a composer opens once hit a bare
     "still loading" refusal and had to refresh. Now the click ensures the script
     is loading and WAITS for the widget to be ready (up to ~10s, polling), then
     runs the challenge — so the button just works after a brief beat instead of
     failing. Only a genuine load failure or a real timeout rejects. */
  /* ---- Warming the challenge, so it never runs at the moment of commitment.
     The live evidence (2026-09-08, the owner's crumb ring): the FIRST submit
     wrote `turnstile: execute`, then `turnstile: token ok` never arrived and
     the document was replaced WITHOUT a pagehide — the signature of the
     challenge platform navigating the web view, not of anything this code does.
     A second press always worked, because by then the challenge had run.

     So the challenge is now asked for when the reader FOCUSES a composer —
     before a word is typed, when nothing is at stake — and the press spends the
     token that is already waiting. If the challenge still disturbs the page it
     does so at the harmless moment, and the draft guard covers even that.

     A Turnstile token is single-use server-side, so this is a one-deep queue,
     never a reusable cache: taking it clears it, and a fresh one is warmed
     behind. Tokens are good for a few minutes; an older one is discarded rather
     than spent on a request that would be refused. */
  var TOKEN_FRESH_MS = 240000;
  /* Warming is "mount the widget": in render mode the mount IS the challenge,
     and the token arrives on the callback. An earlier note here claimed that
     therefore none of this could take the page down. That was wrong, and the
     crumb ring said so: the installed app kept dying about a second after the
     mount. The mount is not free — it is the challenge — so it happens on the
     reader's first touch of a composer and nowhere else. Never on merely
     opening a view. */
  function warmToken() {
    if (!state.key) return;
    if (tsSpared()) return;                    // nothing to warm; nothing to mount
    if (mcTsToken && Date.now() - mcTsToken.at < TOKEN_FRESH_MS) return;
    trace('turnstile: warming');
    /* Mounted, holding nothing, and nothing running: the widget answered once
       and has been idle ever since. loadTurnstile would find the frame already
       in the document and return, so the warm was a no-op — which is what the
       ring showed between a spent widget and every press that followed it.
       reset() is the one road that earns another token. */
    if (tsMounted() && !mcTsArmed) { ensureFreshToken(); return; }
    loadTurnstile();   // which asks the server first whether this reader needs one at all
  }
  /* After a token is spent (or expires) ask the widget for another. reset()
     re-runs the challenge and fires `callback` again — so from here until it
     answers, one IS running. */
  function ensureFreshToken() {
    try {
      if (mcTsFrameReady && tsFrameLive()) {
        mcTsFrame!.contentWindow!.postMessage({ mcTs: 'reset' }, location.origin);
        mcTsArmed = true;
        return;
      }
      if (window.turnstile && mcTsWidget !== null) { turnstile.reset(mcTsWidget); mcTsArmed = true; }
    } catch (e) { /* the next warm re-renders it */ }
  }
  /* THE one road a token leaves by. A Turnstile token is single-use, so taking
     it and earning the next one are a single act — and while they were written
     out at each spend site, the third site was written without the second
     half. A press that beat the warm installed a waiter, the challenge
     answered it, and the widget was never reset: with 'refresh-expired' and
     'retry' both 'never', nothing would ask it again for the life of the
     document. The owner's ring, 2026-09-19: "token ready"/"token ok" at the
     first press, then "token wanted" → "token timed out" for every press
     after. One function now, and the sweep in tests/js/turnstile_warm holds
     every future spend to it. */
  function spendToken(t: string) {
    mcTsToken = null;
    mcTsArmed = false;
    setTimeout(ensureFreshToken, 0);
    return t;
  }
  /* And the structural net, so coverage is not a list anyone has to maintain.
     Turnstile guards SIX actions, not one: a page/book comment, a forum post,
     a feed post, a direct message, a profile save and an avatar upload. Wiring
     the warm into mdEditor covered the four that are composers and MISSED the
     profile editor entirely, which is exactly the kind of gap a per-site list
     grows. `.ts-slot` is the widget's own mount point, so its presence is the
     honest test of "a challenge will be needed on this view" — and any gated
     surface added later is covered the day it mounts its slot, not the day
     someone remembers this file. */
  document.addEventListener('focusin', function (e: any) {
    var t = e.target;
    if (!t || !t.tagName) return;
    var tag = t.tagName;
    if (tag !== 'TEXTAREA' && !(tag === 'INPUT' && /^(text|search|url|email|)$/.test(t.type || ''))) return;
    if (!document.querySelector('.ts-slot')) return;   // nothing gated on this view
    warmToken();
  }, { signal: bootSig });

  /* The frame speaks; this listens. Boot-scoped, because it resolves THIS
     boot's pending token wait — the frame itself is page-scoped and outlives
     every one of these. */
  window.addEventListener('message', function (e: any) {
    if (e.origin !== location.origin) return;
    var d = e.data;
    if (!d || !d.mcTs) return;
    if (!mcTsFrame || e.source !== mcTsFrame.contentWindow) return;
    if (d.mcTs === 'ready') { mcTsFrameReady = true; mcTsArmed = true; trace('turnstile: frame ready'); return; }
    if (d.mcTs === 'token') {
      mcTsToken = { token: d.token, at: Date.now() };
      mcTsArmed = false;   // answered; the widget is idle until it is reset
      trace('turnstile: token ready');
      if (state.tokenWait) { state.tokenWait.resolve(d.token); state.tokenWait = null; }
      return;
    }
    if (d.mcTs === 'interactive') {
      /* A human check: bring the frame where it can actually be reached. */
      trace('turnstile: interaction ' + (d.on ? 'wanted' : 'done'));
      if (d.on) tsHost().classList.add('on'); else tsHost().classList.remove('on');
      /* Hidden from assistive tech while it is a 0px box; a check a reader
         must complete is not. */
      if (mcTsFrame) mcTsFrame.setAttribute('aria-hidden', d.on ? 'false' : 'true');
      return;
    }
    if (d.mcTs === 'expired') { mcTsToken = null; return; }
    if (d.mcTs === 'error') {
      trace('turnstile: challenge refused');
      mcTsToken = null;
      mcTsArmed = false;
      if (state.tokenWait) { state.tokenWait.reject(new Error('challenge failed')); state.tokenWait = null; }
    }
  }, { signal: bootSig });

  window.addEventListener('storage', function (ev: StorageEvent) {
    if ((ev.key === STORAGE && !ev.newValue) || (ev.key === null && !getKey())) purgeAuth();
  }, { signal: bootSig });

  /* The server's word on whether THIS identity is spared, remembered for the
     page: a spared identity then mounts no challenge at all, which is the only
     thing that reliably stops the installed app being taken down by it. The
     answer is kept WITH the identity it was given for — a member importing
     their identity on another phone, or a fresh key made in Settings, must not
     inherit the last one's, or the client would mount nothing for an identity
     the server has never watched pass a challenge and every write would be
     refused with no widget in sight. null = not asked yet. */
  var mcTsSpared: boolean | null = null;
  var mcTsSparedFor: string | null = null;
  function tsSpared(): boolean | null {
    return mcTsSparedFor === (state.key || '') ? mcTsSpared : null;
  }
  function tsSparedIs(spare: boolean) {
    mcTsSpared = spare;
    mcTsSparedFor = state.key || '';
  }
  function getToken(): Promise<any> {
    if (tsSpared()) { trace('turnstile: not required for this identity'); return Promise.resolve(''); }
    /* Not asked yet — a press that skipped the composer entirely (a voice note,
       an attachment, an avatar). Settle it before mounting anything. */
    if (tsSpared() === null) {
      return tsSkipCfg().then(function (spare: boolean) {
        tsSparedIs(spare);
        return getToken();
      });
    }
    var w = mcTsToken;
    if (w && Date.now() - w.at < TOKEN_FRESH_MS) {
      trace('turnstile: spent a ready token');
      return Promise.resolve(spendToken(w.token));   // single-use: spending it earns another
    }
    mcTsToken = null;
    return rawToken();
  }

  function rawToken() {
    /* Both ends are crumbed: this is how the reload was traced to the challenge
       in the first place, and it is how a future one would be. */
    trace('turnstile: token wanted' + (window.turnstile ? '' : ' (script not loaded yet)'));
    return new Promise<any>(function (resolve, reject) {
      loadTurnstile();   // a click may be the first thing that needs it
      var waited = 0;
      var STEP = 150, MAX = 10000;
      function run() {
        if (state.tsError) {
          reject(new Error('Verification could not load. Check your connection and reload the page.'));
          return;
        }
        if (mcTsFell && window.turnstile && mcTsWidget === null) renderTurnstileWidget();
        if (!tsMounted()) {
          if (waited >= MAX) {
            reject(new Error('Verification is taking a moment to load. Give it a few seconds and press the button again.'));
            return;
          }
          waited += STEP;
          setTimeout(run, STEP);
          return;
        }
        /* The widget is mounted and solving on its own; all that is left is to
           wait for its callback. Nothing calls execute() — that was the road
           that killed the page. */
        if (mcTsToken) {
          var t = mcTsToken;
          trace('turnstile: token ok (was ready)');
          resolve(spendToken(t.token));
          return;
        }
        /* Mounted, holding nothing, and nothing running: the widget has
           already answered and is waiting to be asked. Waiting on it would run
           the whole ten seconds and refuse a reader who did nothing wrong, so
           ask first — and if the challenge IS running (the ordinary case: a
           press that beat the warm), leave it alone rather than restart it. */
        if (!mcTsArmed) ensureFreshToken();
        /* The callback is now the ONLY road a token arrives by, so this wait
           needs its own clock: with execute() gone there is nothing to make a
           stuck challenge fail, and an unbounded wait would hang the submit
           with the button disabled and no way forward. */
        var settled = false;
        var timer = window.setTimeout(function () {
          if (settled) return;
          settled = true;
          state.tokenWait = null;
          /* interaction-only means the widget stays invisible UNLESS a human
             check is wanted — in which case it becomes a visible checkbox and
             waits. Telling that reader to "try again" would be useless advice
             about a control sitting right in front of them, so look at the slot
             and say the true thing. */
          /* The widget lives in the one persistent host now, and it is only
             on screen when Turnstile asked for a human check. */
          var host: any = document.querySelector('.mc-ts-host');
          var showing = !!(host && host.classList.contains('on'));
          trace('turnstile: token timed out' + (showing ? ' (awaiting interaction)' : ''));
          reject(new Error(showing
            ? 'Please complete the verification just above the button, then press it again.'
            : 'Verification is taking a moment. Give it a few seconds and press the button again.'));
        }, MAX);
        state.tokenWait = {
          resolve: function (v: any) {
            if (settled) return;
            settled = true; clearTimeout(timer);
            trace('turnstile: token ok'); resolve(spendToken(v));
          },
          reject: function (e: any) {
            if (settled) return;
            settled = true; clearTimeout(timer);
            trace('turnstile: token refused'); reject(e);
          },
        };
      }
      run();
    });
  }

  function freshOpts(): RequestInit | undefined { return tx().freshOpts(); }

  function stampFresh() { tx().stampFresh(); }

  function freshParam(sep: string) { return tx().freshParam(sep); }

  function cachedJson(url: string, init: RequestInit | undefined, ttl: number) { return tx().cachedJson(url, init, ttl); }

  function peekJson(url: string, init?: RequestInit) { return tx().peekJson(url, init); }

  function load() {
    var list = section.querySelector('.comments-list') as HTMLElement;
    fetchRetry(API + '?page=' + encodeURIComponent(pageKey()) + freshParam('&'), freshOpts(), [1000, 3000],
      function () { spinStatus(section.querySelector('.comments-status') as HTMLElement, 'Network hiccup, retrying...'); })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.ok) throw new Error(d.error || 'failed');
        state.anonAllowed = !!d.anon;
        renderIdentity();
        list.textContent = '';
        d.comments.forEach(function (c: any) { list.appendChild(commentNode(c, false, { page: pageHref() })); });
        reactLoadMine('post', d.comments.map(function (c: any) { return c.id; }));   // the viewer's own, after the cached read
        section.querySelector('.comments-title-text')!.textContent =
          d.comments.length ? 'Comments (' + d.comments.length + ')' : 'Comments';
        setStatus(d.comments.length ? '' : 'No comments yet. Yours can be the first.');
        /* A shared permalink points at markup that only now exists, so the
           browser's own hash jump has already missed. Finish it by hand. */
        if (/^#comment-\d+$/.test(location.hash)) {
          var target = document.getElementById(location.hash.slice(1));
          if (target) target.scrollIntoView();
        }
        annotateMeta();
      })
      .catch(function () {
        setStatus('Comments could not be loaded. Check your connection and reload the page.');
      });
  }
  /* Tell the mobile app chrome (tab bar + notification bell) a badge changed, so
     they update the instant a DM or notification lands, not on their own poll. */
  function badgeChanged() {
    try { document.dispatchEvent(new CustomEvent('mc-badge')); } catch (e) {}
  }
  /* A confirm that becomes an app dialog on phones (window.mcConfirm from the
     shell) and stays the native confirm on desktop. cb receives true/false. */
  function appConfirm(msg: any, opts: any, cb: any) {
    if (window.mcConfirm) window.mcConfirm(msg, opts || {}).then(cb);
    else cb(window.confirm(msg));
  }
  /* Mark a topic read on open — deduped so paging through a thread does not fire
     the write on every page turn (opening any page already marks the whole thread
     read). One write per topic per minute; the notif badge rides its response. */
  var _readMarks: Record<string, number> = {};
  function markThreadRead(topicId: any) {
    if (!state.key || !topicId) return;
    var now = Date.now();
    if (_readMarks[topicId] && now - _readMarks[topicId] < 60000) return;
    _readMarks[topicId] = now;
    fetch(API + '/board/read', jsonPost({ key: state.key, topic: topicId })).then((r) => r.json()).then((rd) => {
      if (rd && rd.ok) {
        if (typeof rd.notif_unread === 'number') notifCacheSet(rd.notif_unread);
        if (window.mcStore) { window.mcStore.invalidate(API + '/board/read'); window.mcStore.invalidate(API + '/board/unread'); }
      }
    }).catch(() => {});
  }
  /* Authenticate the live socket for this member so DM/notif pushes arrive. */
  function enableMemberLive() {
    try { if (state.myHash && window.mcStore && window.mcStore.hydrate) window.mcStore.hydrate(state.myHash); } catch {}
    ensureMyPubkey();   // publish this identity's DM public key once it is live
    if (isMember() && window.mcLive && window.mcLive.member) {
      myRoute().then((h) => {
        if (h && isMember() && window.mcLive && window.mcLive.member) window.mcLive.member.enable(state.key, h);
      });
    }
    loadPrefs();
  }
  function loadPrefs(): Promise<void> {
    if (!state.key) return Promise.resolve();
    if (mcPrefsFor === state.key && window.mcPrefs) {
      state.prefs = window.mcPrefs;
      if (window.mcPrefs && typeof window.mcPrefs.me === 'string') setMyId(window.mcPrefs.me);
      return Promise.resolve();
    }
    mcPrefsFor = state.key;
    var prefsForKey = state.key;
    return fetch(API + '/prefs', jsonPost({ key: state.key }))
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.ok) { if (mcPrefsFor === prefsForKey) mcPrefsFor = null; return; }
        state.prefs = d.prefs; window.mcPrefs = d.prefs;
        if (d.prefs && typeof d.prefs.me === 'string') setMyId(d.prefs.me);
        if (d.turnstile && prefsForKey === state.key) tsSparedIs(!!d.turnstile.spared);
        try {
          var server = Array.isArray(d.prefs && d.prefs.muted) ? d.prefs.muted : [];
          var local = getMuted(), union = local.slice();
          server.forEach((h: any) => {
            if (/^[0-9a-f]{64}$/.test(String(h)) && union.indexOf(h) === -1) union.push(h);
          });
          if (union.length !== local.length) localStorage.setItem(MUTED_STORE, JSON.stringify(union));
          if (union.length !== server.length) syncMutedUp();
        } catch {}
      })
      .catch(() => { if (mcPrefsFor === prefsForKey) mcPrefsFor = null; });
  }

  function merecatRead(): boolean {
    try { return localStorage.getItem('mc-merecat') === '1'; } catch { return false; }
  }
  function merecatCfg(): Promise<boolean> {
    return cachedJson(API + '/config', undefined, 300000)
      .then((d: { ok?: boolean; merecat?: { enabled?: boolean } } | null) => {
        var on = !!(d && d.ok && d.merecat && d.merecat.enabled === true), was = merecatRead();
        try { if (on) localStorage.setItem('mc-merecat', '1'); else localStorage.removeItem('mc-merecat'); } catch {}
        if (was !== on) document.dispatchEvent(new CustomEvent('mc-merecat-change', { detail: { on } }));
        return on;
      })
      .catch(() => merecatRead());
  }

  function commentsCfg(): Promise<{ pages: string[]; journal: boolean } | null> {
    return cachedJson(API + '/config', undefined, 300000)
      .then((d: any) => d && d.ok && d.comments
        ? { pages: Array.isArray(d.comments.pages) ? d.comments.pages : [], journal: d.comments.journal === true }
        : null)
      .catch(() => null);
  }

  function tsSkipCfg(): Promise<boolean> {
    if (!state.key) return Promise.resolve(false);
    return fetch(API + '/prefs', jsonPost({ key: state.key }))
      .then((r) => r.json())
      .then((d: any) => !!(d && d.ok && d.turnstile && d.turnstile.spared))
      .catch(() => false);
  }

  /* ---- The Community ---- */

  /* The placeholder every view stands up while it waits: a spinner, centred in
     the space the content will fill. It replaced shaped grey blocks, which the
     owner reported reading as "no spinner" on exactly the screens that had
     them — a grey block looks like content that failed, a spinner looks like
     work in progress. The 180ms fade-in (styles/main.css .mc-load) means a fast
     load never flickers one, at no cost to the content. */
  /* ONE loading indicator on the page at a time (2026-09-19, the owner reported
     two rings stacked on the DM screen). Three layers each stand one up and
     none can see the others: the shell paints a spinner into the `section` it
     builds for a platform page (app/shell.ts instantMain), styles/main.css
     paints one into `section.comments.board:empty` while nothing has rendered,
     and a view — often a lazy chunk, so it arrives late — paints its own on top
     of whatever is already there. Each is right alone; together they read as a
     fault rather than as patience. Minting one therefore retires every ring
     already standing in the page region, which is what "the placeholder" was
     always meant to be: singular. Scoped to `main`, so an overlay keeps its own. */
  function skeleton(kind?: string) {
    document.querySelectorAll('main .mc-load').forEach((n) => n.remove());
    var wrap = el('div', 'mc-load' + (kind === 'short' ? ' mc-load-sm' : ''));
    wrap.setAttribute('role', 'status');
    wrap.setAttribute('aria-label', 'Loading');
    return wrap;
  }

  /* Clear a container and stand a skeleton in it — the `node.textContent =
     'Loading…'` sites, which is how most of this file announced a wait. */
  /* Where the words carry information a bare ring cannot — which text is being
     fetched, which file is downloading — keep them and put the spinner beside
     them rather than replacing them with a shape that says less. */
  function loadingLine(text: string, cls?: string) {
    var p = el('p', cls || 'comments-status');
    p.appendChild(el('span', 'mc-load-in'));
    p.appendChild(document.createTextNode(text));
    p.setAttribute('role', 'status');
    return p;
  }

  function spinStatus(node: HTMLElement | null, text: string): void {
    if (!node) return;
    node.textContent = '';
    if (!text) return;
    var s = el('span', 'mc-load-in');
    s.setAttribute('aria-hidden', 'true');
    node.appendChild(s);
    node.appendChild(document.createTextNode(text));
  }

  /* An action that answers nothing while it is in flight reads as ignored, and
     the reader taps again. `busy` is the general answer for the ones that
     cannot be optimistic: it disables the control and shows a ring in place of
     its label, restoring both however the promise settles — including on a
     throw, which is where a hand-rolled version usually leaves a control dead. */
  /* Leave a named trace before anything that unloads or replaces the page. The
     ring already recorded THAT the page went; a live report showed it could not
     say WHY, which is the only part that matters when a submit disappears. */
  function trace(why: string) {
    try { if (window.mcCrumb) window.mcCrumb(why); } catch (e) { /* diagnosis only */ }
  }

  /* Every hop the app makes for the reader. A bare `location.href` is a full
     document load — the white flash, the lost scroll, the torn-down live
     socket — and the app took that road after posting, from the member
     picker, from the profile's Direct Message button and half a dozen other
     places. The shell's soft navigation is the road; without the shell
     (no bundle) the ordinary load is still correct. */
  function go(href: string, replace?: boolean) {
    if (window.mcNav) { window.mcNav(href, replace); return; }
    if (replace) location.replace(href); else location.href = href;
  }

  function busy(el: any, p: Promise<any>) {
    if (!el || el.mcBusy) return p;
    el.mcBusy = true;
    var was = el.textContent;
    var wasDisabled = !!el.disabled;
    el.textContent = '';
    el.appendChild(el2Spin());
    if ('disabled' in el) el.disabled = true;
    function done() {
      el.mcBusy = false;
      el.textContent = was;
      if ('disabled' in el) el.disabled = wasDisabled;
    }
    return p.then(function (v: any) { done(); return v; },
      function (e: any) { done(); throw e; });
  }
  function el2Spin() { return el('span', 'mc-load-in'); }

  function skelInto(node: any, kind?: string) {
    node.textContent = '';
    node.appendChild(skeleton(kind));
  }

  /* A row of page links, dropped at both the top and the bottom of every
     paginated view so the buttons are never a scroll away. Condensed when the
     count is high: always the first three and the last, plus the current page
     and its neighbours, an ellipsis spanning any wider gap, and a single
     hidden page shown outright rather than dotted over (so "1 2 3 … 25", but
     "1 2 3 4 5" when only five). Null below two pages. Call it twice for two
     live bars; hrefFor(i) gives each page its URL. */
  function pageBar(total: number, per: number, curPage: number, hrefFor: ((n: number) => string) | null, onGo?: (n: number) => void): HTMLElement | null {
    var pages = Math.ceil(total / per);
    if (pages <= 1) return null;
    var show: Record<number, boolean> = {};
    [1, 2, 3, curPage - 1, curPage, curPage + 1, pages].forEach(function (n) {
      if (n >= 1 && n <= pages) show[n] = true;
    });
    var nums = Object.keys(show).map(Number).sort(function (a, b) { return a - b; });
    var bar = el('p', 'board-pages');
    bar.appendChild(document.createTextNode('Pages: '));
    function link(n: number) {
      if (n === curPage) return el('strong', null, String(n));
      var a = el('a', null, String(n));
      /* onGo turns the page in place (member list); otherwise the number is a
         plain link the server resolves. */
      if (onGo) { a.href = '#'; a.addEventListener('click', function (e: any) { e.preventDefault(); onGo(n); }); }
      else a.href = hrefFor!(n);
      return a;
    }
    var prev = 0;
    nums.forEach(function (n) {
      if (prev) {
        if (n - prev === 2) {
          bar.appendChild(document.createTextNode(' '));
          bar.appendChild(link(prev + 1));
          bar.appendChild(document.createTextNode(' '));
        } else if (n - prev > 2) {
          bar.appendChild(document.createTextNode(' … '));
        } else {
          bar.appendChild(document.createTextNode(' '));
        }
      }
      bar.appendChild(link(n));
      prev = n;
    });
    return bar;
  }
  /* One public post: header, body, media, and a lazily-loaded comment section
     with its own composer. `expand` opens the comments immediately (post detail). */
  /* A quiet prompt shown to a logged-out reader on a PUBLIC post, in place of the
     control they cannot use yet — the interaction opens onboarding, never a wall. */
  function loginToInteract(what: any) {
    var p = el('p', 'comments-status');
    var a = identityAction('Create an identity', function () { if (window.mcOnboard) window.mcOnboard(); });
    p.appendChild(document.createTextNode('Sign in to ' + what + '. '));
    p.appendChild(a);
    return p;
  }

  /* Clamp a rendered body to N lines with a "See more" that expands in place.
     Measured after insertion (rAF): if it does not actually overflow, the clamp is
     dropped so short posts are never truncated. Media posts clamp tighter so the
     image/video is the focus; solo-text posts get a longer clamp. */
  function clampBody(bodyEl: any, lines: any) {
    bodyEl.classList.add('wall-clamp');
    bodyEl.style.setProperty('--wall-lines', String(lines));
    var more = el('button', 'wall-seemore', 'See more'); more.type = 'button';
    more.style.display = 'none';
    more.addEventListener('click', function (e: any) { e.preventDefault(); e.stopPropagation(); bodyEl.classList.remove('wall-clamp'); more.style.display = 'none'; });
    requestAnimationFrame(function () {
      if (bodyEl.scrollHeight > bodyEl.clientHeight + 4) more.style.display = '';
      else bodyEl.classList.remove('wall-clamp');
    });
    return more;
  }
  function myPostCount() { try { return Number(state.profile && state.profile.posts) || 0; } catch (e) { return 0; } }

  /* The transparency panel's content. Live numbers (the shelf, the counts,
     the persona) come from /about; when that fetch fails the account still
     renders, minus the live parts. Everything is plain createElement. */
  /* The URL→view decision is single-sourced in Domain.Route (parseRoute); this
     is the effect dispatch over its {tag, s, n}. classicRoute below is the exact
     same priority ladder, kept as the no-app fallback (no window.mcCore). */
  /* classicRoute — a hand-written JS twin of Domain.Route.parseRoute — is gone
     with P1 (2026-09-18). It was the kernel's routing decision re-inlined, and
     the kernel is read unconditionally now (the boot waits for the bundle), so
     the twin was a drift risk that decided nothing. */

  function route() {
    section.textContent = '';
    var params = new URLSearchParams(location.search);
    var page = location.pathname.split('/').pop() || 'index.html';

    /* Pretty profile URL: /@handle is served as profile.html by an edge rewrite,
       so the browser keeps the pretty path. Read the handle straight from it and
       resolve to the member (same path as ?u=<handle>). */
    var atMatch = location.pathname.match(/^\/@([A-Za-z0-9_]+)\/?$/);
    if (atMatch) {
      if (!isMember()) return viewJoin("view members' profiles");
      return viewProfileByHandle(atMatch[1].toLowerCase());
    }

    /* A thread's own URL: /t/<id>-<slug> is community.html served by the worker
       with the thread's text already in it (routes/seo.ts), so search and a
       shared link have a real page. The reader is handed straight on to the
       app's own URL — this path is one directory deep, and every link and asset
       the client writes is relative to the site root; the worker's <base href="/">
       holds until here, then goes, so a fragment link resolves normally again. */
    var tMatch = location.pathname.match(/^\/t\/(\d+)(?:-[^/]*)?\/?$/);
    if (tMatch) {
      var tNum = Math.floor(Number(tMatch[1]));
      try { history.replaceState(history.state, '', '/community.html?topic=' + tNum + location.hash); } catch (e) { /* the path stays; the base below is what matters */ }
      var baseEl = document.querySelector('base');
      if (baseEl && baseEl.parentNode) baseEl.parentNode.removeChild(baseEl);
      return viewTopic(tNum);
    }

    /* The platform split (2026-08): direct messages, the profile, and the AI each
       live on their own page now. They all boot this same client — route by page. */
    if (page === 'messages.html') {
      if (!isMember()) return viewJoin('read and send messages');
      /* a conversation by its id (?t=, the resolved form and a group's only
         door), else a pair by its other (?dm=, the door the buttons use) */
      var tId = Math.floor(Number(params.get('t')) || 0);
      var dmh = params.get('dm');
      return tId > 0 ? lazyView('dm-thread', 'viewDm', { thread: tId }) : dmh ? lazyView('dm-thread', 'viewDm', { with: dmh }) : viewInbox();
    }
    if (page === 'profile.html') {
      var u = params.get('u') || params.get('profile');
      if (!isMember()) return viewJoin(u ? "view members' profiles" : 'set up your profile');
      /* ?u= may carry a 64-hex hash (internal links) OR a custom @handle (a
         shared /@handle link, rewritten to ?u=handle at the edge). A handle is
         resolved to its owner's hash first, so viewProfile + the Lit view stay
         hash-based and unchanged. */
      if (u && !/^[0-9a-f]{64}$/.test(u)) return viewProfileByHandle(u);
      return viewProfile(u || state.myHash);        // members-only: profiles need a login now
    }
    if (page === 'merecat-ai.html') {
      /* Behind merecat's master switch: off, this is a page the site never had,
         for everyone (the worker refuses every road behind it regardless). The
         mirror is not trusted to say ON here — absent reads off, and a first
         visit must not be told "no such page" while the librarian is open — so
         /config decides before anything renders (one cached GET).
         Logged-out merecat gets the SAME clean join prompt + registration modal as
         Profile/Inbox — not the old inline identity drawer embedded in the page. */
      section.appendChild(skeleton());
      merecatCfg().then(function (on: boolean) {
        section.textContent = '';
        if (!on) return viewNoSuchPage();
        /* The served page names no librarian (it is the same document whether
           the switch is on or off): the name goes on only now. */
        var h1 = document.querySelector('main h1');
        if (h1) h1.textContent = 'Ask Merecat';
        document.title = 'Ask Merecat | Mere Catholicity';
        if (!isMember()) return viewJoin('ask the librarian');
        return lazyView('merecat', 'viewMerecat');
      });
      return;
    }
    if (page === 'feed.html') {
      /* A single post (?post=<id>) is PUBLIC — anyone may read it and its likes and
         comments; liking or commenting still needs an identity (wallPostNode gates
         the controls). The feed LISTING itself is members-only, guarded like Inbox
         and Profile.

         All of it sits behind the social switch. Off, this page is one the site
         never had — no explanation to probe, matching the worker's own refusals.
         The mirror answers instantly when it already says off (so there is never
         a flash of feed); otherwise /config decides before anything renders —
         one edge-cached GET, usually already in mcStore's per-URL cache. */
      var fpost = params.get('post');
      if (!socialRead()) return viewNoSuchPage();
      var cachedCfg = peekJson(API + '/config') as { ok?: boolean; social?: { enabled?: boolean } } | null;
      if (cachedCfg && cachedCfg.ok) {
        if (cachedCfg.social && cachedCfg.social.enabled === false) return viewNoSuchPage();
        if (fpost) return viewPost(Number(fpost));
        if (!isMember()) return viewJoin('see and post to the community feed');
        return viewFeed();
      }
      section.appendChild(skeleton());
      socialCfg().then(function (on: boolean) {
        section.textContent = '';
        if (!on) return viewNoSuchPage();
        if (fpost) return viewPost(Number(fpost));
        if (!isMember()) return viewJoin('see and post to the community feed');
        return viewFeed();
      });
      return;
    }
    if (page === 'journal.html') {
      /* The Mere Catholicity Journal — PUBLIC and shareable (no identity gate).
         ?a=<id> is one article's permalink; bare journal.html is the index. */
      var jart = params.get('a');
      return jart ? viewJournalArticle(Number(jart)) : viewJournal();
    }

    /* Recent activity: the member-safe what-happened-since-I-left list. Routed
       here (a plain query flag) rather than through Domain.Route so the kernel
       stays untouched by a single read-only listing. */
    if (params.get('recent')) return viewRecent(Math.max(1, Math.floor(Number(params.get('p')) || 1)));
    /* Saved posts: the reader's bookmarks, forum topics and feed posts together. */
    if (params.get('saved')) {
      if (!isMember()) return viewJoin('see your saved posts');
      return viewSaved(Math.max(1, Math.floor(Number(params.get('p')) || 1)));
    }

    /* community.html — the forum + its administration. Legacy ?dm/?inbox/?me/
       ?profile/?merecat links (old bookmarks, already-delivered notifications)
       redirect to their new home so nothing that was ever shared breaks. */
    var r = window.mcCore!.parseRoute(function (k) { return params.get(k); });
    /* admin.html is the administration area's own page: bare admin.html is the
       hub, and its ?settings=/?discord=/… sub-params route as usual. (Old
       community.html?admin=1 links still resolve to the hub too.) */
    /* s/n are the kernel's shape, unread on this branch — AdminHome carries neither. */
    if (page === 'admin.html' && r.tag === 'Index') r = { tag: 'AdminHome', s: '', n: 0 };
    switch (r.tag) {
      case 'Thread': go('messages.html?t=' + r.n + location.hash, true); return;
      case 'Dm': go('messages.html?dm=' + encodeURIComponent(r.s) + location.hash, true); return;
      case 'Inbox': go('messages.html', true); return;
      case 'Me': go('profile.html', true); return;
      case 'Profile': go('profile.html?u=' + encodeURIComponent(r.s), true); return;
      case 'Merecat': go('merecat-ai.html' + (params.get('chat') ? '?chat=' + encodeURIComponent(params.get('chat') as string) : ''), true); return;
      case 'IpBans': return lazyView('admin', 'viewIpBans');
      case 'Settings': return lazyView('admin', 'viewPlatformSettings');
      case 'Admins': return lazyView('admin', 'viewAdmins');
      case 'AdminHome': return lazyView('admin', 'viewAdminHome');
      case 'Discord': return lazyView('admin', 'viewDiscordHooks');
      case 'Shadowbans': return lazyView('admin', 'viewShadowbans');
      case 'Usage': return lazyView('admin', 'viewUsage');
      case 'MerecatAdmin': return lazyView('merecat', 'viewMerecatAdmin');
      case 'MerecatThread': return lazyView('merecat', 'viewMerecatThread', Number(r.s));
      case 'MerecatThreads': return lazyView('merecat', 'viewMerecatThreads');
      case 'Notifications': return viewNotifications();
      /* The roster is keyed since 2026-09-18 (the P0 chain): the screen asks
         for an identity rather than showing a member list that cannot load.
         Not an admin screen (Admin UI D11) — mounts directly without loading
         the lazy admin chunk. */
      case 'Users': return isMember() ? window.mcViews!.users(section, window.mcKit) : viewJoin('see who else is here');
      case 'Search': return viewSearch();
      case 'Audit': return lazyView('admin', 'viewAudit');
      case 'Feed': go('feed.html' + location.hash, true); return;
      case 'Post': go('feed.html?post=' + encodeURIComponent(r.s) + location.hash, true); return;
      case 'Topic': return viewTopic(r.n);
      case 'Cat': return viewCat(r.s);
      default: return viewIndex();
    }
  }

  /* route(), guarded: a view that throws synchronously (a half-arrived
     kernel, an unexpected payload) must never strand the freshly-cleared
     section as a silent blank — render an honest note with a retry that
     re-runs the router in place. */
  function routeSafe() {
    try { route(); } catch (e) {
      section.textContent = '';
      var p = document.createElement('p');
      p.appendChild(document.createTextNode('This page could not be shown. '));
      var again = document.createElement('a');
      again.href = location.href;
      again.textContent = 'Try again';
      again.addEventListener('click', function (ev) { ev.preventDefault(); routeSafe(); });
      p.appendChild(again);
      p.appendChild(document.createTextNode('.'));
      section.appendChild(p);
    }
  }

  function startBoard() {
    section.setAttribute('data-nosnippet', '');
    collectAltIps();
    /* Refresh the social-switch mirror on every platform page (it shares
       mcStore's /config read with mediaCfg/callsCfg, so it costs no request),
       keeping the shell's Feed tab honest wherever the reader goes next. */
    socialCfg();
    merecatCfg();   // and merecat's: the Merecat tab, the @ picker, the reader's chip
    /* Resolve the identity before any view renders, or a keyed visitor
       reads as anonymous and the owner's own links never appear. */
    var ready = resolveMyId();
    ready.then(function () {
      enableMemberLive();
      loadMyProfile();
      dmUnreadCheck();
      notifUnreadCheck();
      routeSafe();
      keyFromFragment();
      keyNudge();
    });
  }

  /* ---- Assembly ---- */

  /* The comments widget itself — title + RSS, the list, the composer —
     appended into `host`: the page's own section on an article page, or the
     wrapper the journal view builds under an article. Keyed by pageKey(); every
     helper it leans on finds its nodes by class under `section`, which the host
     is inside. The caller has resolved the identity (state.myHash) already. */
  function mountComments(host: HTMLElement) {
    var feedUrl = API + '/feed?page=' + encodeURIComponent(pageKey());
    /* One feed link per document: a soft hop between journal articles mounts
       again, and the head is not swapped, so the last mount's link goes first. */
    var prior = document.head.querySelector('link[rel="alternate"][title="Comments feed"]');
    if (prior) prior.remove();
    var discover = document.createElement('link');
    discover.rel = 'alternate';
    discover.type = 'application/rss+xml';
    discover.title = 'Comments feed';
    discover.href = feedUrl;
    document.head.appendChild(discover);

    var title = el('h2', 'comments-title');
    title.appendChild(el('span', 'comments-title-text', 'Comments'));
    var rss = el('a', 'comments-rss', 'RSS');
    rss.href = feedUrl;
    rss.title = 'Follow these comments with a feed reader';
    title.appendChild(rss);
    host.appendChild(title);
    host.appendChild(el('div', 'comments-list'));
    host.appendChild(loadingLine('Loading comments…', 'comments-status'));

    var form = el('div', 'comment-form');
    form.appendChild(el('div', 'comment-identity'));
    var keyBox = el('div', 'key-box');
    keyBox.hidden = true;
    form.appendChild(keyBox);
    var textarea = el('textarea', 'comment-text');
    textarea.maxLength = 4000;
    textarea.rows = 5;
    textarea.placeholder = 'Say what you want to say.';
    form.appendChild(mdEditor(textarea));
    attachDraft(textarea, 'page:' + pageKey());
    var hp = el('input', 'hp');
    hp.type = 'text';
    hp.name = 'website';
    hp.tabIndex = -1;
    hp.autocomplete = 'off';
    hp.setAttribute('aria-hidden', 'true');
    form.appendChild(hp);
    form.appendChild(el('div', 'ts-slot'));
    form.appendChild(el('div', 'comment-buttons'));
    form.appendChild(el('p', 'form-status'));
    host.appendChild(form);

    renderIdentity();
    renderButtons();
    load();

    /* Re-render the buttons whenever identity changes. Cheapest hook: watch
       the identity box for the re-renders triggered above. */
    new MutationObserver(function () { renderButtons(); })
      .observe(form.querySelector('.comment-identity'), { childList: true });
    /* The page comment form carries a .ts-slot, so the focus net covers it;
       loading a page mounts nothing. */
  }

  /* An article page's boot: the section stands only if the admin has opened it
     for THIS page. /config says which (one edge-cached read, shared with every
     other *Cfg() through mcStore); a page not listed mounts nothing at all — no
     widget, no comments read, a page that never had a section. The worker
     refuses the page regardless; this only spares the read. Unknown (config
     unreachable, or a worker without the field) reads as closed too. */
  function start() {
    if (state.started) return;
    state.started = true;
    collectAltIps();

    /* Tell search engines this block is visitor content: keep it out of
       snippets, and never let it read as the site's own words. */
    section.setAttribute('data-nosnippet', '');

    commentsCfg().then(function (cfg) {
      if (!cfg || cfg.pages.indexOf(pageKey()) === -1) return;
      var ready = resolveMyId();
      ready.then(function () {
        enableMemberLive();
        mountComments(section);
        loadMyProfile();
        dmUnreadCheck();
        notifUnreadCheck();
      });
    });
  }
  function attachOg(host: HTMLElement, src: unknown, before?: Node | null): void {
    var h = host as HTMLElement & { __mcOgGen?: number };
    var gen = (h.__mcOgGen || 0) + 1;
    h.__mcOgGen = gen;
    var rec = src && typeof src === 'object' ? (src as { body?: unknown; og_url?: unknown }) : null;
    var ogUrl = rec && typeof rec.og_url === 'string' ? rec.og_url : null;
    var s = String((rec ? rec.body : src) ?? '');
    if (ogUrl === '' || !/https?:\/\//i.test(s)) {
      var old = host.querySelector(':scope > .mc-og-slot');
      if (old) old.remove();
      return;
    }
    void loadOgKit().then(function (k) {
      if (h.__mcOgGen !== gen) return;
      k.ogAttach(host, s, { api: API, key: state.key || '', before: before || null, ogUrl: ogUrl });
    }).catch(function () {});
  }
  /* ---- Wave F: the feature modules, installed per boot ---- */
  Object.assign(B, { API, BOARD, MERECAT_API, MERECAT_BOT_HASH, NACL_SRC, appConfirm, asset, attachOg, authorNode, badgeChanged, bootSig, browserTz, busy, cachedJson, clampBody, clearKey, collectAltIps, displayName, el, enableMemberLive, fetchRetry, fillBody, fmtDateTime, fmtSecs, fmtTimeCompact, freshOpts, freshParam, getKey, getToken, go, isSharedV4Client, jsonPost, load, loadOgKit, loadingLine, loginToInteract, makeKey, markThreadRead, mcDmBlobGet, mcDmBlobPut, mcDmBlobs, mountComments, myPostCount, peekJson, resolveMyId, setMyId, pageBar, pageHref, pageKey, rankLine, readEase, readMark, readThrottled, route, section, setKey, sha256hex, skelInto, skeleton, spinStatus, stale, stampFresh, state, trace, warmToken });
  /* Fetch a lazy module's chunk (once per document), install it into THIS boot,
     bind and run it, and put its exports on B. A later boot installs it eagerly. */
  B.ensure = function (name: string): Promise<void> {
    if (lazyLoaded[name]) return Promise.resolve();
    return LAZY_MODULES[name].load().then(function (ns: LazyNs) {
      if (lazyLoaded[name]) return;                 // two routes raced; the first installed it
      lazyLoaded[name] = ns;
      if (bootSig.aborted) return;                  // the page moved on while the chunk was in flight
      const inst = LAZY_MODULES[name].install(ns, B);
      Object.assign(B, inst.exports);
      inst.bind();
      inst.run();
    });
  };
  /* a view from a lazy module: load, then open — unless this boot is no longer the one on screen */
  function lazyView(mod: string, name: string, ...args: unknown[]) {
    /* One render per route (2026-11-04): the router can run again while the
       chunk is in flight, and a render landing in a section cleared since then
       belongs to a route that is gone. Even an installed module answers a
       microtask late, after an admin's profile redraw, so it rendered twice.
       The same hold the shell's lazy views take (app/lazyviews.ts). */
    var held = window.mcHoldSection!(section);
    return B.ensure(mod).then(function () {
      if (!held() || bootSig.aborted || typeof B[name] !== 'function') return;
      return B[name].apply(null, args);
    });
  }
  const mods: Installed[] = [installComposer(B), installProfile(B), installBoard(B), installWall(B), installSurface(B), installDmCrypto(B), installDmMessage(B), installDmPickers(B), installDmInbox(B), installDmStyles(B), installAdminCore(B)];
  /* a lazy module already fetched on this page installs like the rest (see LAZY_MODULES) */
  for (const name of Object.keys(lazyLoaded)) mods.push(LAZY_MODULES[name].install(lazyLoaded[name], B));
  for (const m of mods) Object.assign(B, m.exports);
  BLOCK_CONFIRM = B.BLOCK_CONFIRM;
  CATS = B.CATS;
  MUTED_STORE = B.MUTED_STORE;
  NOTIF_CACHE = B.NOTIF_CACHE;
  SOCIAL_LABEL = B.SOCIAL_LABEL;
  SOCIAL_ORDER = B.SOCIAL_ORDER;
  adminProfileEditor = B.adminProfileEditor;
  annotateMeta = B.annotateMeta;
  annotateProfileMeta = B.annotateProfileMeta;
  armBoardForm = B.armBoardForm;
  attachAuthorPicker = B.attachAuthorPicker;
  attachDraft = B.attachDraft;
  attachMentions = B.attachMentions;
  blockedOut = B.blockedOut;
  boardButtons = B.boardButtons;
  boardPost = B.boardPost;
  bookmarkToggle = B.bookmarkToggle;
  buildBoardForm = B.buildBoardForm;
  catByKey = B.catByKey;
  commentNode = B.commentNode;
  dmB64uEnc = B.dmB64uEnc;
  dmCacheSet = B.dmCacheSet;
  dmClearKeys = B.dmClearKeys;
  dmLabel = B.dmLabel;
  dmPublishAndMigrate = B.dmPublishAndMigrate;
  dmScore = B.dmScore;
  dmSearchBox = B.dmSearchBox;
  dmSeenLabel = B.dmSeenLabel;
  dmUnreadCheck = B.dmUnreadCheck;
  editProfile = B.editProfile;
  ensureEmojiStyles = B.ensureEmojiStyles;
  ensureNacl = B.ensureNacl;
  faithLabel = B.faithLabel;
  faithProfileView = B.faithProfileView;
  getMuted = B.getMuted;
  identityAction = B.identityAction;
  indexSearchBox = B.indexSearchBox;
  isAdmin = B.isAdmin;
  isBlocked = B.isBlocked;
  isMember = B.isMember;
  isMuted = B.isMuted;
  keyFromFragment = B.keyFromFragment;
  keyNudge = B.keyNudge;
  loadMyProfile = B.loadMyProfile;
  loginWithKey = B.loginWithKey;
  mcSocialIcon = B.mcSocialIcon;
  mdEditor = B.mdEditor;
  mintIdentity = B.mintIdentity;
  mountFaithPicker = B.mountFaithPicker;
  myDmKeypair = B.myDmKeypair;
  notifCacheSet = B.notifCacheSet;
  notifUnreadCheck = B.notifUnreadCheck;
  permalinkFor = B.permalinkFor;
  postMenu = B.postMenu;
  armHold = B.armHold;
  openActs = B.openActs;
  openImage = B.openImage;
  reactLoadMine = B.reactLoadMine;
  reactMine = B.reactMine;
  reactRegister = B.reactRegister;
  reactSend = B.reactSend;
  profileFaith = B.profileFaith;
  profileHref = B.profileHref;
  quoteInto = B.quoteInto;
  renderButtons = B.renderButtons;
  renderIdentity = B.renderIdentity;
  scriptureDecor = B.scriptureDecor;
  searchSnippet = B.searchSnippet;
  selectionInPost = B.selectionInPost;
  setBlock = B.setBlock;
  setStatus = B.setStatus;
  socialCfg = B.socialCfg;
  socialRead = B.socialRead;
  startEdit = B.startEdit;
  syncMutedUp = B.syncMutedUp;
  syncMyProfile = B.syncMyProfile;
  toggleMute = B.toggleMute;
  topicAdminCorner = B.topicAdminCorner;
  truncate = B.truncate;
  viewCat = B.viewCat;
  viewFeed = B.viewFeed;
  viewInbox = B.viewInbox;
  viewIndex = B.viewIndex;
  viewJoin = B.viewJoin;
  viewJournal = B.viewJournal;
  viewJournalArticle = B.viewJournalArticle;
  viewNoSuchPage = B.viewNoSuchPage;
  viewNotifications = B.viewNotifications;
  viewPost = B.viewPost;
  viewProfile = B.viewProfile;
  viewProfileByHandle = B.viewProfileByHandle;
  viewRecent = B.viewRecent;
  viewSaved = B.viewSaved;
  viewSearch = B.viewSearch;
  viewTopic = B.viewTopic;
  wallComposer = B.wallComposer;
  wallInfiniteList = B.wallInfiniteList;
  wallMediaNode = B.wallMediaNode;
  wallPostNode = B.wallPostNode;
  watchToggle = B.watchToggle;
  for (const m of mods) m.bind();
  for (const m of mods) m.run();

  /* The kit: the per-boot bridge the Lit views (app/views/*) consume — every
     helper stays HERE, proven and singular; the components render, the kit
     acts. Rebuilt each boot so closures always bind the live section and
     state; views receive it by reference at delegation time. */
  window.mcKit = {
    state: state, API: API, CATS: CATS,
    isAdmin: isAdmin, catByKey: catByKey, blockedOut: blockedOut,
    renderIdentity: renderIdentity, indexSearchBox: indexSearchBox,
    displayName: displayName, fmtDateTime: fmtDateTime, fmtTimeCompact: fmtTimeCompact,
    postMenu: postMenu, notifCacheSet: notifCacheSet,
    /* the shared press-and-hold surface and the reactions' ledger (2026-09-12) */
    armHold: armHold, openActs: openActs, reactRegister: reactRegister, reactLoadMine: reactLoadMine, reactSend: reactSend, reactMine: reactMine,
    topicAdminCorner: topicAdminCorner, buildBoardForm: buildBoardForm,
    boardButtons: boardButtons, armBoardForm: armBoardForm,
    attachMentions: attachMentions, attachDraft: attachDraft, boardPost: boardPost,
    goIndex: function () { section.textContent = ''; viewIndex(); },
    /* the post renderer's organs (Wave B3b) */
    isMuted: isMuted, toggleMute: toggleMute,
    /* the unified member block (2026-08-03): one act = DM shadow-block + hide */
    isBlocked: isBlocked, setBlock: setBlock, appConfirm: appConfirm, BLOCK_CONFIRM: BLOCK_CONFIRM,
    authorNode: authorNode, profileHref: profileHref,
    MERECAT_BOT_HASH: MERECAT_BOT_HASH,
    setStatus: setStatus, startEdit: startEdit,
    quoteGrab: function (c: any) { B.quotedSelection = selectionInPost(c); },
    quoteTake: function (c: any, quoteCtx: any) {
      var excerpt = B.quotedSelection || truncate(c.body, 400);
      B.quotedSelection = '';
      quoteInto(c, excerpt, permalinkFor(c, quoteCtx));
    },
    /* topic + search views (Wave B4/B5) */
    commentNode: commentNode,
    attachOg: attachOg,
    wallMediaNode: wallMediaNode,   // board attachments in the Lit post renderer
    watchToggle: watchToggle, annotateMeta: annotateMeta,
    searchSnippet: searchSnippet, attachAuthorPicker: attachAuthorPicker,
    /* member read views (Wave C-reads) */
    dmScore: dmScore,
    notifClear: function () { notifCacheSet(0); },
    /* profile + inbox read views (Wave C-reads 2 / Social UI S3) */
    el: el, go: go, isMember: isMember,
    editProfile: editProfile, annotateProfileMeta: annotateProfileMeta, adminProfileEditor: adminProfileEditor,
    profileFaith: profileFaith, faithProfileView: faithProfileView, openImage: openImage,
    socialCfg: socialCfg, socialRead: socialRead,
    wallComposer: wallComposer, wallInfiniteList: wallInfiniteList, wallPostNode: wallPostNode,
    SOCIAL_ORDER: SOCIAL_ORDER, SOCIAL_LABEL: SOCIAL_LABEL, mcSocialIcon: mcSocialIcon,
    dmSearchBox: dmSearchBox, dmLabel: dmLabel, dmSeenLabel: dmSeenLabel,
    dmCacheSet: dmCacheSet, dmUnreadCheck: dmUnreadCheck, markThreadRead: markThreadRead,
    mintIdentity: mintIdentity, loginWithKey: loginWithKey, mountFaithPicker: mountFaithPicker, syncMyProfile: syncMyProfile,
    /* admin read/observe cluster (Wave C-reads 3) */
    MERECAT_API: MERECAT_API,
    purgeAuth: purgeAuth,
    onProfile: function (cb: any) { B.profileWaiters.push(cb); },
    /* re-render the current view in place (mute and friends must not force a
       full page reload inside the SPA) */
    reroute: function () { if (BOARD) routeSafe(); else if (state.started && section.querySelector('.comments-list')) load(); },
    bookmarkToggle: bookmarkToggle,
    /* an app-sheet replacement for window.prompt (suppressed in some in-app
       browsers): resolves the entered string, or null on cancel */
    promptSheet: function (message: string, placeholder?: string) {
      if (!window.mcSheet) return Promise.resolve(window.prompt(message));
      return new Promise(function (resolve: any) {
        var done = false;
        var finish = function (v: any) { if (done) return; done = true; window.mcSheet!.close(); resolve(v); };
        var wrap = el('div', 'mc-confirm');
        wrap.appendChild(el('p', 'mc-confirm-msg', message));
        var ta = el('textarea', 'comment-text');
        ta.rows = 3;
        if (placeholder) ta.placeholder = placeholder;
        wrap.appendChild(ta);
        var row = el('div', 'mc-confirm-row');
        var cancel = el('button', 'mc-confirm-btn mc-confirm-cancel', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', function () { finish(null); });
        var ok = el('button', 'mc-confirm-btn mc-confirm-ok', 'Send');
        ok.type = 'button';
        ok.addEventListener('click', function () { finish(ta.value); });
        row.appendChild(cancel); row.appendChild(ok);
        wrap.appendChild(row);
        window.mcSheet!.open('', wrap, function () { finish(null); });
        setTimeout(function () { try { ta.focus(); } catch (e) {} }, 60);
      });
    },
  };

  if (BOARD) {
    startBoard();
  } else if (/^#comment-\d+$/.test(location.hash)) {
    start();
  } else if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) { io.disconnect(); start(); }
      });
    }, { rootMargin: '400px' });
    io.observe(section);
  } else {
    start();
  }
  }   /* end of mcBoot */

  /* The shell's doors: boot on arriving at a swapped-in page that mounts
     the client, tear down on leaving one. Booting directly also covers the
     ordinary hard load below. */
  window.mcCommentsBoot = mcBoot;
  window.mcCommentsTeardown = function () {
    if (mcDown) { var d = mcDown; mcDown = null; try { d(); } catch (e) { /* torn */ } }
  };
  /* Boot ordering: when the shell is expected (the default), wait for its
     ready signal so the Lit views are registered before the first render —
     a dynamically injected app.js is unordered against this deferred file.
     Since Phase 5 the client reads the kernel UNCONDITIONALLY (window.mcCore),
     so booting before app.js has arrived is not a degraded render — it is a
     TypeError and a permanently blank section. (The old 1.5s "boot classic
     anyway" fallback did exactly that on slow networks and PWA cold starts,
     and its once-only flag meant the section stayed blank even after app.js
     landed.) The rule now: with the shell expected, boot only once the kernel
     stands — listen for mc-shell-ready, poll for a missed signal, re-inject
     app.js once if the bundle looks lost, and after a long horizon with
     nothing to show leave an honest reload note instead of silence. */
  (function () {
    var shellComing = false;
    try { shellComing = localStorage.getItem('mc-app') !== '0'; } catch (e) { shellComing = false; }
    if (!shellComing || window.__mcShellReady || window.mcViews) { mcBoot(); return; }
    var booted = false;
    var attempts = 0;
    function go() {
      if (booted || !window.mcCore || attempts >= 3) return;
      attempts += 1;
      try { mcBoot(); booted = true; }
      catch (e) { /* half-booted: flag stays down so a later signal retries */ }
    }
    document.addEventListener('mc-shell-ready', go);
    var waited = 0;
    var reinjected = false;
    var tick = setInterval(function () {
      waited += 250;
      if (!booted && window.mcCore) go();
      if (booted || attempts >= 3) { clearInterval(tick); noteIfBlank(); return; }
      if (waited >= 8000 && !reinjected && !window.mcCore) {
        /* the bundle looks lost (failed fetch, SW limbo): ask for it once more */
        reinjected = true;
        var prior = document.querySelector('script[src*="app.js"]');
        if (prior && prior.getAttribute('src')) {
          var again = document.createElement('script');
          again.src = prior.getAttribute('src') as string;
          again.defer = true;
          document.head.appendChild(again);
        }
      }
      if (waited >= 45000) { clearInterval(tick); noteIfBlank(); }
    }, 250);
    function noteIfBlank() {
      if (booted) return;
      var sec = document.querySelector('.comments');
      if (sec && !sec.firstChild) {
        var p = document.createElement('p');
        p.textContent = 'The app could not load. Check your connection and reload the page.';
        sec.appendChild(p);
      }
    }
  })();
})();
