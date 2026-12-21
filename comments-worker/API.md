# The Mere Catholicity headless API

The dynamic side of the site is a real headless API: two Cloudflare Workers
over D1, R2, Durable Objects, Workers AI, and Vectorize. Every route is
same-origin under `merecatholicity.com` (no CORS on the comments worker). The
web app consumes it through `app/api.js` (reads via the `app/store.js` cache;
writes direct) and `app/live.js` (the two WebSockets), but **nothing in the
worker knows or cares whether the caller is the browser, a mobile app, or
`curl`** — identity is a key in the request body, not a cookie or session.

This file is the **contract**. It is written to be complete enough that an
iOS/Android developer can build a native client from it without reading the
worker source. Keep it current when a route changes. For the architecture and
the decoupling roadmap that this contract enables, see
[`DECOUPLING.md`](../DECOUPLING.md).

- **Two workers.** `comments-worker/` serves everything under
  `/api/comments*` and `/api/merecat*` on `merecatholicity.com` and
  `www.merecatholicity.com`. `contact-worker/` serves the contact form on
  `contact-api.merecatholicity.com` (its own custom domain).
- **Free-tier only.** Every feature stays inside Cloudflare's free plan; the
  design constraints below (one shared read bucket, top-8 retrieval, hibernating
  Durable Objects) exist to honor that.

---

## 0. Read this first if you are writing a native client

The API is already native-friendly in its bones — key-in-body auth, no cookies,
missing `Origin` is allowed — but nine things will bite you if you don't know
them up front. Each is detailed later; this is the checklist.

1. **Turnstile is a hard wall on four writes.** Posting a comment/topic/reply
   (`POST /api/comments`), saving your profile (`POST /api/comments/profile`),
   sending a DM (`POST /api/comments/dm/send`), and uploading an avatar
   (`POST /api/comments/avatar`) all require a Cloudflare Turnstile token, and
   the server rejects any token **not solved on `merecatholicity.com` /
   `www`** (`TURNSTILE_HOSTNAMES`). There is no API-key bypass. A native app
   must mint tokens via an embedded WebView on the production hostname, or the
   owner must register a second (mobile) sitekey and add its hostname. **Reads,
   edits, deletes, reports, watches, DMs read/block/delete, notifications, and
   every merecat endpoint carry no Turnstile.** See §3.4.
2. **Send no `Origin` header, or send exactly the site origin.** Every POST is
   origin-checked: a *present* `Origin` that isn't `https://merecatholicity.com`
   or `https://www.merecatholicity.com` is `403 Bad origin.`; an *absent* Origin
   passes. Native HTTP clients simply omit it. WebView-wrapped apps whose
   origin is `capacitor://`/`null`/a custom scheme will be rejected — they need
   allowlisting. See §2.3.
3. **Never send a `website` field.** It is a honeypot on `POST /api/comments`
   (and on the contact form). A non-empty `website` returns a *fake success*
   `{ok:true, status:'live'}` **with no `comment` object** — your post is
   silently discarded and a naive renderer that reads `d.comment` will crash.
4. **Budget your reads.** All read endpoints share **one** per-IP bucket:
   `READ_LIMIT` = 15 requests / 60 s / IP. A badge poller + a thread view + a
   chat-resume poll on one CGNAT'd IP will 429 each other. You must implement a
   read-budget governor (§2.4). 429s currently come back as HTTP 429 *and* a
   prose error; key on the **status code**, not the wording.
5. **You must reimplement the render + naming stack.** Bodies are stored as raw
   markdown-ish text; the server never renders. The pseudonym generator,
   markdown grammar, emoji whitelist, scripture autolinker, faith labels, and
   rank ladder all live only in the web client. §6 is the catalog of what to
   replicate and where a small server change would remove the need.
6. **The merecat chat is a WebSocket state machine, not an HTTP stream.** Ask
   flow is `POST /api/merecat/ask-init` → adopt the returned `chatId` → open
   `GET /api/merecat/live?chat=<id>` → send `{t:'auth',key}` → send
   `{t:'ask',...}`. The old `POST /api/merecat/ask` **is deleted (404).** §5.
7. **Deep-linking a comment: send `find` XOR `p`, never both.** On
   `GET /api/comments/board/topic`, `find=<commentId>` is honored *only when no
   `p` is present*; defaulting `p=1` silently disables the jump. §4.1.
8. **Two soft-success traps.** `POST /api/comments/backup` answers `200
   {ok:true, backup:{error:...}}` when R2 is unbound; several endpoints return
   `{ok:true}` idempotently whether or not anything happened (`/report`,
   `/approve`, `/admin` revoke, `/board/reads`). Do not treat `ok:true` as "the
   action changed state." §3.5.
9. **Avatars are your job to prepare.** The server accepts **only** a baseline
   JPEG that is **exactly 400×400** and **≤500 KB** (dimensions parsed from the
   JPEG itself, not trusted). PNG/WebP/HEIC are refused whatever the
   `Content-Type` claims. You resize + re-encode client-side. §3.3.

The merecat chat socket was **hardened** (unauthenticated sockets no longer
receive another member's answer tokens; the WS ask re-checks IP bans; the
`Upgrade` header is matched case-insensitively) — see §5.4 for the current
contract.

---

## 1. Base, transport, versioning

| | |
|---|---|
| **Base (comments/merecat)** | `https://merecatholicity.com` (and `www.`) |
| **Base (contact)** | `https://contact-api.merecatholicity.com` |
| **Content type** | `application/json` in and out, except: avatar upload is `multipart/form-data`; avatar GET returns raw image bytes; `/feed` returns RSS XML; contact form takes form-encoded; WebSocket frames are JSON text. |
| **CORS** | None on the comments worker (same-origin by design; a foreign *web* origin can never read it, a native client never needs it). The contact worker echoes CORS for the two site origins. |
| **Auth** | A client-generated random key string in the request body field `key` (or the WS `auth` frame). No cookies, no headers, no sessions, no expiry. §2.2. |
| **Versioning** | There is **no explicit API version** today. WebSocket board frames carry `v:1`; chat frames do not. `merecat` ask frames carry `rv` (retrieval build number, currently `15`). Treat the absence of a version header as a gap — pin your client to this document's date and watch `CLAUDE.md` for changes. Recommended fix in `DECOUPLING.md`. |

---

## 2. Conventions

### 2.1 Response envelope

Every JSON response is `{ok:true, …}` or `{ok:false, error:"<human
sentence>"}`. Exceptions: `/feed` (RSS body, plain-text errors), `GET /avatar`
(raw bytes, plain-text errors), and the WebSocket upgrade endpoints (plain-text
HTTP errors, then framed JSON).

- Unknown route → `404 {ok:false, error:"Not found."}`
- Any uncaught server error → `500 {ok:false, error:"Server hiccup. Please try
  again shortly."}` — and so does an answer the egress guard refused (2026-09-17:
  a textual answer or live frame that would have carried a worker secret never
  leaves; a client cannot tell the two apart, by design).
- Trailing slashes are stripped before routing (`/api/comments///` == `/api/comments`).

### 2.2 Identity

The client invents a random secret string (`key`); the server stores and
compares **only** `sha256hex(key)` (lowercase hex SHA-256 of the UTF-8 bytes).
Possession of the string *is* the account — there is no registration step. The
hash is a member's public id, used to address them (DMs, mentions, profiles,
admin actions). The key travels in **every** authenticated call; the hash
authenticates nothing on its own.

**The public id is the secret's unsalted digest, and that is a real cost.** One
round of SHA-256 over a guessable key is a wordlist away from the key itself, so
a member who types a passphrase instead of keeping the generated string is only
as safe as that passphrase. Two consequences a client must know: the roster is
keyed (`POST /dm/directory`, 2026-09-18) rather than an anonymous read, and a
generated 43-character key is the only shape this design is actually safe under
— a client that lets a member invent one should say so plainly.

**The public id (2026-09-18, layer three): what crosses the wire is a `pubid`,
not the account hash.** `pubid = SHA-256(PUBLIC_ID_PEPPER || hash)` — the SAME
64-hex shape (every id field keeps its name: `author_hash`, `hash`,
`sender_hash` still), so a client keeps treating a member id as an opaque
token, but inverting one needs a pepper the edge never serves. Every member id
you RECEIVE is a pubid and every member id you SEND (a DM `to`, a mention, a
block) must be the pubid you were served; the server resolves it back. Learn
your OWN id from `/prefs`'s `me`, never by hashing your key. Gated behind the
pepper: until it is set the wire carries raw hashes exactly as before (the
valve). An account hash sent where an id is asked for names nobody: the one-deploy
tolerance for old `?u=<hash>` links retired 2026-11-04.

- **Generate:** 32 random bytes → base64url (`+`→`-`, `/`→`_`, strip `=`), ~43
  chars. (Web client: `crypto.getRandomValues` + `btoa`.) **Do this; do not let a
  member type a key.** A generated key is the only shape safe under §2.2.
- **The weak-key floor (2026-09-18).** A key of fewer than twenty characters, or
  drawing on fewer than three character classes, is `weak`. A WRITE (a
  `POST_LIMIT` road) from a weak key is refused `400 {ok:false, weak_key:true,
  error:"…"}` — outright for an identity with no history, and, from **2026-10-18**,
  for every identity. A read is never refused, so a member holding a weak key can
  still sign in and be told. Your client should mirror this: refuse to MINT a weak
  key, and ask (never silently refuse) when a member pastes one, because the key
  is the account and there is no rotation road yet. The rule is one predicate,
  `Domain.Auth.keyAcceptable`, shared by client and server.
- **Transport of the key:** JSON body field `key` on keyed POSTs; multipart
  field `key` on avatar upload; WS frame `{"t":"auth","key":"…"}` on the chat
  socket. Never in a URL.
- **Derive the hash yourself** to render your own name/controls, but the server
  re-derives it from `key` on every call.
- **Auth tiers:** *public* (no key) · *keyed* (any key) · *admin* (the key's
  hash is a row in the `admins` D1 table). Admin refusals are a uniform `403
  {ok:false, error:"No."}`.
- **Blocked identities:** a locked/IP-banned/legacy-banned identity gets `403
  {ok:false, blocked:"locked"|"ipban"|"banned", error:"Interaction is not
  available."}` on gated calls. The web client treats any `{blocked}` response
  as a forced logout (clears the key, redirects to `terms.html`). Your client
  should do the same. Note: this gate is applied to **writes and the two unread
  polls**, not to every keyed read — see §2.6.

### 2.3 Origin

`originOk`: a POST (and either WebSocket upgrade) with a *present* `Origin`
header not in `{https://merecatholicity.com, https://www.merecatholicity.com}`
→ `403 {ok:false, error:"Bad origin."}`. A *missing* `Origin` is allowed
(native clients: omit it). GETs are not origin-checked. This is the CSRF wall
for browsers; it does not authenticate a native client (which the `key`
already does).

### 2.4 Rate limits

Three per-IP sliding windows (`CF-Connecting-IP`), all Cloudflare rate-limit
bindings (`simple`, only 10 s/60 s windows are supported):

| Bucket | Limit | Covers |
|---|---|---|
| `POST_LIMIT` | **5 / 60 s** | Member writes: post, edit, delete, DM send, report, watch mutations, profile save, avatar upload, avatar delete, merecat ask-init, merecat forward/delete, board read/read-all, deleteuser. |
| `READ_LIMIT` | **15 / 60 s** | **One shared bucket** across *all* reads (public GETs and keyed POST-reads) **and most admin actions** (`meta`, `audit`, `trust`, `moderate`, `move`, `board/admin`, `profile/admin`, `profile/clear`, `lock`, `ipban(s)`, `rdns`, `approve`, `pending`, `report/dismiss`, `admins`, `admin`, `backup`, `chat/save`). |
| `CONNECT_LIMIT` | **10 / 60 s** | WebSocket upgrades only (`/api/comments/live`, `/api/merecat/live`). Own bucket so a reconnect storm can't starve reads. |
| `SEND_LIMIT` (contact worker) | **3 / 60 s** | The contact form. |
| `LIST_LIMIT` (contact worker) | **5 / 60 s** | The press's mailing list doors. |

