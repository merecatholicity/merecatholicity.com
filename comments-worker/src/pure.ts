/* comments-worker/src/pure.ts — pure, dependency-free worker helpers extracted
   from the entry so they can be unit-tested in plain Node (the entry itself
   cannot be imported outside workerd: it imports `cloudflare:workers`). These are the
   security-critical bits worth guarding directly — IP/ban-key normalization and
   the back-room privacy predicate — so a change that would silently let a ban be
   evaded or leak the admins-only room fails a test, not production.

   Nothing here touches env, D1, R2, crypto, or the network. The worker imports
   these back; behavior is byte-identical to when they lived inline. Tests:
   tests/worker/pure.test.ts. TypeScript since 2026-09-17: a plain .js module
   is `any` to every caller, and the workers hold none. */
import * as Merecat from '../../purescript/output/Domain.Merecat/index.js';


/* ---- IP normalization. A dual-stack user carries both an IPv4 and an IPv6
   address, and their IPv6 interface identifier rotates daily (SLAAC privacy
   extensions) while the /64 the ISP delegates stays fixed. So we ban and match
   on a normalized key: the v4 address as-is, or the v6 /64 prefix. ---- */

export function ipFamily(ip: unknown): 0 | 4 | 6 {
  const s = String(ip || '');
  if (s.indexOf(':') !== -1) return 6;
  if (s.indexOf('.') !== -1) return 4;
  return 0;
}

/* The eight hextets of a v6 address, each padded to four nibbles, or null. */
export function ipv6Groups(ip: unknown): string[] | null {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/%.*$/, '');
  if (s.indexOf(':') === -1) return null;
  const dbl = s.indexOf('::');
  let head: string[], tail: string[];
  if (dbl !== -1) {
    head = s.slice(0, dbl) ? s.slice(0, dbl).split(':') : [];
    tail = s.slice(dbl + 2) ? s.slice(dbl + 2).split(':') : [];
  } else {
    head = s.split(':');
    tail = [];
  }
  const fill = 8 - head.length - tail.length;
  if (fill < 0) return null;
  const groups = head.concat(new Array<string>(fill).fill('0'), tail);
  if (groups.length !== 8) return null;
  for (const g of groups) if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
  return groups.map((g) => g.padStart(4, '0'));
}

/* Canonical /64 prefix, e.g. 2605:59ca:39db:4308::/64, or null. */
export function ipv6Prefix64(ip: unknown): string | null {
  const g = ipv6Groups(ip);
  if (!g) return null;
  return g.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/* All 32 nibbles of a v6 address with no separators, for the .ip6.arpa name. */
export function ipv6Full(ip: unknown): string | null {
  const g = ipv6Groups(ip);
  return g ? g.join('') : null;
}

/* The value stored in and matched against ip_bans: v4 verbatim, v6 as /64. */
export function ipKey(ip: unknown): string {
  const fam = ipFamily(ip);
  if (fam === 4) return String(ip).trim();
  if (fam === 6) return ipv6Prefix64(ip) || String(ip).trim();
  return String(ip || '').trim();
}

/* Turn an admin-supplied string into a ban key: a raw address is normalized,
   an already-stored v6 /64 key passes through so unbanning it still matches. */
export function toBanKey(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (looksLikeIp(s)) return ipKey(s);
  if (/^[0-9a-f:]+::\/64$/i.test(s)) return s.toLowerCase();
  return null;
}

/* Carrier-grade NAT (100.64.0.0/10) is shared by many customers, so a v4 ban
   there can hit innocents; the drawer flags it before the admin commits. */
export function isSharedV4(ip: unknown): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\./.exec(String(ip || ''));
  if (!m) return false;
  return +m[1] === 100 && +m[2] >= 64 && +m[2] <= 127;
}