429 bodies are `{ok:false, error:"Too many …"}` (wording varies per endpoint);
`/feed` and the WS upgrades return plain text. **A native client with any
background polling MUST implement a read-budget governor** — the web client's
is `readMark`/`readPace`/`readEase` in `comments.js` (§6, "read-budget
coordinator"): stamp every polled read into a rolling 60 s ledger, stretch the
next poll to ≥12 s when within 2 of the ceiling, and open an 8 s ease window
whenever any response looks throttled. Without this, a badge poll + a thread
open will 429 the user's own taps — especially behind CGNAT where many users
share one v4.

Some admin **mutations** ride `READ_LIMIT` rather than `POST_LIMIT` (see the
table). An admin dashboard therefore shares one 15/60 s bucket across its list
reads and its moderation actions.

**Application quotas** (separate from rate limits, stored in the merecat DB):
per-member **10 questions/day** (only when `user_cap_on`), global **150/day**,
reset at **00:00 UTC**. Admins bypass both but are still tallied. Over both
sits the **AI budget guard** (on by default): before every ask and every
`@merecat` mention the worker reads the account's Workers AI meter and refuses
at the admin's line (95% of the free day unless moved) — **admins included**.
A guard refusal carries `quota:true` and `reset_in_h`, the whole hours until
00:00 UTC; when the meter cannot be read the guard stands open.

### 2.5 Caching & freshness

Public GET reads carry `Cache-Control: public, max-age=300`, dropping to
`max-age=60` when the request carries `?fresh=1`. Keyed/admin POST reads carry
no cache header. `/feed` is `max-age=1800`. `GET /avatar` is `max-age=86400`
on a hit, `300` on a miss. **Back-room refusals are served *with* the normal
cache header** so they are byte- and cache-identical to genuine 404/400s (a
prober can't distinguish a hidden category from a nonexistent one).

Freshness idiom: after a write, a client should bypass its own cache for its
own reads for ~90 s (the web client stamps `mc-posted-at` and sends
`cache:'no-store'`; keyed users also append `fresh=1` to select the 60 s
server profile). `fresh=1` is **not** authentication — it only selects the
shorter cache TTL.

### 2.6 Pagination, caps, timestamps

- **Page size is 20** almost everywhere (`topics`, `replies`, `search`,
  `author posts`, `notifications`, `dm/threads`, `dm/thread`). Exceptions:
  `admin/threads` per=30; page comments are un-paginated with a hard `LIMIT
  500`; `/feed` is `LIMIT 50`; merecat `/chat` returns up to `LIMIT 400`
  messages; `/chats` up to 50; audit is `300+300+200`.
- `p` clamps to `[1, 1000]` (`min(1000, max(1, floor(Number(p)||1)))`). List
  responses carry `{items|topics|comments|threads|messages, total, page, per}`.
- **Text caps** (all: CRLF→LF, trimmed, and `CONTROL_RE` `[\x00-\x08\x0b-\x1f\x7f]`
  refused — tab and newline allowed): body 4000, title 120 (min 3), nick 40,
  bio 500, signature 200, report reason 200. These control-char bars are what
  make the search-highlight sentinels (`U+0002`/`U+0003`) collision-free.
- **All timestamps are unix seconds** (integers). Only `/feed` (RFC-1123) and
  the client render anything human. Compute local time yourself.

### 2.7 Full error catalog

Statuses used: `200` (success, incl. soft/idempotent), `400` (bad
request/validation), `403` (bad origin · Turnstile fail · `{blocked}` · admin
`"No."` · locked topic · back-room refusal), `404` (not found · hidden
resource), `413` (avatar too large), `429` (rate limit), `500` (server), `503`
(binding unavailable). Non-JSON error surfaces: `/feed` and `GET /avatar`
(plain text), WS upgrades (plain text + close codes).

---

## 3. Comments & board

### 3.1 Reads (public, cacheable, `READ_LIMIT`)

| Route | Query | Returns |
|---|---|---|
| `GET /api/comments` | `page` (required — a commentable path (§7.1) whose section the admin has OPENED, or `journal:<article id>` while the journal switch is on and the article is live; anything else, a closed section included, → `400 "Unknown page."`); `fresh` | `{ok, anon, comments:[…]}` — a page's `live` comments, `ORDER BY id LIMIT 500` (no pagination). |
| `GET /api/comments/board` | `fresh` | `{ok, cats:{<catKey>:{topics, posts, last, latest:{topic_id,id,title,author_hash,nick,created_at}}}}`. **Categories with zero live posts are absent.** Back room excluded. |
| `GET /api/comments/board/cat` | `cat` (required key), `p`, `q` (title filter), `fresh` | `{ok, topics:[…], total, page, per:20}`. `ORDER BY sticky DESC, last DESC`. |
| `GET /api/comments/board/topic` | `id` (required), `p`, `find` (comment id — **only when no `p`**), `fresh` | `{ok, anon, cat, topic:{…}, replies:[…], total, page, per:20}`. Replies `ORDER BY id ASC`. |
| `GET /api/comments/board/author` | `hash` (required 64-hex), `p`, `fresh` | `{ok, items:[{comment_id,topic_id,title,cat,created_at,snippet}], total, page, per:20}` — a member's live forum posts, newest first. |
| `GET /api/comments/search` | `q`, `cat`, `author` (64-hex), `sort` (`new`\|else bm25), `p`, `fresh` | `{ok, items:[{comment_id,topic_id,title,author_hash,nick,cat,created_at,snip}], total, page, per:20, q}`. **Never 500s** — an empty/unusable query or any SQL error returns the empty envelope. |
| `GET /api/comments/profile` | `hash` (required), `fresh` | `{ok, profile:{hash,nick,bio,signature,avatar,faith,faith_detail,posts,assigned,admin}}`. `assigned` is the **server-computed pseudonym**; `admin` is public. `faith_detail` is `{tradition, branch, sub, catholic, confessions, bcp, note} | null` (legacy `nicene`/`indo-european`/`seeker` rows return `faith: null, faith_detail: null`). |
| `GET /api/comments/feed` | `topic` \| `cat` \| `page` (precedence in that order) | RSS 2.0 XML. Renders `displayName` server-side. |
| `GET /api/comments/journal` | `p` (the list) · `id` (one article) · `fresh` | `{ok, journal, comments, articles:[…], total, page, per}` — the Journal's articles, newest first; with `id`, `{ok, journal, comments, article:{id, title, body, author, created_at, edited_at, media_key, media_expired}}` (the article's own page carries its attachment, as the topic does; the list carries none). `journal` is the Journal topic's title, `comments` whether each article carries a comments section. `404 "The journal is not available."` while the Journal is switched off. |
| `GET /api/comments/config` | — | `{ok, apiVersion, media:{enabled, kinds:{dm,wall,board}, max_bytes:{image,video,audio}, audio_max_seconds, autocompress, sections:{dm,wall,board}}, cats:[{key,label,blurb,order,link?}], faiths:[{code,label,order}], ranks:[{min,label}], pages:[…], bot_hash, bible:[{slug,spellings}], emoji:{custom,named,data_url}, social:{enabled}, merecat:{enabled}, comments:{pages:[…], journal}, calls:{enabled, idle_hangup, idle_seconds}, turnstile:{skip_established}}` — the shared constants a native client would otherwise triplicate. `social.enabled` is the Feed/member-wall kill switch (below): a client MUST hide the Feed and the profile wall when it is false, though the server refuses those surfaces regardless. `merecat.enabled` is merecat's master switch (§5, 2026-12-03; `false` unless an admin has stored a literal `1`): a client MUST NOT offer the librarian while it is false (its tab and page, `@merecat` in a mention picker, an "ask" on a selection), and the server refuses every member-facing merecat road regardless. `comments.pages` is the list of commentable paths whose section is OPEN and `comments.journal` whether every journal article carries one (2026-09-10): a client renders no comments widget for a page not listed (and spends no read on it); the server refuses a closed page exactly as an unknown one. `media.sections.<ctx>` is the per-SECTION policy (2026-08-02): `{kinds, voice, max_bytes:{image,video,audio}, audio_max_seconds}` plus `scan` on `wall`/`board` only — `dm` carries **no** `scan` field because DM media is E2E ciphertext and structurally unscannable; the absence is the statement. The flat legacy fields beside `sections` are kept for older clients. Gate client-side from the served policy, never a literal (everything is admin-tunable). Cacheable. |
| `GET /api/comments/avatar` | `hash` (required), `v` (cache-buster) | Raw JPEG bytes, `max-age=86400`, `nosniff`, `CSP default-src 'none'`. **No rate limit.** |
| `GET /api/comments/og/image` | `h` (64-hex `og_cache` URL hash) · OR `u`, `exp`, `sig` (5-min HMAC-signed ephemeral preview) | Raw raster image bytes (PNG, JPEG, WebP, GIF; ≥ 32×32; never SVG), `nosniff`, `CSP default-src 'none'; sandbox`, `CORP same-origin`. Public `h` caches `public, max-age=86400` (AI-screened during cache warm unless bypassed for trusted/admin callers or own-host URLs); ephemeral `u`/`exp`/`sig` caches `private, max-age=300`. `READ_LIMIT`. |
| `GET /api/comments/ads` | — | `{ok, settings:{enabled, railOn, homeOn, feedOn, forumIndexOn, forumCatOn, topicOn, searchOn, libraryIndexOn, libraryOn, articlesOn, journalIndexOn, journalArticleOn, feedEvery, topicEvery, topSchedulePct, topWeightPct, refreshMins}, totalScheduled, revised, fetchedAt, items:[{slug, title, author, collection, collectionName, seriesNo, description, url, cover, released, scheduleRank, hasCard}]}` — released Lérins Press books synced from `press.merecatholicity.com/rss.xml` and ranked against `/schedule/` (`items` is `[]` when `settings.enabled` is false). `Cache-Control: public, max-age=300`. `READ_LIMIT`. |
| `GET /api/comments/ads/cover` | `slug` (required), `kind` (`card`? for 1200×630 OG card with cover fallback) | Raw raster cover image bytes (WebP, JPEG, or PNG; ≤ 2 MB) for a released book in the synced catalogue, `Cache-Control: public, max-age=604800, immutable`, `nosniff`, `CORP same-origin`. Unknown/unreleased slug → `404`. `READ_LIMIT`. |

**Row shapes.** A comment/reply row is `{id, author_hash, nick, assigned,
signature, avatar, faith, body, created_at, edited_at, posts, rank, og_url}`
(replies and topic heads on `GET /api/comments/board/topic` and `POST
/api/comments/board/admin` also carry `media_key, media_expired`; `GET
/api/comments` comments carry `og_url`). A topic head adds `title, locked, sticky`.
`og_url` is `null` (auto best-card resolution), `""` (preview dismissed via
`×`), or the canonical pinned URL from `body`. A category topic row is `{id, title,
author_hash, nick, assigned, created_at, locked, sticky, replies, last,
last_id}`. **`assigned` is the server-resolved pseudonym** — present on every
author-bearing row now (comments, topic, replies, board latest-poster, search
items, DM `other`/threads as `assigned`, notifications as `actor_assigned`,
`/dm/directory` users), so you no longer need to derive it from the hash. `nick`
is still `null` when unset (show `nick || assigned`). `rank` is the scriptorium
label and rides wherever `posts` does (comments, topic view, `/profile`); the
raw `posts` count is still there. `faith` is a derived code resolved via
`Domain.Faith` from the 9 top-level codes served in `/config` (`faiths`:
`assyrian`, `oriental-orthodox`, `eastern-orthodox`, `catholic`, `lutheran`,
`anglican`, `reformed`, `christian`, `seeking`) plus optional branch/sub/catholicity
suffixes (e.g. `catholic:rome:latin-trad`, `anglican:anglo-catholic`,
`christian:nicene`); legacy `nicene`/`indo-european`/`seeker` rows are hidden as `null`,
and `/api/comments/profile` also serves `profile.faith_detail` (`{tradition,
branch, sub, catholic, confessions, bcp, note} | null`).
**`author_admin`** (2026-11-04) is true when the row's author is an admin, false
otherwise: on a page comment, a topic head and its replies (the back room's
too), a feed or member-wall post and its comments, the live `new-reply` frame's `comment` and a post's own answer. It is
the server's word because only the server sees whose ACCOUNT wrote the row: a
client holding a list of admin hashes cannot match it against `author_hash`,
which is the public id. Other author rows (category lists, search, latest
poster) do not carry it.

**Search highlight.** `snip` wraps matched terms in `U+0002…U+0003`. Split on
those control bytes into highlight spans; never display them raw, and never
`innerHTML`.

### 3.1b The pages a stranger arrives by (HTML and XML, not JSON)

Four roads on the zone itself answer with a document rather than an envelope.
They take `READ_LIMIT` like every other read, need no identity, and show only
what the public RSS feed already shows — a `live` topic in a board category,
never the back room (`board:adminsonly`), never a held or shadowed post.

| Route | Returns |
|---|---|
| `GET /@<handle>` | `profile.html` from the origin with the member's share card injected (`lib.ts`). |
| `GET /t/<id>-<slug>` | `community.html` from the origin with the THREAD injected (`routes/seo.ts`): `<title>`, the OG/Twitter card, `<link rel="canonical">` pointing at this URL, and the topic plus its first 50 replies as escaped paragraphs where the board section stands. The id decides; the slug is cosmetic and any slug (or none) resolves. A `<base href="/">` rides in the head because this path is one directory deep — the client removes it on boot and puts the reader on `community.html?topic=<id>`. Unknown, held, back-room or shadowed → `404 "No such thread."` |
| `GET /feed` · `/feed.xml` · `/rss` · `/rss.xml` · `/atom.xml` | RSS 2.0: the 50 newest live board posts across every open category, each linked to its thread's own `/t/` URL. The per-topic and per-category feeds stay at `/api/comments/feed?topic=|cat=`. |
| `GET /sitemap-threads.xml` | A sitemap of every live thread's `/t/` URL (2000 newest), `lastmod` from its last post. `docs/robots.txt` names it beside the static `sitemap.xml`. |

### 3.2 Writes (keyed)

**`POST /api/comments`** — the single write pipeline. `POST_LIMIT`, **Turnstile
required**, `blockedReason`-gated, origin-gated.

Target is exactly one of three shapes:
- reply: `{topic:<int>}` — topic must be a live, unlocked root; a locked topic
  → `403 "This topic is locked."`
- new topic: `{cat:<key>, title:<string>}` — title trimmed, 3–120 chars.
- page comment: `{page:<a commentable path whose section is OPEN, or journal:<article id> while the journal switch is on and the article is live>}` — a closed section is refused exactly as an unknown page (`400 "Unknown page."`).

Common fields: `body` (required unless a valid `media_key` rides along, ≤4000),
`token` (Turnstile, required), `key`, and optional `media_key` (a board
attachment from `POST /board/media` — **board topics and replies only**: an
article page refuses it, the back room refuses it outright, and the claim
re-checks the board kinds mask + per-kind cap, so an upload smuggled through
another context still fails here), `og_url` (optional link-preview choice:
omitted/`null` = automatic best-card, `""` = dismissed, or a canonical URL
validated in `body`), `faith` (fill-only into your profile),
`mentions` (array of 64-hex hashes, ≤10 — see the honor-system note in §6),
`tz` (IANA-ish string, display-only), `ipv4`/`ipv6` (client-fetched
opposite-family address for ban coverage, §6), and **never** `website`
(honeypot, §0.3).

Returns `200 {ok:true, status:"live"|"pending", comment:{id,title,author_hash,
author_admin,nick,signature,avatar,faith,body,created_at,media_key,og_url}}`. `status` is `pending` when the
AI screen (or the ≥3-links rule, or `MODERATION_MODE=hold-all`, or an AI
error) holds it — a `pending` post is invisible to others until an admin
approves it. There is **no `held` status for comments**; `pending` *is* held.
Side effects on a live board post: topic stats refresh, author auto-watch,
mention + reply notifications, `@merecat` auto-reply if the unquoted body
contains `@merecat`, dual-stack IP capture, and a **live broadcast** to the
board WebSocket (§5.1).

**Media uploads** (`POST /api/comments/wall/media` and `POST
/api/comments/board/media`) — `multipart/form-data` with `key` + `file`.
`POST_LIMIT`, gated, **no Turnstile** (the linking post is the Turnstile gate),
and the identity must be ESTABLISHED (a saved profile, a comment, or a wall
post — i.e. has passed Turnstile at least once; a fresh key gets `403
"Attachments unlock after your first post or profile save."`). The two routes enforce their own SECTION's
policy (2026-08-02): kinds mask (`media_kinds_wall` vs `media_kinds_board`),
per-section per-kind byte caps (from `/config` `media.sections.*`), each
section's own storage budget (live per-`ctx` SUM; 90% of
`media_cap_wall_bytes`/`media_cap_board_bytes` → `507`), and each section's AI
image screen toggle (`media_scan_wall`/`media_scan_board`, on by default —
flagged images get `422`; fail-open when the model itself errs). Images are
magic-byte-sniffed (jpeg/png/webp only); video/audio validate against the exact
whitelist (video: mp4/quicktime/webm; audio: mpeg/mp3/mp4/x-m4a/aac/webm/ogg/wav
— Domain.Media is the source). Returns `{ok,
media_key:"wall/<i|v|a>/<64hex>", size, kind}`; the key is UNLINKED until a
post claims it (unlinked orphans sweep after ~15 minutes; the claiming post
re-stamps the row's accounting section, so budgets and purges always follow
where the media actually lives). Serve with
`GET /api/comments/wall/media?key=…` — keyless, public, cacheable a day,
`nosniff` + deny-all CSP + CORP; a key linked into the back room answers the
byte-identical 404 a missing object gets.

**1v1 voice calls (2026-08-03).** Media is peer-to-peer DTLS-SRTP (genuinely
E2E — the operator relays only setup metadata; a TURN relay carries opaque
ciphertext). Setup rides two keyed POSTs, **no Turnstile** (ring-spam is fenced
by keyedGated + POST_LIMIT + the ESTABLISHED-identity gate + block-with-fake-
success; the remedy is block, the Signal semantic):
`POST /call/offer {key, to, call, sdp}` (`to` 64-hex, `call` 16–64 hex minted
by the caller, sdp `v=`-prefixed ≤32 KB; refuses self/bot; **a dm_blocks row
answers a fake `{ok:true}`** — the caller rings out to silence,
indistinguishable; else fans `{t:'call-offer', from, call, sdp}` to
`user:<to>`, STORES the offer for the ring (`calls_pending`, 2026-09-12) and,
when the callee has no live socket, rings their phone by Web Push — `{kind:
'call', tag:'call:<from>'}`, URL `messages.html?dm=<from>&call=<id>` — so the
app can fetch the offer and ring an answerable panel). `POST /call/answer
{key, to, call, sdp, late?}` (symmetric; `late:1` says the callee answered
from the stored offer, and the caller re-sends every ICE candidate; stamps
the row answered; read-marks any missed-call row from that caller, targeted).
`POST /call/pending {key, call}` (READ_LIMIT) → `{ok, pending:true, from,
sdp, age}` for the callee while the call is fresh (the ring + 15 s), untaken
and not yet missed, else `{ok, pending:false, answered}`; anyone else gets
the empty answer. `POST /call/end {key, call, to, reason}` — `reason` one of
`Domain.Call.endReasons` (`noanswer` · `canceled` · `busy` · `hangup` ·
`declined` · `failed`). What it records is `Domain.Call.callOutcome`'s rule,
once per call (`ended_at` is the lock, whichever party reports first): the
CALLER's `noanswer`/`canceled`/`busy` is the MISS — the thread's line
`call:missed`, the coalesced `'call'` bell, a `{kind:'call-missed'}` push
replacing the ring's by its tag when the callee is away; either side's
`declined` writes `call:declined` (no bell); any end after the answer writes
`call:answered:<secs>` with the server-measured length; an unanswered
`hangup`/`failed` only stamps the row so the hourly `sweepCalls` backstop
(two minutes on, no push) never counts a call that ended in front of both.
The lines are quiet system DMs (`enc` 2) from the caller; the client draws
them by side through `mcCore.callLineText`. The bell rings ONLY for a missed
call — never at the offer.
`POST /call/turn {key}` (POST_LIMIT + established) → `{ok, iceServers, relay}`
— short-TTL Cloudflare TURN credentials when the TURN key pair AND the
`calls_turn` admin toggle stand, else the free STUN-only fallback
(`relay:false`). Transient signaling (ICE batches + end/decline/busy/taken)
rides the live socket's `t:'call-sig'` frame `{to, call, kind, payload}` —
relayed to `user:<to>` tagged with the authenticated sender, ≤4 KB, no
storage. `GET /config` serves `calls:{enabled}`; app_settings `calls_enabled`
(global kill switch, server-enforced) and `calls_turn` are admin-set in
`/admin/settings`. **The TURN guard (2026-09-17):** the usage chain (23:30 UTC)
reads the month's relayed egress and, at `turn_guard_pct` of the free pool
(default 95), sets `calls_turn` to `0` (`updated_by: turn-guard`) and alerts; the
monthly chain sets it back to `1` on the 1st — only if the guard switched it
off and it is still off (`Domain.Call.turnGuardStep`). Notification kind `'call'` (migration 0009); the pending-call
store `calls_pending` (migration 0015: call PK, from_hash, to_hash, sdp,
created_at, answered_at, missed_at — a day's rows, not a call log).

### Reactions (2026-09-12)

ONE ledger for every public target — `post` (any row of `comments`: a topic
head, a reply, an article-page comment), `wall` (a feed post), `wallc` (a feed
comment); a DM reaction is not a target (it lives on the message row, §4.1).
One reaction per member per target: exactly one emoji or one custom-pack
`:token:`, validated by `Domain.Reaction.normalizeReaction` — the same grammar
a DM reaction runs — a different emoji replaces, `''` withdraws. You may react
to your own post (it rings no bell). Every served post row carries `reacts`
(`[{e, n}]`, most given first) and `react_me` (`''` for none — on the CACHED
public board reads it is always `''`; ask `/reacts`); `likes` (the total) and
`liked` (`react_me ? 1 : 0`) ride along for one deploy of cached clients.

| Route | Body | Returns | Gate |
|---|---|---|---|
| `POST /api/comments/react` | `{key, target, id, emoji}` | `{ok, target, id, emoji, reacts, liked, likes}`. Visibility is the target's own: a live row; a back-room post only to an admin (else the same `404 'That post is gone.'` a missing post gives); the wall's targets behind the social switch (same 404). Rings the author's bell (`react` / `wall-react`, coalesced: one row per reactor per post, reopened after read, never for your own post or the bot, withdrawn with the reaction). Fans `{t:'react', target, id, reacts}` live over the target's scope (`topic:<id>` / `feed:global`). | `POST_LIMIT`, gated, no Turnstile. |
| `POST /api/comments/reacts` | `{key, target, ids:[…≤60]}` | `{ok, target, mine:{id: emoji}}` — the caller's own reactions over a batch (the board's payloads are cached, so "mine" rides this). A non-admin never learns a back-room id here. | `READ_LIMIT`, gated. |
| `POST /api/comments/react/who` | `{target, id}` | `{ok, target, id, who:[{hash, nick, avatar, emoji}], more}` — who reacted and with what, capped at 60, muted reactors hidden; a back-room post (or a wall target with the switch off) answers the empty list a missing post gives. `likers` rides beside `who` one deploy. | `READ_LIMIT`, public. |

### Feed & member walls (when `social_enabled` is on)

| Route | Body | Returns | Gate |
|---|---|---|---|
| `POST /api/comments/wall/feed` | `{key, cursor?}` | `{ok, posts:[…], next, me}` — each post row includes `id, author_hash, author_admin, nick, assigned, avatar, faith, posts, rank, body, created_at, edited_at, media_key, media_size, media_expired, comments, og_url, reacts, react_me, likes, liked`. | `READ_LIMIT`, keyed. |
| `POST /api/comments/wall` | `{key, hash, cursor?}` | `{ok, posts:[…], next, me, hash}` — one member's wall, same post row shape (`og_url` included). | `READ_LIMIT`, keyed. |
| `POST /api/comments/wall/post/get` | `{id, key?}` | `{ok, post:{…}, comments:[…], me, notif_unread?}` — post and comment rows both include `edited_at` and `og_url`. | `READ_LIMIT`, public (key optional). |
| `POST /api/comments/wall/post` | `{key, token, body?, media_key?, og_url?, mentions?}` | `{ok, id, status, og_url}` (`og_url`: `null` auto, `""` dismissed, or pinned URL in `body`). | `POST_LIMIT`, **Turnstile**, gated. |
| `POST /api/comments/wall/comment` | `{key, token, post, body?, media_key?, og_url?, mentions?}` | `{ok, id, status, og_url}`. | `POST_LIMIT`, **Turnstile**, gated. |
| `POST /api/comments/wall/edit` | `{key, id, comment?:bool, body, og_url?}` | `{ok, status, edited_at, og_url}` (omitting `og_url` keeps `""` dismissal or re-validates a pinned URL against `body`). | `POST_LIMIT`, gated, no Turnstile. |

### The social layer's global kill switch

`app_settings.social_enabled` ('1' default; `Domain.Wall.enabledFrom` is the
rule, so only a literal `'0'` turns it off). Off, the Feed and every member wall
are inaccessible **to everyone, admins included**, and each surface answers as
though it never existed rather than announcing a switch: `/wall/feed`, `/wall`,
`/wall/post`, `/wall/comment`, `/wall/edit` and `POST /wall/media` return
**404 `{ok:false,error:'No such page.'}`**; `/wall/post/get` returns the
byte-identical **404 `'That post is gone.'`** a deleted post gives, so a shared
`feed.html?post=<id>` link cannot tell the two apart, and so does `/react` on a
`wall`/`wallc` target; `/react/who` returns the
empty list an unknown post already gives. Notifications of kind
`'wall'`/`'wall-like'`/`'wall-react'` drop
out of the list and BOTH unread counts, and `kind:'wall'` bookmarks drop out of
`/bookmarks` while `POST /bookmark {kind:'wall'}` falls into the pre-existing
`'Bad request.'` — so no badge or saved row points at something unreachable.

**Nothing is deleted.** Every `wall_posts`, `wall_comments`, `reactions`,
`bookmarks` and `notifications` row survives untouched and returns exactly as it
was when the switch goes back on.

Deliberately still open when off: **`/wall/delete`** (an author or admin must
always be able to retract), **`GET /wall/media`** (it serves forum attachments
too — `ref_type='board'`), the admin **`/pending` + `/approve`** wall branches
(so held content is never stranded), and every storage sweep. The gate on the
wall UPLOAD rides the ROUTE, not `mediaUpload`, because `POST /board/media`
shares that handler.

Propagation is up to ~5 minutes: `getAppSettings` caches per isolate for 300 s
(the saving isolate busts only its own) and `/config` is edge-cached 300 s.

### Comments sections are admin-switched (2026-09-10)

`app_settings.comments_pages` (a CSV of commentable paths whose section is
open; absent/empty = none, **the default**) and `comments_journal` (`'1'` =
every live journal article carries a section keyed `journal:<article id>`;
anything else = none, **the default**). `Domain.Comments` holds the rules —
NOTE the polarity is the opposite of the social switch's: only a literal `'1'`
/ a listed path opens anything. A closed section is **indistinguishable from a
page that never had one**: `GET /api/comments`, `POST /api/comments` and
`GET /api/comments/feed` answer the genuine unknown-page **`400 "Unknown
page."`** for a commentable page switched off and for a `journal:<id>` whose
switch is off or whose article is not live in the standing journal (journal on;
the topic a live board topic outside the back room by an unmuted author; the
article its head or a live unmuted reply — the same predicate
`GET /api/comments/journal` applies); `POST /api/comments/edit` answers the
missing-row **`403 "Not yours, or already gone."`**.

**Nothing is deleted by a switch**; every row returns when the section
reopens. Still open when closed: `POST /api/comments/delete` (retraction),
`/meta` (admin-keyed; it takes a journal key too), `/pending` + `/approve`, and
every sweep.