/* The reverse-DNS query name for an address, or null. */
export function reverseDnsName(ip: unknown): string | null {
  const fam = ipFamily(ip);
  if (fam === 4) {
    const p = String(ip).trim().split('.');
    if (p.length !== 4) return null;
    return p.reverse().join('.') + '.in-addr.arpa';
  }
  if (fam === 6) {
    const full = ipv6Full(ip);
    if (!full) return null;
    return full.split('').reverse().join('.') + '.ip6.arpa';
  }
  return null;
}

export function looksLikeIp(s: string): boolean {
  return /^[0-9a-fA-F:.]{3,45}$/.test(s) && (s.indexOf('.') !== -1 || s.indexOf(':') !== -1);
}

/* The back-room privacy gate for live events, in ONE place: nothing whose cat is
   the admins-only room (or whose scopes name it) ever crosses the anonymous
   board socket. Every emit path runs through this, so a future emit site cannot
   leak the back room by forgetting a local guard. A subscriber fan-out
   (webhook/Discord/etc.) would hook in here too, once, without touching any
   forum handler. */
export function boardEventPublic(event: { cat?: unknown; scopes?: unknown } | null | undefined): boolean {
  return !!event && event.cat !== 'adminsonly' &&
    !(Array.isArray(event.scopes) && event.scopes.includes('cat:adminsonly'));
}

/* The WebSocket subscription allowlist — SECURITY-critical: it decides which
   scopes a socket may listen on, and it is the ONLY thing stopping a member from
   subscribing to someone else's private events. Allowed: 'board:index'; a real
   'cat:<key>' (never the admins-only back room); 'topic:<positive int>';
   'presence:<64hex>' (anyone may watch anyone's online state); 'feed:global' (the
   public feed channel); the PRIVATE 'user:<hash>' ONLY when the socket
   authenticated as that exact hash (`me`); and 'dmview:t<id>' / 'dmview:<hash>'
   (an authed member's on-screen claim). Anything else is dropped, at most 5
   kept. `boardCats` is the worker's BOARD_CATS (passed in so this stays pure). */
export function sanitizeScopes(raw: unknown, me: string | null | undefined, boardCats: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const cats: readonly string[] = Array.isArray(boardCats) ? boardCats : [];
  const out: string[] = [];
  const items: unknown[] = raw;
  for (const s of items) {
    if (typeof s !== 'string' || out.length >= 5) continue;
    if (s === 'board:index') { out.push(s); continue; }
    if (s.startsWith('cat:')) {
      const k = s.slice(4);
      if (k !== 'adminsonly' && cats.includes(k)) out.push(s);
      continue;
    }
    if (/^topic:[1-9][0-9]*$/.test(s)) { out.push(s); continue; }
    if (s.startsWith('presence:')) {
      const h = s.slice(9);
      if (/^[0-9a-f]{64}$/.test(h)) out.push(s);   // anyone may watch anyone's online state
      continue;
    }
    if (s === 'feed:global') { out.push('feed:global'); continue; }   // the public feed's live channel
    if (s.startsWith('user:')) {
      const h = s.slice(5);
      if (me && h === me && /^[0-9a-f]{64}$/.test(h)) out.push(s);   // only your own
      continue;
    }
    if (s.startsWith('dmview:')) {
      /* "I have this conversation on screen right now" — an authed member's
         claim about their OWN viewport, used only to keep their own bell quiet
         while they watch a message arrive (handleDmSend asks the hub before
         notifying). By the thread's id (dmview:t<id>, 2026-09-13) or, one
         deploy longer, by the counterpart's hash. Refused on an
         unauthenticated socket. */
      const h = s.slice(7);
      if (me && /^(t[1-9][0-9]*|[0-9a-f]{64})$/.test(h)) out.push(s);
    }
  }
  return out;
}

/* ================= Discord webhook helpers (pure) =================
   isDiscordWebhook is a SECURITY validator: only a genuine Discord webhook
   endpoint is ever accepted, so a corrupted or hostile app_setting can never
   make the worker POST member content to an arbitrary host. discordSnippet
   turns a post body into a safe one-embed excerpt (control chars stripped so our
   highlight sentinels never reach Discord; capped at a comfortable length). */