**A deleted journal article retires its comments**: the head or a reply of the
journal topic deleted (`/delete`, `/moderate` delete, `/deleteuser`)
soft-deletes every `journal:<its id>` row (the head deleted retires every
article's), the monthly cron sweeps as the backstop, and the ordinary 30-day
hard prune follows. Re-pointing `journal_topic` deletes nothing.
`GET /api/comments/journal` carries `comments:<bool>` on both shapes, so a
client mounts a section on the server's word alone. Propagation is the social
switch's ~5 minutes.

**`POST /api/comments/edit`** — `{id, key, body, og_url?}`. `POST_LIMIT`, gated, **no
Turnstile** (despite older docs; the web SDK sends a `token` the server
ignores). An attachment survives a body edit untouched; a media-only post
(empty body) cannot be edited at all. The author's, or — since 2026-09-12 — any admin's (an admin keeps edit AND delete over every member's post, as over every profile; an admin edit is logged `admin_post_edit`); the same rule holds for `/wall/edit`. A comment under a CLOSED section (its page
switched off, or its journal article's) is refused with the same `403`.
`og_url` follows the same rule as `POST /api/comments` when supplied (`""`
dismisses, a URL in `body` pins, `null`/absent-from-body resets to `null`);
omitting `og_url` preserves an existing `""` dismissal or re-validates a
previously pinned URL against the edited `body`.
Re-screens; a flagged edit drops the
post to `pending`. Returns `{ok, status, edited_at, og_url}`. `403 "Not yours, or
already gone."` otherwise.

**`POST /api/comments/delete`** — `{id, key}`. `POST_LIMIT`, gated, no
Turnstile. Soft delete (`status='deleted'`). **Doubles as the admin delete**:
if the caller is an admin the author check is dropped, so an admin deletes any
comment through this route. `403 "Not yours, or already gone."` otherwise.

**`POST /api/comments/report`** — `{key, id, reason?}` (reason ≤200). Keyed,
`POST_LIMIT`, gated. Flags a live post for moderators; **never changes its
status** (anti-brigade). Idempotent `{ok:true}` for a fresh or duplicate
report. `404 "No such post."` for a missing live comment; `400` for a
back-room target (this leaks back-room existence — see `DECOUPLING.md`).

**`POST /api/comments/watch`** — `{key, topic, act:"status"|"watch"|"unwatch"}`.
`status` rides `READ_LIMIT`, mutations `POST_LIMIT`, gated. Returns `{ok,
watching:0|1}`. No existence check on the topic id.

**Read-state** (all keyed, gated):
- `POST /api/comments/board/unread` `{key}` → `{ok, total, byCat:{<cat>:n}}`.
  First-ever call sets a per-user "read-all floor" (a newcomer starts all-read)
  and registers the profile row. `READ_LIMIT`.
- `POST /api/comments/board/reads` `{key, cat}` → `{ok, unread:[topicIds]}`.
  `READ_LIMIT`. Soft-fails to `{ok:true, unread:[]}` on a missing key or
  unknown cat.
- `POST /api/comments/board/read` `{key, topic}` → `{ok, notif_unread}`.
  `POST_LIMIT`. Marks the thread read and its notifications read; returns the
  remaining unread-notification count so a badge updates on the same call.
- `POST /api/comments/board/read-all` `{key}` → `{ok, notif_unread:0}`.
  `POST_LIMIT`. Raises the floor and clears per-thread rows + all notifications.

### 3.3 Profiles & avatars (keyed; AI-screened)

**`POST /api/comments/profile`** — `{key, token, nick?, bio?, signature?,
faith?, faith_detail?}`. `POST_LIMIT`, **Turnstile required**, gated. **Whole-record
replace**: an omitted or empty text field **clears** that column (a native
client must always resend all three text fields; `faith`/`faith_detail` and `avatar` are the
only keep-if-absent fields — pass `faith:''`, `faith_detail:null` to clear). Nick matching `/merecat/i` or `System notices` (`Domain.Profile.reservedNickError`) → `400`. The three text
fields plus `faith_detail.note` (≤ 280 code points) are screened as one blob; flagged → `400 "That text was flagged…"` (a
profile has no pending state). Returns `{ok, profile:{…, faith, faith_detail, assigned, admin}}`
(no `posts` key on the save response).

**`POST /api/comments/avatar`** — `multipart/form-data` with fields `key`,
`token`, `avatar` (file). `POST_LIMIT`, **Turnstile required**, gated. Accepts
**only** `image/jpeg`, **exactly 400×400**, **≤500 KB** — dimensions are parsed
from the JPEG's SOF marker, never trusted from the client; PNG/WebP are
recognized by the sniffer but **refused**. LLaVA screens the image (fails
open). Stored at a fixed R2 key per identity (upload = overwrite). Returns
`{ok, avatar:"<unix-seconds string>"}`; use that value as the `&v=` cache
buster on `GET /avatar`. Resize + re-encode is **your** job.

**`POST /api/comments/avatar/delete`** — `{key}`. `POST_LIMIT`, no gate, no
Turnstile (a key holder may always remove their own avatar, even if locked).

**`POST /api/comments/prefs`** (keyed, `READ_LIMIT`; never on the public profile read) — the
settings gear. `{key}` reads, `{key, set:{…}}` writes then reads: `receipts` (`'auto'` | `'off'`,
the read-receipts mode — a member with receipts off sends no stamp and is not waited for),
`notify_reply` · `notify_mention` · `notify_dm` (1/0), `calls` (1/0 — off makes every offer to
this member fake-succeed like a block), `muted` (an array of hashes, ≤ 300, the mute list that
follows the member across devices), `faith`/`faith_detail` (closed-enum registration sync at key
minting: derives `faith` and normalizes `faith_detail` via `Domain.Faith` while stripping `note` to
`''` and leaving `verified_at` untouched). Answers `{ok:true, prefs:{receipts, notify_reply,
notify_mention, notify_dm, calls, muted}, turnstile:{spared}}` — `spared` is whether THIS
identity will be let past the challenge on its next write (the sparing switch and
`profiles.verified_at` together, 2026-09-17), so the client knows whether mounting a widget is
worth it. A hint only: the server decides again on every write. **`me`** (2026-09-18, the P0 chain
L3) is the caller's OWN public id — the one authoritative way a client learns its pubid, since it
cannot compute one (that needs the pepper). Set your local "my id" from it; where no pepper is set
(the pre-L3 valve) it equals `sha256hex(key)`, so a client that falls back to that stays correct.
`muted` is a list of PUBIDS now (and a written `muted` is read as pubids), like every member id on
the wire.

**`POST /api/comments/bookmark`** (keyed, `POST_LIMIT`) — `{key, kind:'topic'|'wall', ref, on}`
toggles a saved item (`'wall'` is not a kind while the social layer is off — the same
`400 "Bad request."` an unknown kind gets); answers `{ok:true, on}`. `/bookmarks` lists them.

**`GET /api/comments/recent?p=`** (keyless, `READ_LIMIT`, cacheable) — the member-safe
recent-activity window: the last live forum posts across the public categories, twenty a page;
`{ok, items, page, more}`.

**`POST /api/comments/og`** (`READ_LIMIT`) — `{key?, urls:[…≤5], ephemeral?:bool}` →
`{ok:true, cards:[{url, title, description, site_name, domain, image}]}` (Open Graph link
previews, `Domain.Og`). SSRF-hardened: allows only `http:`/`https:` public domains (blocks IP
literals, `localhost`, `.internal`, non-standard ports, own `/api/` paths, and unsafe `30x`
redirects, ≤ 3 hops), caps HTML at 64 KB (stops at `</head>`) and images at 2 MB (raster ≥ 32×32 only, never SVG). In public mode (`ephemeral` falsy), results come from `og_cache` (24 h positive / 1 h negative TTL), cold-fetching up to 5 misses per call for signed-in members (or own-host URLs for anonymous callers), AI-screening title/description/`site_name` and image unless the caller is trusted/admin or the target is an own-host URL (while `MODERATION_MODE=hold-all` still holds), and returning `image: "/api/comments/og/image?h=<urlHash>" | null`. With `ephemeral: true` (sender-side E2E DM preview), requires a non-blocked keyed member (`403` otherwise; `POST_LIMIT`), unfurls all valid URLs (up to 5) in parallel (skipping any URL that fails or lacks OG tags, preserving order), writes **nothing** to `og_cache`, skips AI screening, and signs a 5-minute `image: "/api/comments/og/image?u=...&exp=...&sig=..."` URL.

### 3.4 Turnstile (the four gated writes)

`verifyTurnstile` POSTs `secret`/`response`/`remoteip` to Cloudflare
`siteverify`, **fails closed** on any network error, and additionally rejects a
token whose `hostname` is not in `TURNSTILE_HOSTNAMES`
(`merecatholicity.com,www.merecatholicity.com`). The sitekey is
`0x4AAAAAAD8IYH9_xQ0HE0yB`, domain-locked to the site. Consequence for native:
you cannot mint an acceptable token without an embedded WebView on the site's
hostname, or a second mobile sitekey the owner adds to the allowlist. Failure
→ `403 "Verification failed. Reload the page and try again."`

### 3.5 Idempotent / soft-success shapes (don't read `ok:true` as "changed")

- `/report`: identical `{ok:true}` for a new or duplicate report.
- `/approve`: `{ok:true, approved:false}` when the id wasn't pending.
- `/admin` (revoke): `{ok:true, admin:false}` even for a never-admin hash.
- `/board/reads`: `{ok:true, unread:[]}` for a missing key / unknown cat.
- `/backup`: `{ok:true, backup:{error:"…"}}` when R2 is unbound — check
  `backup.error`.
- `POST /api/comments` honeypot: `{ok:true, status:"live"}` **with no
  `comment`** — §0.3.

---

## 4. Direct messages & notifications (keyed)

### 4.1 Direct messages

Conversations of two to twenty-five members (`Domain.Dm.maxMembers`), ONE
model for both since migration 0016: a thread with member rows (`dm_members`)
— a pair is two of them, keyed once by `pair_key`; a group (`kind` 1) any
number more, with an optional name. Private by design (no admin read path).

The payload shapes below are TYPED once in `app/wire.ts` (`DmThreadPayload`,
`DmThreadsPayload`, `DmRosterPayload`, `DmMessage`, `DmMember`, `DmSendBody`):
the worker builds them as those types and `app/api.ts` returns them — this
section is their prose, and a field added on one side without the other is a
compile error.
Every read runs from the viewer's own seat: what they may see is unheld or
their own, newer than their clear stamp, no older than their joining (a
member added later gets no history — the crypto's rule too), and in a group
never from a sender they blocked. Shadow-block is a PAIR's: a blocked sender's
messages read as delivered to *them* but are stored `held` and invisible to
the recipient; unblock releases them at their original timestamps. In a group
a block is the blocker's alone: the blocked member's words are hidden from
them and never fanned to them, and they cannot be added by that member.

**The envelope (`enc`)**: `0` (cleartext) and `1` (the pair's static X25519 box,
`E1.<nonce>.<ct>`) are refused on the wire across all conversations — both
pairs and groups (`/dm/send` and `/dm/edit` answer `400`, while stored legacy
`enc: 0` / `E1` words remain readable for ever; `1` retired 2026-10-07, `0`
refused on the wire 2026-12-10); `2` = a system line in
the clear (`call:missed`, `call:declined`,
`call:answered:N`, `sys:add:<h>,<h>`, `sys:leave`, `sys:name:<name>` —
`Domain.Dm.parseSysLine` / `Domain.Call.parseCallLine`); `3` = the sealed
envelope (2026-09-13): `E3.<nonce>.<secretbox>` under a random per-message
256-bit content key `K`, wrapped once per CURRENT member (the sender included)
and sent as `keys:{<hash>: <sealed>}` — `dm_keys` serves each reader ONLY their
own `sealed`; `4` = the **post-quantum hybrid X-Wing sealed envelope**
(2026-12-10, migration 0026): `E4.<nonce>.<secretbox>` where every recipient's
`sealed` capsule is quantum-resistant — `S3.<32-b64u nonce>.<64-b64u box>`
(256-bit symmetric self-seal) for the sender and
`P4.<1494-b64u capsule>.<32-b64u nonce>.<64-b64u box>` (IETF X-Wing /
`MLKEM768-X25519`, byte-identical to W3C WebCrypto `'MLKEM768-X25519'`) for
peers who have published `pq_pubkey` (`1,622` base64url chars = `1,216` raw
bytes). When a room still includes a dormant peer with `pq_pubkey: null`,
upgraded seats still receive `S3.` / `P4.` capsules while the dormant peer
receives a classical X25519 capsule under `enc: 3` (`E3.`), so mixed rooms work
seamlessly without blocking. Any peer who has published `pq_pubkey` refuses a
classical X25519 capsule downgrade with `409 {error:'roster',
members:[{hash,pubkey,pq_pubkey}]}` (so a slightly stale tab updates its roster
and retries with `P4.`, while a downgrade attempt is blocked); when every member
on the roster has `pq_pubkey` published, `/dm/send` requires `enc: 4` and a
quantum-resistant self-capsule (`S3.` or `P4.`, else `400`). `enc: 4` refuses any
classical X25519 capsule or downgrade edit. The key set must equal the current
roster (`Domain.Dm.membersEqual`) or the send answers `409 {error:'roster',
members:[{hash,pubkey,pq_pubkey}]}` and the client seals once more. Media is AES-256-GCM
per file, its key inside the envelope; an attachment is a `dm_media` object
named by `dm_media_refs` rows — a forward names the same object again (never
re-uploaded) and the object dies with its LAST reference. The server never
sees a plaintext, a file key, a reply quote or the "Forwarded" mark.

Every conversation is addressed by `thread_id`; a pair may still be addressed
by `with:<64-hex>` (the profile button's door; a room that does not exist yet
is an empty one). `messages.html?t=<id>` opens a thread, `?dm=<hash>` a pair.

| Route | Body | Returns | Gate |
|---|---|---|---|
| `POST /api/comments/dm/send` | `{key, token, thread_id? \| with?/to?:<64-hex>, body, enc:3\|4, keys?:{hash: sealed}, media_key?}` | `{ok, id, thread_id, created_at}` — a pair's other is named by `with` (the target every other DM road takes) or by `to` (what `/dm/forward`'s items say); **since 2026-09-19 both**, and reading `to` alone had made the first word of a new conversation impossible. `enc: 0` cleartext and `enc: 1` are refused (`400`); PQC recipients with `pq_pubkey` refuse classical X25519 downgrade with `409 roster`. **Same shape even when shadow-held** (undetectable to the sender). `404` for a thread you are not in; `409 roster` for a stale key set; a `media_key` already named by a message is accepted only from a member who can read it (a forward). | `POST_LIMIT` · **Turnstile** · gated. Refuses self and the bots (`merecat`, `System notices`) on a pair. |
| `POST /api/comments/dm/forward` | `{key, token, items:[<a send body> …≤10]}` | `{ok, results:[{status, ok, id?, thread_id?, error?}]}` — one gate, then the send's delivery core per item. | `POST_LIMIT` · **Turnstile** · gated. |
| `POST /api/comments/dm/threads` | `{key, p?}` | `{ok, threads:[{thread_id, id, kind, name, other_hash (a pair), nick, avatar, assigned, members:[{hash,nick,avatar,assigned,is_me} ≤4 of the others], member_count, msgs, last_at, unread}], total, unread_total, page, per:20}`. `unread` is the COUNT of the viewer's unread words in that thread, `unread_total` their sum across threads — the tab badge's number. Threads with 0 visible messages, and threads left, are absent. | `READ_LIMIT`, **not** gated. |
| `POST /api/comments/dm/thread` | `{key, thread_id? \| with?, p?, find?, before?, after?}` | `{ok, thread:{id, kind, name, ttl, members:[{hash, nick, avatar, assigned, pubkey, pq_pubkey, joined_at, left_at, read_at, last_seen, is_me}]}, messages:[{id, sender_hash, body, enc, sealed, created_at, edited_at, opened_at, expires_at, saved, saved_by, redacted, media_key, media_size, media_expired, mine, reactions:[{hash,emoji}]}], total, page, per:20, blocked, unread, unread_from, notif_unread}` — plus, one deploy, the top-level `thread_id`, `ttl` and `other` (a pair message's `react_me`/`react_other`/`liked_*` were retired 2026-10-07: `reactions` is the one word). `members` lists the departed too (`left_at` set) so their words still open; `read_at` is withheld under that member's receipts "off"; `last_seen` is the hub's stamp as-is. **`is_me` (1 on the reader's own member row) and `mine` (1 on the reader's own messages) are the SERVER'S word on who is reading** (2026-09-19): the key was resolved to answer at all, so a client never infers it by comparing ids — the comparison is what broke when ids changed shape under it. Both are always present, 1 or 0, never absent. **Default open (`p`, `find`, `before`, `after` absent) → the latest full batch of up to 20 messages (`page > 1` when older messages exist).** `before:<msg id>` fetches up to 20 strictly older messages in ASC order without marking read (`page: 2` while more remain, `1` at start); `after:<msg id>` fetches up to 20 strictly newer messages in ASC order (marking read once reaching the live end). Opening marks the thread read, starts the disappearing clock (the FIRST open by any recipient starts everyone's), READS every bell the conversation rang you (`dm`, `dm-react`, `call`) and says what was unread BEFORE it did (`unread`, `unread_from`). `find:<message id>` places the answer on that message's page. `404 No such conversation.` for one you are not (or no longer) in. | `READ_LIMIT`, not gated. |
| `POST /api/comments/dm/directory` | `{key}` | `{ok, users:[{hash, joined, nick, assigned}]}` — up to 2000, newest first. Bot and any `merecat…` nick excluded. All fuzzy matching is client-side. **Since 2026-09-16** it lists MEMBERS only — a nick, a live post (forum or feed) or a published DM key; an identity with a bare `profiles` row (what any keyed read leaves behind) is not listed, nor are the test and probe identities (`HIDDEN_HASHES`). **KEYED since 2026-09-18** and no longer cacheable: it was a `GET` any stranger could call, and a member's hash is the unsalted SHA-256 of their key (§2.2), so the whole roster in one anonymous request was a wordlist's shopping list. A missing key is `400 {ok:false}`. | `READ_LIMIT`, **not** gated. |
| `POST /api/comments/dm/roster` | `{key, thread_id? \| with?}` | `{ok, thread_id, kind, name, members:[{hash, pubkey, pq_pubkey}]}` — the current members' keys, read WITHOUT marking anything (a picker's road, and the re-seal after `409 roster`). | `READ_LIMIT`, gated. |
| `POST /api/comments/dm/groups` | `{key, token, members:[<64-hex>…], name?}` | `{ok, thread_id, name}` — a new group of you and them; its first word is the line "you added …", which is how they learn of it (their bell, their inbox). Every member needs a published key and none may block you: a shortfall → `400 {error:'Some members cannot be added yet.', missing:[…]}` (ONE word for both, by design). Cap 25. | `POST_LIMIT` · **Turnstile** · gated. |
| `POST /api/comments/dm/members` | `{key, token, thread_id, add:[<64-hex>…]}` | On a group: `{ok, thread_id, forked:0, added}` — in place; a member who had left comes back afresh (no history). On a PAIR: `{ok, thread_id:<new>, forked:1, added}` — a new group of the two of you and them; the pair and its history stay as they were. Same eligibility and cap as `/dm/groups`. | `POST_LIMIT` · **Turnstile** · gated. |
| `POST /api/comments/dm/leave` | `{key, thread_id}` | `{ok, thread_id, purged}` — groups only (a pair is deleted, not left); "you left" is your last line; the last member out purges the thread. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/name` | `{key, thread_id, name:<≤60>}` | `{ok, thread_id, name}` — any member; a line says who named it. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/seen` | `{key, thread_id? \| with?}` | `{ok, notif_unread}` — "I watched it arrive": the open's own three writes (the read stamp, the clock, the receipts), and the bells read. | `READ_LIMIT`, gated. |
| `POST /api/comments/dm/unread` | `{key}` | `{ok, unread}` — unread **words** across every conversation you are in. | `READ_LIMIT`, **gated** (this poll is the reliable logout trip). |
| `POST /api/comments/dm/ttl` | `{key, thread_id? \| with?, ttl:86400\|604800\|2592000}` | `{ok, ttl}` — any member, the last write wins for all; opened unsaved words are rebased; `dm-ttl` to the others. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/block` | `{key, hash, blocked:<bool>}` | `{ok, blocked}` | `POST_LIMIT`, not gated. Unblock releases a pair's held messages and rings the badge. |
| `POST /api/comments/dm/blocked` | `{key}` | `{ok, blocked:[{hash,nick,avatar,assigned}]}` — the members you block. | `READ_LIMIT`, gated. |
| `POST /api/comments/dm/delete` | `{key, thread_id? \| with?}` | `{ok, purged}` — a per-member "fresh start"; every current member cleared (or none left) with nothing newer than the earliest clear → the thread, its keys, reactions and references are hard-deleted, and every object nothing names any more. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/presence` | `{key, hashes:[<64-hex>…≤50]}` | `{ok, online:[hash…], seen:{hash: epoch}}` — who is online now (a live socket under presence mode "auto"), and for those who are not, when they were last seen (2026-09-11): the hub's `profiles.last_seen_at`, stamped at a member's last disconnect under "auto" and CLEARED by an auth under "off" — its absence is the privacy rule; an online member has no entry either. A group's ⓘ sheet asks this once on open (a socket holds no presence subs for a group). | `READ_LIMIT`, gated. |
| `POST /api/comments/dm/react` | `{key, id, emoji}` | `{ok, id, emoji}` — ONE reaction per MEMBER per message (`dm_reactions`): `emoji` is exactly one emoji (an RGI-shaped grapheme) or one of our custom-pack `:tokens:`, validated by `Domain.Reaction.normalizeReaction`; `''` withdraws. Only a message the caller can SEE → else `404`; a redacted one → `409`. Every other member's open thread hears `dm-react {message:{id, emoji, by}}`, and a reaction to ANOTHER's message rings their `dm-react` bell (coalesced, keyed on the thread, withdrawn with the reaction; quiet when the word is on their screen). | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/save` | `{key, id, saved:<bool>}` | `{ok, saved, saved_by, expires_at}` — a saved message is exempt from expiry for EVERYONE (`expires_at` null) and names its saver; unsaving restores the clock from `opened_at` + the thread ttl (or the unopened backstop). Every other member's open thread hears `dm-save {message:{id, saved, by}}`. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/edit` | `{key, id, body, enc:3\|4}` | `{ok, id, edited_at}` — your own live, unredacted, non-system, sealed word, re-sealed under the SAME content key (every member's key stands; `enc:4` words cannot be downgraded); a pair's E1 word from before the envelope is read, never edited (`403`), and `enc:0` or `enc:1` on the wire is `400`. `dm-edit` to the others. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/redact` | `{key, id}` | `{ok, id, redacted}` — your own word blanked in place (the row stands until it would have expired), its sealed keys dropped, its reference to the object let go (the object dies only if nothing else names it). `dm-redact` to the others. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/media` | multipart `key`, `file` (ciphertext) | `{ok, media_key, size}` — an opaque `dm/<64-hex>` object, unclaimed until a send names it (15 minutes, else swept). Established identities only; the per-section cap and the store budget apply. Never screened: ciphertext. | `POST_LIMIT`, gated. |
| `POST /api/comments/dm/media/get` | `{key, media_key}` | the ciphertext bytes (`application/octet-stream`, private cache) — for a member who can see a live, unredacted message naming it (a forward counts); otherwise an indistinguishable `404`. | `READ_LIMIT`. |
| `POST /api/comments/dm/pubkey` | `{key, pubkey:<43 b64url>, pq_pubkey?:<1622 b64url>, reseal?:[{msg_id, prev, sealed:<S3-seal>} …≤200]}` | `{ok}` — publish your X25519 `pubkey` and optional hybrid X-Wing (`MLKEM768-X25519`) `pq_pubkey` (idempotent; omitting `pq_pubkey` preserves an existing one), and optionally compare-and-swap up to 200 of your own legacy `dm_keys` rows (`WHERE msg_id = ? AND hash = ? AND sealed = prev`) into quantum-resistant `S3.` self-seals. | `POST_LIMIT`. |
| `POST /api/comments/dm/mykeys` | `{key, legacy_only?:<bool>, after_id?:<int>}` | `{ok, keys:[{msg_id, sealed, sender_pubkey}]}` — every sealed DM key you hold (or, with `legacy_only:true`, up to 100 unmigrated non-`S3.` capsules with `msg_id > after_id` in ascending `msg_id` order for silent background migration), each with its message's sender pubkey. Your own envelopes only; no account hash rides. | `READ_LIMIT`, gated. |
| `POST /api/comments/profile/rekey` | `{key, newkey, pubkey:<43 b64url>, pq_pubkey?:<1622 b64url>, resealed:{msg_id: <S3-seal>}}` | `{ok, hash}` — **rotate the secret behind your identity** (the P0 chain L3). `key` is the OLD key (proves ownership; legacy weak keys are admitted here so they can rotate), `newkey` the new one (must clear the key floor §2.2 and wear nothing yet — else `409`). Every row you own MOVES from your old account hash to the new one in one atomic batch alongside a permanent revocation record in `rekey_ledger` (0027 — `blocked: 'rotated'` across both comments D1 and librarian `LIBDB`), and Merecat `chats` + `user_usage` transfer to `newkey` before `200` is returned (if `LIBDB` fails mid-transfer, returns `503 {ok:false, retryable:true}` with `key` already revoked so retrying `(key, newkey)` completes the transfer). Updating both `pubkey` and `pq_pubkey` (`NULL` if omitted), your public id and displayed pseudonym CHANGE with it. You must re-seal every DM key first (`/dm/mykeys` → `S3.` self-seals in `resealed`; `409 reseal-incomplete` if any is missing). `hash` is your new public id; adopt `newkey` and re-derive on success. | `POST_LIMIT` · gated. |
| `POST /api/comments/dm/media/purge` | `{key}` (admin) | `{ok, deleted}` — every DM object, row and reference gone; each message stamped. | admin. |

Live frames on a member's `user:<hash>` scope, every one carrying `thread_id`
and `from`: `dm` (`message` — with `keys` when sealed), `dm-edit`, `dm-redact`,
`dm-react {message:{id, emoji, by}}`, `dm-save {message:{id, saved, by}}`,
`dm-read {reader, at}`, `dm-ttl {ttl}`, `dm-members {by, added:[{hash, nick,
avatar, assigned, pubkey, pq_pubkey, joined_at, receipts}], left:[hash]}`, `dm-name {name, by}`,
`dm-sync {kind:'send'|'edit'|'redact'|'react'|'save'|'ttl'|'read'|'name'|'members'|'clear', thread_id, ...}` (the actor's own multi-tab/multi-device self-sync frame on `user:<me>`), and
`typing {from, thread, state}` (sent as `{t:'typing', thread, to:[hash…]|hash,
state}`, at most 24 recipients). The quiet-bell claim is the sub
`dmview:t<thread_id>` (`dmview:<hash>` one deploy longer).

### 4.2 Notifications

Reading marks read (2026-09-12), whichever door the reader came through:
opening a conversation (`/dm/thread`, `/dm/seen`) reads every bell it rang
(`dm`, `dm-react`, `call` — a DM bell names its thread in `topic_id` since
0016; a row from before, with 0, still by its sender); opening a topic (`/board/read`) reads the
topic's; opening a feed post (`/wall/post/get`, keyed) reads the post's
(`wall`, `wall-like`, `wall-react`). Each of those answers carries
`notif_unread`, the fresh count, so a client never needs a second read. A
message or a reaction to a word the recipient has ON SCREEN (the live
socket's `dmview:t<thread_id>` sub) rings no bell at all.

The kinds are `Domain.Notif.kinds` — `reply`, `mention`, `dm`, `wall`,
`wall-like`, `merecat`, `call`, `react`, `wall-react`, `dm-react` — a server
`CHECK` and the kernel's own label/door map (`Domain.Notif.label` / `href`;
`mcCore.notifLabel` / `notifHref` erase it): the board kinds (`reply`,
`mention`, `react`) jump to `community.html?topic=<topic_id>#comment-<comment_id>`;
the wall kinds to `feed.html?post=<comment_id>` (`wall-react` with
`#wc-<topic_id>` when `topic_id` > 0 — a feed comment); `dm`/`call` to
`messages.html?t=<topic_id>` (a row without a thread, from before 0016:
`?dm=<actor_hash>`), `dm-react` to that with `&m=<comment_id>`; a `dm` row
from a group carries the group's name as `topic_title` ("X sent a message in
Choir");
`merecat` to `merecat-ai.html?chat=<topic_id>`. A reaction always reads
"reacted" — never the emoji, never "liked".

| Route | Body | Returns | Gate |
|---|---|---|---|
| `POST /api/comments/notifications` | `{key, p?}` | `{ok, items:[{id,kind,topic_id,comment_id,actor_hash,created_at,read_at,topic_title,actor_nick,snippet}], total, unread_total, page, per:20}`. Listing does **not** mark read. | `READ_LIMIT`, not gated. |
| `POST /api/comments/notifications/unread` | `{key}` | `{ok, unread}` | `READ_LIMIT`, **gated**. |
| `POST /api/comments/notifications/read` | `{key}` | `{ok}` — stamps all unread read (all-or-nothing). | `POST_LIMIT`, gated. |

### 4.3 Push registration (scaffold)

The mobile-notification landing pad. Endpoints work today; **delivery is dark**
until the owner sets a provider and `PUSH_ENABLED=true` (there is no app yet). A
registered device is nudged from the same server path that writes in-app
notifications and DMs.

| Route | Body | Returns | Gate |
|---|---|---|---|
| `POST /api/comments/push/register` | `{key, platform, token}` (`platform` `[a-z0-9_-]{1,20}`, `token` ≤4096) | `{ok}` — upsert on `(hash, token)`. | `POST_LIMIT`, `blockedReason`-gated. |
| `POST /api/comments/push/unregister` | `{key, token}` | `{ok}` — drop that token. | `POST_LIMIT`. |

---

**`GET /api/comments/push/vapid-key`** (keyless, cacheable) — `{ok:true, key}`, the VAPID public
key the client passes to `pushManager.subscribe`; the shell compares it against its
subscription's key and re-subscribes when it changed.

### 4.4 Voice calls (keyed; `Domain.Call`)

All `POST`, all keyed, `calls_enabled` off → `403 "Calls are turned off."`; the offer and the
TURN mint need an **established** identity (`403 "Calls unlock after your first post or profile
save."`). The indistinguishability law: a blocked caller, or a callee whose Privacy switch is
off, gets `{ok:true}` and rings out to silence.

| Route | Body | Purpose |
|---|---|---|
| `POST /api/comments/call/offer` | `{key, to, call, sdp}` (`to` a hash, `call` 16–64 hex, `sdp` ≤ 32 KB starting `v=`) | Place a call: refuses self, `merecat`, and `System notices`; the offer is STORED (`calls_pending`) for the ring, fanned to the callee's live sockets, and the missed-call bell/push ride `waitUntil`. `POST_LIMIT`. |
| `POST /api/comments/call/pending` | `{key, call}` | The stored offer for the callee the push woke: `{ok, pending:true, from, sdp, age}` while fresh (ring + 15 s), unanswered and not missed; `{ok, pending:false, answered}` otherwise. Only the callee may read it. `READ_LIMIT`. |
| `POST /api/comments/call/answer` | `{key, to, call, sdp, late?}` | The SDP answer back to the caller; `late` makes the caller re-send its ICE. Stamps `answered_at`; reads THIS call's missed-call bell. `POST_LIMIT`. |
| `POST /api/comments/call/end` | `{key, call, reason}` (`Domain.Call.endReasons`) | Record the outcome once (`recordCallEnd`'s stamp is the lock): the caller's noanswer/canceled/busy is the miss, either side's declined the decline, an end after the answer the answered line with its length. Idempotent. `POST_LIMIT`. |
| `POST /api/comments/call/turn` | `{key}` | Short-lived ICE servers: TURN through Cloudflare when `calls_turn` is on and the key pair is set, else the free STUN-only list (`relay:false`). `POST_LIMIT`. |

## 5. merecat, the librarian (RAG chat, `/api/merecat/*`)

merecat is a members-only Catholic-library RAG assistant. Generation runs in a
**per-conversation Durable Object** (`ChatRoom`) over a WebSocket; the DO owns
generation and is the sole writer of the `chats`/`chat_msgs` tables, so a
dropped socket never stops an answer and a reconnect replays it. The old HTTP
stream (`POST /api/merecat/ask`) is **deleted (404)**; `POST /api/merecat/store`
is a **retired no-op** kept for one deploy (returns `{ok:true}`, writes
nothing — do not build against it).

**The master switch (2026-12-03).** `app_settings.merecat_enabled`
(`Domain.Merecat.switchOnFrom`: on only for a literal `1`; it ships OFF) gates
every member-facing road, and `/config` serves it as `merecat.enabled`. Off,
these answer `404 {ok:false, error:"No such page."}` for everyone, admins
included: `chats`, `chat`, `chat/delete`, `chat/save`, `forward`, `usage`,
`ask-init` and the admin's `mention` lever; `GET /api/merecat/live` answers a
plain `404 No such page.`; an `ask` on a socket already open gets
`{t:"state", phase:"error", error:"No such page."}`; a `@merecat` in a live post
summons nothing; and `GET /api/comments/profile` for the librarian's id is
`404 {ok:false, error:"No such profile."}`. Deliberately NOT gated: the admin's
dials and observation (`about`, `backends`, `stats`, `config`, `admin/threads`,
`admin/thread`), the pipeline's `works`/`ingest`, the chat-expiry cron, and
the alert DMs merecat signs. Nothing is deleted.

What it already wrote leaves every member's view while it is off, and comes
back untouched when it is on: its forum replies are dropped from every read
that drops a muted author's (the one visibility fragment, `shadowExcl`, carries
`Domain.Merecat.unlessSwitchedOffSql`), and a `merecat` bell, or a post bell it
is the actor of, leaves the notification list, its `total`/`unread_total` and
`/notifications/unread` alike (`notifHideMerecat`). The DM kinds are left alone.

### 5.1 The board WebSocket (`GET /api/comments/live`)

Read-only fan-out of public board changes; **no auth, anonymous, public data
only**. Origin-checked (absent Origin OK), `CONNECT_LIMIT`. Upgrade with
`Upgrade: websocket` (compared case-sensitively as the lowercase string
`websocket` — send it lowercase).

- **Subscribe** (client→server): `{"t":"sub","scope":[…]}` — the key is
  **`scope`** (singular), an **array**, ≤5 entries, each `board:index` |
  `cat:<key>` (not `adminsonly`) | `topic:<positive int>` | `feed:global` |
  `presence:<64hex>` (plus `user:<me>` and `dmview:t<id>` on an authenticated socket). Each `sub`
  **replaces** the whole subscription set. No ack is sent. After a page fetch,
  subscribe **then refetch** to close the gap (there is no snapshot/replay).
- **Keepalive:** send the literal 13-byte string `{"t":"ping"}`; the runtime
  auto-responds `{"t":"pong"}` without waking the DO. The match is
  **byte-exact** — different key order/spacing gets no pong.
- **Event frames** (server→client) all carry `v:1`, a `t`, and `scopes` (you
  receive an event iff one of your subscribed scopes is in `event.scopes`):

| `t` | Payload |
|---|---|
| `new-topic` | `{v:1,t,scopes,cat, topic:{id,title,author_hash,nick,created_at,locked,sticky,replies,last,last_id}}` |
| `new-reply` | `{v:1,t,scopes:['topic:<id>'],topic_id, comment:{id,author_hash,author_admin?,nick,signature,avatar,faith,body,created_at,media_key,og_url}}` |
| `topic-stats` | `{v:1,t,scopes,cat,topic_id,title,replies,last,last_id,author_hash,nick[,retracted:1]}` (paired after `new-reply`, or with `retracted:1` when a live reply is deleted) |
| `moderation` | `{v:1,t,act:'delete'|'lock'|'unlock'|'sticky'|'unsticky',id,topic_id,cat[,locked|sticky],scopes}` |
| `edited` | `{v:1,t,topic_id,id,body,og_url,edited_at,scopes:['topic:<id>']}` |
| `moved` | `{v:1,t,id,from,to,scopes}` (`to` is `""` when moved into the back room; followed by a `new-topic` into the destination cat, for public destinations) |
| `react` | `{v:1,t,scopes,target:'post'|'wall'|'wallc',id,reacts:[{e,n}]}` (`topic:<id>` for board posts, `feed:global` for feed posts/comments) |
| `wall-post` | `{v:1,t,scopes:['feed:global'],id,post:{…}}` (enriched public post row; omitted when `social_enabled` is off or author is shadowbanned) |
| `wall-comment` | `{v:1,t,scopes:['feed:global'],post:<post_id>,id,comment:{…}}` (enriched public comment row) |
| `wall-edit` | `{v:1,t,scopes:['feed:global'],kind:'post'|'comment',id,post:<post_id>,body,og_url,edited_at}` |
| `wall-delete` | `{v:1,t,scopes:['feed:global'],kind:'post'|'comment',id,post:<post_id>}` (also emitted when a flagged edit drops a live row back to `pending`) |

The keyed member socket (`/api/comments/live` upgraded with a key, scope
`user:<hash>`) additionally carries the private DM frames, each with `from`
(the other party) and `thread_id`: `dm` (`message:{id,sender_hash,body,enc,
created_at,media_key}` — the ciphertext, decrypt client-side), `dm-edit`
(`message:{id,body,enc,edited_at}`), `dm-redact` (`message:{id}`), `dm-ttl`
(`ttl`), `dm-read` (`reader, at` — flip your sent bubbles up to `at` to Seen),
`dm-react` (`message:{id,emoji}`, `''` = withdrawn — 2026-09-10), `dm-save`
(`message:{id,saved}` — a save lights the bubble for both), `typing`
(`state:'start'|'stop'`; the hub fans it only while the sender's presence is visible — a member who
appears offline is not seen typing, 2026-09-11) and `presence`.

Only `status='live'` posts on public (`board:*`, not `adminsonly`) pages ever
broadcast. Sockets **hibernate** when idle; there is no server heartbeat.

### 5.2 The ask flow (`POST /api/merecat/ask-init` → chat WebSocket)

**Step 1 — mint/verify the thread.** `POST /api/merecat/ask-init` `{key,
chat?, q}`. `POST_LIMIT`, `blockedReason`-gated. `chat` absent/0 mints a new
thread titled from `q` (≤90 chars); `chat` set verifies ownership (else `404
"No such conversation."`). Returns `{ok, chatId, backend:"cloudflare"|"local",
used:{you,cap,cap_on,today,gcap,admin,quota}}` (pre-ask counts). **Adopt `chatId`
into your state before connecting.** When the AI budget guard is resting the
answer is **`503 {ok:false, resting:true, quota:true, reset_in_h, error}`** with
a `Retry-After` header (seconds to 00:00 UTC), before anything is minted —
show `error`, disable asking, and retry after the renewal.

**Step 2 — open the socket.** `GET /api/merecat/live?chat=<id>` with `Upgrade:
websocket`. Origin-checked, `CONNECT_LIMIT`; `400` without a chat id. The DO
accepts immediately.

**Step 3 — authenticate.** Send `{"t":"auth","key":"<member key>"}` (the key
rides the frame, never the URL). On success the server replies `hello`; on
failure it sends a `state`/`error` frame **but leaves the socket open**.

**Step 4 — ask.** Send `{"t":"ask","q":"<question>","effort":"off"|"low"|
"medium"|"high"|"xhigh"|"max"}` **or** `{"t":"ask","q":"…","instant":true}`
(never both; `effort` defaults to `high`; `instant` forces the cloud backend).
`q` is silently truncated to 2000 chars; an empty `q` gets **no frame at all**
(so you need your own give-up timer — the web client uses 12 s). Single-flight:
asking while one is in flight → `{t:'state',phase:'busy'}`.

### 5.3 Chat frames (server→client)

| `t` | Shape / meaning |
|---|---|
| `hello` | `{t,chatId,phase:'idle'|'queued'|'thinking'|'streaming'|'done'|'error',answer:"<so-far>",sources:[…],used:{…}|null,startedAtMs,backend}`. **This is the entire resume protocol** — on reconnect, `hello` replays phase + answer-so-far + sources. `phase:'idle'` with empty `answer` means no in-flight generation: render the finished thread from `POST /api/merecat/chat` instead. |
| `state` | `{t,phase}` transitions: `busy` · `thinking`(+chatId,used) · `queued`(+place,backend:'local') · `streaming` · `done`(+chatId) · `error`(+error, optional `resting:true`/`capped:true`; a budget-guard refusal adds `quota:true` and `reset_in_h`). |
| `meta` | `{t,sources:[{n,title,heading,url}],used:{…},rv:15,backend,chatId}` — emitted when retrieval lands, before tokens. |
| `tokens` | `{t,d:"<text delta>"}` — batched ~60 ms. May contain `U+0002` (strip) and `U+0003` (= clean end; truncate there). The DO already strips both, but strip defensively. |

The `used` object is `{you,cap,cap_on,today,gcap,admin,backend,quota}`, where
`quota` is the AI budget guard's member slice
`{on,pct,meter_pct,resting,reset_in_h,note,configured,unread}`: `on` the
switch, `pct` the line, `meter_pct` the day's Workers AI share (null when the
meter is unread or unconfigured), `resting` whether asks are refused right
now, `reset_in_h` the whole hours until 00:00 UTC, `note` the sentence to show
a resting reader. Quota is meaningful **only** when `backend==='cloudflare'`
(local mode meters nothing — hide the quota line then). The exact renewal
instant is still yours to render: compute next 00:00 UTC in the user's local
clock.

**Answer text format.** Bot answers (and forwarded ones) are markdown with
`[n]` citation markers renumbered to `1..k` by first appearance, followed by
`\n\nSources:\n` and one line per cited source: `[k] [label](url)` when `url`
is non-empty, or `[k] label` bare when `url==''` (the private shelves). You
render this exactly as the forum renders any post (§6). `chat_msgs.sources` is
a **JSON string** you must `JSON.parse` (fallback `[]`).

### 5.4 Chat socket privacy contract (hardened)

These were defects, now fixed — documented so a client author knows the
guarantees to rely on:

- **Frames reach the owner only.** Every `state`/`meta`/`tokens` frame is sent
  only to **authenticated** sockets, and a socket that fails auth is **closed**
  (`1008`). Only the thread's owner can authenticate (`chats WHERE id=? AND
  hash=me`), so opening `?chat=N` for someone else's conversation and skipping
  auth yields nothing and the socket closes. `hello` was already owner-gated.
- **IP bans apply on the WS ask.** The connecting IP is captured at upgrade and
  threaded into the DO, so a banned IP is refused (`{phase:'error',
  error:'blocked'}`) on the socket ask, not just at `ask-init`.
- **`Upgrade` is matched case-insensitively** (`Upgrade: WebSocket` upgrades),
  at both WS routes and both DOs.

### 5.5 Thread management (keyed, owner-only)

| Route | Body | Returns |
|---|---|---|
| `POST /api/merecat/chats` | `{key}` | `{ok, chats:[{id,title,msgs,last_at,saved}]}` (≤50, newest first). **Opportunistically prunes** your expired unsaved threads. |
| `POST /api/merecat/chat` | `{key, id}` | `{ok, chat:{id,title,msgs,created_at,last_at}, msgs:[{id,role,body,sources,created_at,done}]}` (≤400). `done` via `COALESCE(done,1)`: `1`=finished, `0`=a growing partial (the resume poll re-paints it). `404 "No such conversation."` (the **only** refusal to treat as thread-gone). |
| `POST /api/merecat/chat/save` | `{key, id, save}` | `{ok, id, saved:0|1}`. `saved=1` exempts from the 30-day expiry (until unsaved/deleted). `READ_LIMIT`. |
| `POST /api/merecat/chat/delete` | `{key, id}` | `{ok, deleted:<id>}`. Hard delete. `POST_LIMIT`. |
| `POST /api/merecat/forward` | `{key, chat, msg:<id|'last'>, topic}` | `{ok, id, topic}`. Posts one private answer into a live unlocked topic under the **bot's** name; back-room target needs admin. `POST_LIMIT`. |
| `POST /api/merecat/usage` | `{key}` | `{ok, you, cap, cap_on, today, gcap, admin, backend, reasoning, quota}` (`quota` as in §5.3). `READ_LIMIT`. **Not** blocked-gated (a locked identity still reads usage). |

Retention: 30 days from last message (`MERECAT_CHAT_DAYS`) unless `saved`. The
`chats`/`chat_msgs` tables are the one non-derived part of the merecat DB and
are **deliberately not backed up** — ephemeral by contract.

---

## 6. Client logic you must replicate

Bodies are stored raw; the server never renders. This is the list of
browser-only logic a native client must carry. **Two things now reduce it:**
`GET /api/comments/config` serves the constant tables (cats, faiths, ranks,
pages, bot hash, bible, emoji) as data, and every author row now carries
`assigned` (the resolved pseudonym) and, where a count is known, `rank` — so you
no longer derive names or ranks. The remaining must-replicate item is the
**body renderer** (markdown/emoji/scripture), which is inherently client-side.

| Thing | What it is | Server alternative today |
|---|---|---|
| **Pseudonym** | `displayName(hash)` over two 40-word lists. | **Served now.** Every author row carries `assigned`; the wordlists are also in `/config` for offline use. |
| **Faith labels** | 9 top-level codes (`assyrian`, `oriental-orthodox`, `eastern-orthodox`, `catholic`, `lutheran`, `anglican`, `reformed`, `christian`, `seeking`) + derived sub-codes (`Domain.Faith`) → display words + signup order. | **Served now** in `/config` (`faiths` holds the 9 top-level traditions). Author rows carry the derived `faith` code; `/api/comments/profile` also serves `profile.faith_detail` (`{tradition, branch, sub, catholic, confessions, bcp, note} | null`). |
| **Rank ladder** | 9 thresholds (Novice 0 … Treasury of Wisdom 5000). | **Served now.** Rows carry `rank`; thresholds are in `/config` (`ranks`). |
| **Markdown grammar** | Block: `>` quote runs, `-`/`*` lists, `#`×1–5 styled pseudo-headings, else paragraphs. Inline: `**bold**`, `*italic*`, `[text](http/s url)`, bare URLs, `:emoji:`, scripture refs. **No HTML, ever** (build with createElement/textContent). Non-site links are rewritten to `away.html?url=…` with `rel="nofollow ugc noopener"` (a safety policy). Bot bodies render in `plain` mode (markers consumed, not styled; links + scripture stay live). | **No.** Reimplement exactly or bodies read differently across clients. |
| **Emoji whitelist** | `:code:` → a same-origin `<img class="mc-emoji">` **only** when on `CUSTOM_EMOJI` (60 pack entries); else a `NAMED_EMOJI` alias → its char; else literal text. Full set lazily from `emoji/emoji-data.json`. | **No.** Server stores the `:code:` text; images are static Pages assets. |
| **Scripture autolink** | 66-book spelling→slug table; `Book C:V[-V]` → `kjv.html#<slug>-<c>-<v>`. Hover preview from `kjv.json`/`dr.json`. | **No** for rendering. (The worker keeps a parallel `MERECAT_BIBLE` table for retrieval — already a two-copy discipline.) |
| **Pseudonym/reserved/bot** | `MERECAT_BOT` hash `efb94d8d…` (bot posts get `plain` render, no DM/mute affordances, unmutable); reserved-nick rules. | Server enforces the hard parts (no DM to bot, reserved nick); rendering/affordances are yours. |
| **Citation renumber** | `[n]` markers renumbered by first appearance, uncited sources dropped, footer sorted. | **No.** Stored bodies keep raw `[n]`. |
| **Mentions** | `@` picker over `/dm/directory` + a client-side fuzzy scorer; at post time, send the `mentions[]` hashes whose `@token` still stands in the body. **The server does not check the token is present** — it trusts the array (validates 64-hex/dedup/≤10/not-self-or-bot). Replicate the token check or you become a spam vector. | **No** (one-way pseudonyms are never reversed server-side). |
| **Dual-stack IP echo** | Fire-and-forget GET to `ipv4/ipv6.icanhazip.com`, attach as `ipv4`/`ipv6` body fields; server stores the opposite family as `claimed`. Omitting it halves ban coverage for your users. | Server works without it (post proceeds). |
| **Read-budget coordinator** | `READ_CEIL=15` mirrors `READ_LIMIT`; stamp each polled read, stretch to ≥12 s near the ceiling, ease to ≥8 s for 15 s on any throttle. **Mandatory** for any background polling. | **No server help** — 429s come back and you must pace yourself. |
| **Unread-badge cache** | 90 s localStorage cache on the DM and notification unread polls (stamp before fetch; clear on login/logout/blocked/open). | **No.** Exists to protect the shared 15/min bucket. |
| **Page identifiers** | `pagePath()`: `location.pathname`, `+index.html` after a trailing `/`, `+.html` if missing. Board pages are the `board:<cat>` namespace. The 7-page commentable whitelist is **not discoverable via any endpoint** (§7). | The whitelist lives server-side but isn't served. |
| **Drafts / mute / preview** | Per-composer localStorage drafts; a local mute-hash list; a preview toggle. All per-device, never server-visible. | **No.** |
| **Quote convention** | `> [Name wrote:](permalink)` + `> `-prefixed excerpt. Quoted `>` lines never trigger `@merecat`. | **No** — emit identically for quotes to render. |
| **Blocked-logout UX** | On any `{blocked}` 403: clear key + caches, show the message, redirect. | Server gives only the `{blocked}` reason; the UX is yours. |
| **DM reply envelope** (2026-09-10) | A quoted reply rides INSIDE the E2E plaintext, so the server never learns what answers what: plaintext beginning with `U+0001` (`Domain.Dm.replySentinel`) is `U+0001` + JSON `{v:1, text, reply:{id, from:<64-hex sender of the quoted message>, kind:'text'|'image'|'video'|'audio'|'file', text:<excerpt>}}`; plaintext without the sentinel is the bare message. The excerpt is `Domain.Dm.replyExcerpt` (whitespace folded, ≤160 code points + `…`). A media message carries its `reply` inside the media envelope (`{k, iv, name, mime, size, caption?, reply?}`) instead. Render the quote from the envelope (tap = jump to `id` when on the page); never trust `from` beyond the pair. An edit re-wraps the same `reply` around the new text. | **No** — the server holds ciphertext only. |
| **Reactions** (2026-09-12) | ONE grammar (`Domain.Reaction.normalizeReaction`; the quick six `quickReactions`: 👍 ❤️ 😂 😮 😢 🙏, and the whole picker) on every surface. A DM: one reaction per member per message through `/dm/react`; render the `reactions` rows as a pill on the bubble (a pair: both glyphs, `× 2` when equal; a group: chips with counts). A board post, a feed post, a feed comment: one per member per target through `/react`; render `reacts` as chips with counts, the viewer's own lit (from `react_me`, or `/reacts` after a cached board read), `/react/who` under a chip. A `:code:` reaction is the pack image, as in bodies. Validate with the grammar before the wire — the server refuses with `400` otherwise. | Validation is server-enforced; rendering is yours. |

The constants a client would otherwise triplicate — the ADJ/NOUN wordlists,
cats (keys + labels + order), faith codes + labels, `RANKS`, the `BIBLE`
table, the bot hash, and the `PAGES` whitelist — are now served by **`GET
/api/comments/config`**; read them there rather than hard-coding copies. (The
web client still ships inline copies as a pre-load fallback; that de-duplication
is a later pass.) Still not served, and small: the CGNAT `100.64.0.0/10`
admin-warning check.

---

## 7. Reference data

### 7.1 Commentable pages (`Domain.Comments.commentablePages` = the worker's `PAGES`, served in `/config` as `pages`)

The site's own writings, DETECTED from the sources (`scripts/writings.py` →
the generated `Domain.Writings`): every `content/` page unless its frontmatter
says `comments: false`, and every paper the root Makefile builds —
`/bishop-presbyter.html` — plus the essays (`/credo.html`,
`/objections.html`, `/about.html`, …); read `config.pages` for the current
members rather than copying them. Never a library work. A page comment on
anything else → `400 "Unknown page."`, and so does one on a listed page whose
section the admin has not opened (`config.comments.pages` is the OPEN subset). A journal
article's comments use the page key `journal:<article id>` (while
`config.comments.journal` is true and the article is live) — §3.2.

### 7.2 Board categories (`BOARD_CATS`, keys only served)

`pub`, `news`, `offtopic`, `theology`, `philosophy`, `history`, `indoeuropean`,
`rc`, `eo`, `lutheran`, `anglican`, `presbyterian`, `prot`, `adminsonly`. The
`board:` prefix forms the page key. `adminsonly` (`ADMIN_CAT =
'board:adminsonly'`) is the **back room**: excluded from every public read with
refusals indistinguishable from nonexistence; admins reach it only through the
keyed `POST /api/comments/board/admin`. Display names/descriptions/order are
client-only.

### 7.3 D1 data model

**Database `merecatholicity-comments`** (binding `DB`): `comments`
(id, page, parent_id, title, author_hash, body, status
`live|pending|deleted`, created_at, edited_at, ai_verdict, ip/ua/os/tz/lang,
locked, sticky, replies, last_at); `profiles` (hash PK, nick, bio, signature,
avatar, faith, faith_detail, created_at, updated_at); `admins` (hash PK, added_by,
created_at); `locks`, `ip_bans` (normalized key), `identity_ips`, `trusted`,
`bans` (legacy); `dm_threads`/`dms`/`dm_blocks`; `reactions` (target `post|wall|wallc`,
target_id, author_hash, emoji, created_at; PK on the three — one per member
per target; the old `wall_likes`/`wall_comment_likes`, frozen since 0014, were
dropped by 0019);
`notifications`/`watches`;
`thread_reads` (topic_id 0 = read-all floor); `reports`; `comments_fts` (FTS5
external-content over `comments`, `porter unicode61`, kept in lockstep by three
triggers). Indexes on page/status/id, parent/status/id, author/page/status,
and the obvious per-table keys.

**Databases `merecat-library[-deep][2]`** (bindings `LIBDB`/`LIBDB2`/`LIBDB3`,
one shared schema): `works` (id PK, title, url, tier 1–9, kind, hash, chunks),
`chunks` (cid unique, work_id, seq, heading, anchor, text), `chunks_fts`;
config/usage/user_usage/chats/chat_msgs live only in `LIBDB`. `chats`
(id, hash, title, created_at, last_at, msgs, summary, summarized_to, saved);
`chat_msgs` (id, chat_id, role `user|assistant`, body, sources JSON,
created_at, answers, done). Only these two tables are non-derived; everything
else in the library DBs is rebuilt by `librarian/ingest.py`.

---

## 8. Moderation & admin (admin-keyed)

All require the caller's hash in the `admins` table; all refuse non-admins with
`403 "No."`. Most ride `READ_LIMIT` (see §2.4). Summary:

| Route | Body | Purpose |
|---|---|---|
| `POST /api/comments/moderate` | `{key,id,act:lock\|unlock\|delete\|sticky\|unsticky}` | Govern a topic. Delete is soft and does **not** cascade to replies (cron sweeps orphans). |
| `POST /api/comments/move` | `{key,id,cat,catName?}` | Move a topic + all replies to another cat; DMs the OP (skipped into the back room). |
| `POST /api/comments/board/admin` | `{key,p?,q?}` or `{key,id,p?,find?}` | The **only** door to the back room; same payload shapes as the public cat/topic reads, never cached. |
| `POST /api/comments/approve` · `/pending` | `{key,id,kind?}` · `{key}` | Approve one AI-held post (broadcasts it live) · list the pending queue. `/pending` returns `pending` (comments rows, unchanged) **plus `pending_wall`** (2026-08-02): held FEED posts/comments as `[{id, kind:'post'\|'comment', post_id, author_hash, nick, body, created_at, media_key}]` — a separate array, never merged (the id spaces differ). Approve a wall row with `kind:'wall-post'`\|`'wall-comment'` (comment-count bump + live broadcast fire only for a non-shadowbanned author, mirroring the posting path); delete one via the existing `/wall/delete {key,id,kind}`. |
| `POST /api/comments/report/dismiss` | `{key,id}` | Clear all of a post's flags. |
| `POST /api/comments/lock` · `/deleteuser` | `{key,hash,locked}` · `{key,hash}` | Lock/unlock an identity · soft-delete a user + all board posts (their attachments purged), hard-delete their feed — every post of theirs with the comments under it, every comment of theirs elsewhere, the reactions, every media object (2026-09-12) — drop profile/avatar, lock forever. |
| `POST /api/comments/ipban` · `/ipbans` · `/rdns` | `{key,ip\|ips,banned}` · `{key}` · `{key,ips}` | Ban/unban one or many normalized IP keys (v6 folded to /64) · list bans · reverse-DNS (≤8, via DoH). |
| `POST /api/comments/profile/admin` · `/profile/clear` | `{key,hash,nick?,bio?,signature?,faith?,faith_detail?,handle?,links?,clear_avatar?}` · `{key,hash}` | Edit any profile in place (`faith`/`faith_detail`, `handle`, and `links` optional: absent leaves untouched, empty clears) · clear a profile + avatar + handle + links + `faith_detail` (keeps `faith`). |
| `POST /api/comments/admins` · `/admin` | `{key}` · `{key,hash,admin}` | List the flat roster (with `assigned` names) · grant/revoke any admin (last-admin removal refused). |
| `POST /api/comments/meta` · `/audit` · `/trust` | `{key,hash\|page}` · `{key}` · `{key,hash,trusted}` | Per-identity/per-page fingerprint + known-IP drawer · 14-day activity audit (reports/pages/topics) · grant/revoke AI-screen-skip. |
| `POST /api/comments/shadowban` · `/shadowban/list` | `{key,hash,on}` · `{key}` | Shadow-ban an identity (their posts stay visible to them alone; never the librarian, never an admin — `400 "That identity cannot be shadow banned."`) · the whole roster with who set each. |
| `POST /api/comments/admin/discord/list` · `/admin/discord/add` · `/admin/discord/delete` | `{key}` · `{key, feed_url, hook_url, label?}` · `{key, id}` | The per-feed Discord subscriptions: list them (webhooks MASKED — a bearer secret is never echoed) · add one (the feed URL must be one of ours with a `?topic=`/`?cat=`/`?page=` selector, the webhook must pass `isDiscordWebhook`; an exact duplicate is `409`) · delete by id. |
| `POST /api/comments/wall/prune` | `{key, days?}` | Delete public feed/wall posts — and their media — older than `days` (default the `wall_prune_days` setting), now; `{ok, deleted}`. The cron runs the same `runWallPrune` when auto-prune is on. |
| `POST /api/comments/backup` | `{key}` | Run the D1→R2 backup now (the cron runs it daily at 03:15 UTC since 2026-09-16); answers `backup` = the run's record (`key, bytes, tables, rows, kept, pruned, ms`) or `backup.error` — never a 5xx. Recorded in `app_settings.ops_backup` for the self-check. |
| `POST /api/comments/admin/settings` | `{key, set?:{…}}` | Read/write `app_settings` with clamps. Media keys (Domain.Media clamps): `media_image/video/audio_max_bytes` (64 KB–100 MB legacy globals, now the FALLBACK layer), the 9 per-section overrides `media_<dm\|wall\|board>_<image\|video\|audio>_max_bytes` (same clamp; **an empty string DELETES the override** — back to inheriting the global), `media_audio_max_seconds` + `media_audio_max_seconds_<ctx>` (30–600, client-advisory — the server cannot decode audio; bytes are its wall), `media_kinds_dm/wall/board` (CSV of image,video,audio; empty = off), `media_scan_wall`/`media_scan_board` (0/1, the per-section AI image screen; there is NO `media_scan_dm` — E2E ciphertext is unscannable), `media_voice_dm/wall/board` (0/1, the 🎙 feature flag, client-advisory), `media_image_autocompress` (0/1), `media_cap_dm_bytes` + `media_cap_wall_bytes` + `media_cap_board_bytes` (100 MB–9 GB per-section store budgets; usage meters ride back as `dm_media_bytes`/`wall_media_bytes`/`board_media_bytes`), and media age retention `media_wall_retention_days`/`media_board_retention_days` (0–3650; 0 = keep forever) + `media_dm_retention_days` (1–90, the DM hard cap, default 30). `media_max_bytes` stays the absolute per-file ceiling over every per-kind cap. Platform switches: `social_enabled` (0/1, the Feed + member-wall kill switch — see above), `merecat_enabled` (0/1, default **0** — merecat's master switch, §5; only `1`/`true` is stored as on), `calls_enabled`/`calls_turn`/`calls_idle_hangup`/`calls_idle_seconds`, `turn_guard_on` (0/1, default 1 — only an explicit `0`/`false` is off) / `turn_guard_pct` (10–99, default 95; `Domain.Call`) — the TURN guard, whose own memory `turn_guard_state` (`{month, at, pct, used, limit}` of its last switch-off) is served here and written only by the guard, `journal_enabled`/`journal_topic`, `comments_pages` (a CSV of commentable paths whose section is OPEN — re-parsed through `Domain.Comments`, so anything else is dropped; absent/empty = every section closed, the default) / `comments_journal` (0/1, default 0 — a section under every journal article), `wall_prune_enabled`/`wall_prune_days`, `discord_forum_webhook`/`discord_feed_webhook`/`discord_feed_comments`. A key absent from the handler's `allowed` map is dropped SILENTLY. **Alerts (2026-09-16)**: `alert_email` (must read as an address — `Domain.Ops.isEmailAddress`; empty clears; `400 "That is not a valid email address."`), `alert_email_on`, `alert_discord_webhook` (`isDiscordWebhook`, empty clears), `alert_discord_on`, and `alert_dm_on` (0/1, default 1 — the `System notices` (`OPS_BOT`) DM to every admin, 2026-09-19; decoupled from `merecat` so alerts arrive even when `merecat_enabled` is off; it has no field of its own, the admin roster IS its field) — a channel speaks when its switch is `'1'` AND its field is valid (`Domain.Ops.channelsFrom`). **Lérins Press native ads (2026-12-10, updated 2026-12-12, `Domain.Ads`)**: 11 default-ON switches (`ads_enabled`, `ads_rail_on`, `ads_home_on`, `ads_feed_on`, `ads_forum_index_on`, `ads_forum_cat_on`, `ads_topic_on`, `ads_search_on`, `ads_library_index_on`, `ads_library_on`, `ads_articles_on` — only `0`/`false` disables), 2 default-OFF Journal opt-in switches (`ads_journal_index_on`, `ads_journal_article_on` — only `1`/`true` enables), and 5 clamped ints (`ads_feed_every` 3–30 default 7, `ads_topic_every` 4–40 default 8, `ads_top_schedule_pct` 5–100 default 30, `ads_top_weight_pct` 10–95 default 50, `ads_refresh_mins` 10–1440 default 60). Internal `ads_catalog_cache` is omitted from `/admin/settings`. |
| `POST /api/comments/admin/ads/refresh` | `{key}` | Force a live sync from `lerinspress.com/rss.xml` and `/schedule/` (plus `catalogue-*.json` when referenced), persist to `app_settings`, and answer `{ok, count, topTierCount, totalScheduled, revised, fetchedAt, items}` (`502` on upstream failure). `POST_LIMIT`. |
| `POST /api/comments/wall/media/purge` · `/board/media/purge` | `{key}` | Purge EVERY media object in that public section (feed+walls · forum) — R2 objects + rows deleted, every media-carrying parent stamped `media_expired` (text kept), that section's usage meter zeroed. `{ok, deleted}`. Safe to re-click; the DM sibling is `/dm/media/purge`. |
| `POST /api/comments/admin/usage` | `{key}` | The Cloudflare free-tier usage monitor (`admin.html?usage=1`). Reads the account's GraphQL Analytics (Workers requests, AI neurons, D1 rows/storage, DO compute/storage, R2 ops/storage, Vectorize dims, TURN egress, Turnstile count) and answers `{ok, configured, at, rows, products, free_as_of, check_utc}` — each row `{id, product, label, used, limit, unit, period: day\|month\|total, pct, band: ok\|watch\|hot\|over\|na, detail?, note?}` or `{id, product, label, error}` when that one product's fetch failed. `configured:false` until the `CF_USAGE_TOKEN` secret (read-only, scope "Account Analytics: Read") stands beside the `CF_ACCOUNT_ID` var. A daily 23:30 UTC cron runs the same report and, when any meter crosses 80% or its ceiling, tells the owner through every open Alerts channel — email, Discord and the `System notices` DM to every admin — escalations at once, standing warnings weekly (state in `app_settings.usage_alert_state`). The DM fan-out was this road's alone until 2026-09-19; it is `sendAlert`'s now, so every alert reaches the same inboxes. |
| `POST /api/comments/admin/alert-test` | `{key}` | **The alerts' test door (2026-09-16).** Sends one test alert through whatever the Alerts settings open — email (the `send_email` binding, from `alerts@merecatholicity.com`), Discord, and/or a `System notices` DM to every admin — and answers `{ok:true, channels:[…], email, discord, dm, errors:[…]}`: `channels` is what the settings opened (`email` · `discord` · `dm`, in that order), `email`/`discord` whether each accepted, `dm` HOW MANY admins were reached (2026-09-19; `0` with `dm` a channel is an error line, never a silent success), `errors` each refusal verbatim (an address not yet verified in Email Routing reads here as `email: <code> <message>`). Never a 5xx for a refused channel. |
| `POST /api/comments/admin/health` | `{key}` | **The Health card (2026-09-16).** `health` = ops.ts `readOps`: `heartbeat[]` (name, last, age, stale, stale_after — hourly · daily · usage · monthly), `stale[]`, `never[]`, `backup` (the last run's record), `object` (today's or yesterday's backup object actually in the bucket, or null), `backup_ok`, `open[]` (conditions currently alerted), `alerts_at`, `webtest` (the nightly's last report), `egress[]` (2026-09-17: the egress guard's notes — `kind` answer · frame · enumerated, `site`, the secret `names` only, `n`, `first`, `last`, `standing`), `shapes[]` (the same rows for answers whose `Domain.Wire` list was not a list: `site`, the field `names`), and `ok` — no stale heartbeat, no open condition, a plausible backup once the daily has ever run, no egress or shape note younger than a day. |
| `POST /api/comments/ops/report` | `{key, probe:true}` · `{key, source:'webtest', pass, fail, suites[], regressions[]}` | **The watchdog's outside legs (2026-09-16).** A pipeline door (one of `INGEST_DOORS`, so it answers on the worker's **workers.dev** hostname — the pipeline's front door, out of Bot Fight Mode's reach — to a POST without an Origin header). Since 2026-09-17 its callers are: `ops-watch.yml` with `Authorization: Bearer <its GitHub OIDC token>` and no `key` (the probe only — its report is `403 "No."`); the dev box's nightly with `key` = the worker secret `OPS_REPORT_KEY` (probe and report; that key opens no other door); an admin key. A probe answers `{ok:true, health}` (the object above) — `ops-watch.yml` fails its run when `health.ok` is false. A webtest report is stored (`ops_webtest`) and a non-empty `regressions` alerts through the Alerts channels; answers `{ok, stored, alerted}`. A body that is not a JSON object is `400`. |
| `POST /api/comments/csp-report` | a browser's CSP report (`application/csp-report` or `application/reports+json`) | **The CSP report collector (2026-09-16).** Keyless, `READ_LIMIT`, body ≤ 16 KB, always `204`. Tallies — never stores — each violation by effective directive · blocked origin (extensions folded into `extension`) · document path (no query string), a count and first/last seen, the top hundred in `app_settings.csp_report_tally`; the Health card (`/admin/health` → `csp`) shows it. The zone's policies (the script-free directives enforced, the script and Trusted Types ones Report-Only, 2026-10-09) name this door as their `report-uri`/`report-to`, with `'report-sample'`: a sample opening with Cloudflare's JavaScript Detections snippet is filed as blocked `cf-jsd`, and a Trusted Types report as `tt:<sink name>` — the value that reached the sink is never kept. |

**merecat admin/tooling** (all `requireAdmin`): `POST /api/merecat/about`
(model/persona/works roster — url-less rows are the private shelves, render as
bare titles), `/backends` (local GPU health probe, multi-second), `/stats`,
`/admin/threads` + `/admin/thread` (30-day read-only observation), `/mention`
(re-summon the bot on a comment).

**The pipeline doors** (`oidc.ts`, 2026-09-17; also on the workers.dev
hostname): `POST /api/merecat/works` → `{ok, works:[{id,title,tier,kind,hash,chunks}],
text_bytes, text_bytes_deep, text_bytes_deep2, persona_file_hash, config_file_hash}`
— and, when the usage meter can be read, `d1_rows_written` / `d1_rows_limit`:
the account's D1 row writes so far today against the free tier's daily cap
(2026-09-19). The ingest sizes its push from them so it never takes the day's
writes out from under the site; both fields are ABSENT, never zero, when the
meter is unconfigured or unreachable (a zero would read as a free day).
(the roster and the file hashes of the persona and dials last pushed);
`/ingest` (the `librarian/ingest.py` begin/append/end/delete protocol);
`/config` (`{persona?, config:{…}}` → `{ok, set}`: the persona and the dials,
each value coerced by `MERECAT_CONFIG_KEYS`; ~5 min per-isolate cache). Each
takes EITHER `Authorization: Bearer <GitHub OIDC token>` — the job's token for
audience `merecatholicity-comments`, checked against GitHub's keys and
`Domain.Pipeline` (this repository, `main`, `merecat.yml`, a push, schedule
or dispatch, a GitHub-hosted runner); a bearer that fails is `403 "No."` even
beside a good key — OR an admin's `key` in the body. `/config` takes the
persona, the dials and the file hashes only from a token whose job ran in the
`librarian-config` environment (a reviewer approved it); the ingest job's
token may set `last_ingest`/`last_ingest_by` alone. The static
`MERECAT_INGEST_KEY` that opened these doors until 2026-09-17 is gone.

---

## 9. The contact form (`contact-worker`)

`POST https://contact-api.merecatholicity.com` (any path). **Form-encoded**
(`multipart/form-data` or `x-www-form-urlencoded`), not JSON. Fields: `name`
(≤200, optional), `email` (≤200, optional, used as reply-to only if valid),
`message` (≤5000, **required**), `cf-turnstile-response` (Turnstile token,
solved on the site hostname), and **never** `website` (honeypot → fake
`{ok:true}`). Gates in order: `SEND_LIMIT` 3/60 s → form parse → honeypot →
field validation → Turnstile → send via Cloudflare Email Routing to the
verified `CONTACT_TO`. Responses: `200 {ok:true}` · `400` (bad request / empty
message) · `403` (bad origin / Turnstile) · `405` (non-POST) · `429` · `502`
(delivery failure). CORS is emitted for the allowed origins below; a missing
Origin passes.

The allowed origins are `merecatholicity.com`, `www.merecatholicity.com`, `lerinspress.com`
(Lérins Press's Correspondence page), `press.merecatholicity.com` (its address before
2026-12-21) and `americanpaperbacks.com`, and `TURNSTILE_HOSTNAMES` names the same five. A
message from a storefront is subjected by its host (`lerinspress.com: message from …`), every
other `merecatholicity.com: …`.

### 9.1 Lérins Press's mailing list (2026-11-16)

`POST https://contact-api.merecatholicity.com/subscribe` and `…/unsubscribe`
(`contact-worker/src/list.ts`). Form-encoded. Fields: `email` (required, ≤254, a
browser email field's shape, lower-cased), `consent=yes` (required on
`/subscribe` only), `cf-turnstile-response` (a token solved with the action
`subscribe` or `unsubscribe`, the door's own), and never `website` (honeypot →
`{ok:true}`, nothing written). The **Origin must be a
storefront's** (`LIST_SITES`: `lerinspress.com`, `press.merecatholicity.com`,
`americanpaperbacks.com`); an absent Origin is refused here. Gates in
order: origin → `LIST_LIMIT` 5/60 s per IP → form parse → honeypot → address →
consent → Turnstile (success, action, hostname). Then one statement on the D1
`lerins-press-list`: an upsert that keeps the first `joined_at`, or a delete.
Responses: `200 {ok:true}` whether or not the address was on the list ·
`400` (bad request / address / consent) · `403` (origin / Turnstile) · `429` ·
`502` (the database failed). **Every answer, refusals included, leaves 1.5 s
after the request arrived.** Nothing reads the list back over HTTP, nothing is
mailed, and no address is logged.

---

## 10. Notes & drift

- `POST /api/merecat/ask` **no longer exists** — asking is `ask-init` + the
  `/api/merecat/live` WebSocket. `POST /api/merecat/store` is a retired no-op.
- The shared constants (pseudonym wordlists, `FAITHS`, cats, `MERECAT_BOT` hash,
  the `BIBLE` table, `PAGES`, `RANKS`) are now served by `GET
  /api/comments/config` — a native client reads them there instead of copying.
  The worker and `comments.js` still keep inline copies that must stay identical
  until the web client is switched to read `/config`.
- `/api/comments/wall/like`, `/api/comments/wall/comment/like` and
  `/api/comments/wall/likers` were deprecated aliases (2026-09-12) of `/react`
  and `/react/who` (a like is the `❤️` reaction) and were **retired on
  2026-10-07**: they answer the router's `404 'Not found.'`, and `/react` no
  longer reads the `{post|comment, like}` shape. The `likes`/`liked` fields on
  wall rows and the `likers` key are derived from the reactions and still
  stand one deploy for cached clients.
- `/api/comments/dm/like` was a deprecated alias of `/dm/react` (2026-09-10),
  and a pair's thread rows carried `react_me`/`react_other`/`liked_me`/
  `liked_other` derived from the reactions; both were **retired on
  2026-10-07** (the route answers `404`, `/dm/react` ignores `{like}`, the rows
  carry `reactions` alone). There is no `dm-like` live frame — it is
  `dm-react` with the emoji. The same day the pair's `E1` envelope stopped
  being taken on the wire (§4.1).
- `journal:<id>` page keys (a journal article's comments) are not Discord
  subscription scopes: `parseFeedScope` takes site paths only. The RSS feed
  itself (`/feed?page=journal:<id>`) works while the section is open.
- Full behavioral detail (the merecat retrieval legs, disconnect/resume
  contract, back-room doctrine, the cron chain, backups) lives in `CLAUDE.md`;
  this file is the wire contract clients build against. The free-tier budget
  law binds any new endpoint.