export function isDiscordWebhook(u: unknown): u is string {
  if (typeof u !== 'string') return false;
  return /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(u.trim());
}

/* ================= Per-feed Discord subscriptions (pure) =================
   parseFeedScope turns one of OUR feed URLs — the exact thing an admin pastes
   when creating a per-feed Discord subscription — into the normalized trigger
   scope a fresh post is matched against. It accepts only our /api/comments/feed
   endpoint (absolute or relative) and reads the same selectors handleFeed serves:
     ?topic=<id>   -> 'topic:<id>'   (a single thread: fires on its replies)
     ?cat=<key>    -> 'cat:<key>'    (a board category: topics + replies)
     ?page=<page>  -> 'page:<page>'  (one article page's comments)
   Anything else (a non-feed URL, a bogus selector, an external host) returns null
   so the add is refused — the worker only ever fans out our own board activity.
   Pure + tested because it is the gate on what an admin can subscribe to. */
export function parseFeedScope(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  let u: URL;
  try {
    /* Relative paste ("/api/comments/feed?topic=219") resolves against a
       throwaway base; an absolute paste keeps its own host. */
    u = new URL(s, 'https://merecatholicity.com');
  } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.pathname.replace(/\/+$/, '') !== '/api/comments/feed') return null;
  const topic = u.searchParams.get('topic');
  if (topic != null && /^\d+$/.test(topic) && Number(topic) > 0) {
    return 'topic:' + Number(topic);
  }
  const cat = u.searchParams.get('cat');
  if (cat != null) {
    const key = cat.trim().toLowerCase();
    if (/^[a-z0-9-]{1,40}$/.test(key)) return 'cat:' + key;
    return null;
  }
  const page = u.searchParams.get('page');
  if (page != null) {
    const p = page.trim();
    if (/^\/[A-Za-z0-9._/-]{1,120}$/.test(p)) return 'page:' + p;
    return null;
  }
  return null;
}

/* A title is plain text (the journal sets it as textContent), so the inline
   markdown the body would render is reduced to its words: a link or an image to
   its text, emphasis, strike and code to what they wrap, an autolink to its
   address. An underscore counts as emphasis only at a word's edge, so a
   snake_case name survives. */
export function plainInline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .replace(/(\*\*|~~)(?=\S)(.*?\S)\1/g, '$2')
    .replace(/\*(?=\S)([^*]*?\S)\*/g, '$1')
    .replace(/(^|[^\w])__?(?=\S)(.*?\S)__?(?=[^\w]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Turn a Journal post body into { title, body }. The Journal shows forum posts
   as articles, but posts carry no title, so it is derived, always as plain text
   (plainInline: a link in the opening line gives the title its words, never its
   markdown — 2026-11-11, "[Lérins Press](https://…) is the new…" as a title):
     - an explicit leading markdown heading (#, ##, ###) is the title, stripped;
     - else a SHORT first line is the title and is dropped from the body, unless
       it carries a link, which would then be lost: that line stays in the body;
     - else a LONG first line yields a trimmed, word-boundary excerpt + ellipsis,
       and the whole body is kept (nothing is lost).
   Pure + tested; returns title:null only for an empty body. */
export function journalArticle(body: unknown): { title: string | null; body: string } {
  const src = String(body == null ? '' : body).replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;      // skip leading blank lines
  const firstRaw = i < lines.length ? lines[i] : '';
  const rest = () => lines.slice(i + 1).join('\n').replace(/^\n+/, '');
  const m = firstRaw.match(/^#{1,3}\s+(.+?)\s*#*\s*$/);
  if (m) return { title: plainInline(m[1]).slice(0, 160), body: rest() };
  const raw = firstRaw.trim();
  const first = plainInline(raw);
  if (!first) return { title: null, body: src };
  const MAX = 70;
  const linked = /\]\(|<https?:\/\//.test(raw);
  if (first.length <= MAX) return { title: first, body: linked ? src : rest() };
  let cut = first.slice(0, MAX);
  const sp = cut.lastIndexOf(' ');
  if (sp > 40) cut = cut.slice(0, sp);
  cut = cut.replace(/[\s,.;:!?—–-]+$/, '');
  return { title: cut + '…', body: src };
}

/* A human label for a scope, used in the admin list and the Discord embed footer
   so a subscription reads plainly ("Topic #219", "Category: general"). */
export function scopeLabel(scope: unknown): string {
  if (typeof scope !== 'string') return '';
  if (scope.indexOf('topic:') === 0) return 'Topic #' + scope.slice(6);
  if (scope.indexOf('cat:') === 0) return 'Category: ' + scope.slice(4);
  if (scope.indexOf('page:') === 0) return 'Page: ' + scope.slice(5);
  return scope;
}

/* ================= Shadow ban (global mute) — read filter =================
   shadowExcl builds the ONE SQL fragment that hides a shadowbanned identity's
   public content from every other reader. Appended to a query's WHERE, it drops
   rows whose <alias>.author_hash is in the shadowbans table. SECURITY/behaviour
   note: this is what makes the mute real, so a typo (wrong alias, wrong table,
   dropped NOT) would silently un-mute everyone — hence it is pure and tested.
   The per-call subquery alias (sb_<alias>) lets two of these coexist in one
   query, e.g. a reply AND its topic owner.
   It also hides what merecat wrote while merecat's master switch is off
   (2026-12-03, Domain.Merecat.unlessSwitchedOffSql: "no mention of merecat
   anywhere if its gated"), so its old forum replies leave every road a muted
   author's do, and come back untouched when the switch goes on. The kernel's
   one pure SQL string keeps this module free of env and D1. */
export function shadowExcl(alias: string): string {
  return '(NOT EXISTS (SELECT 1 FROM shadowbans sb_' + alias +
    ' WHERE sb_' + alias + '.hash = ' + alias + '.author_hash) AND ' +
    Merecat.unlessSwitchedOffSql(alias) + ')';
}

export function discordSnippet(body: unknown, max = 500): string {
  let s = String(body == null ? '' : body)
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')   // control chars, keep \n (U+000A)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (s.length > max) s = s.slice(0, max - 1).trimEnd() + '\u2026';
  return s;
}

/* Strip <think>...</think> spans from a token stream, across chunk borders.
   qwen3 reasons; the prompt decides whether it may (/think or /no_think — see
   merecatPrompt), and this filter guarantees no reasoning ever reaches the
   client either way. Holds back a small tail in case a tag is split between
   deltas; feed(null) drains it. A chat template that pre-opens the think
   block sends the reasoning with NO opening tag and a bare </think> at its
   end: before anything visible has started, such a close tag drops all that
   came before it (the guarantee the GPU twin carried, kept here since 2026-09-10). */
export function merecatThinkStripper(): (delta: string | null) => string {
  let carry = '';
  let inThink = false;
  let started = false; // trim leading whitespace once, after any think block
  return function feed(delta: string | null) {
    if (delta != null) carry += delta;
    let out = '';
    for (;;) {
      if (inThink) {
        const close = carry.indexOf('</think>');
        if (close === -1) { carry = carry.slice(-8); break; }
        carry = carry.slice(close + 8);
        inThink = false;
        continue;
      }
      const open = carry.indexOf('<think>');
      const bare = carry.indexOf('</think>');
      if (bare !== -1 && (open === -1 || open > bare)) {
        /* A close tag with no open before it: swallow it always; before any
           visible text has started, drop the reasoning buffered ahead of it. */
        if (started) out += carry.slice(0, bare);
        carry = carry.slice(bare + 8);
        continue;
      }
      if (open !== -1) {
        out += carry.slice(0, open);
        carry = carry.slice(open + 7);
        inThink = true;
        continue;
      }
      if (delta == null) { out += carry; carry = ''; }
      else { out += carry.slice(0, Math.max(0, carry.length - 7)); carry = carry.slice(-7); }
      break;
    }
    if (!started && out) { out = out.replace(/^\s+/, ''); if (out) started = true; }
    return out;
  };
}
