# Social UI — Design System & Surface Contracts

*The standing design specification for the member-facing social surfaces of **merecatholicity.com**: Feed, Community, Inbox, Profile, and Merecat. Implemented across slices S0–S4 (2026-12-08) and enforced mechanically by `tests/js/app_not_forum.test.ts`, `tests/css/test_style_css.py`, and `webtest/test_app_surfaces.py`.*

---

## 1. Visual direction

- **Product:** a members' app for Christians exploring "mere catholicity" — a feed, a forum of rooms, private messages, profiles, and a librarian.
- **Character:** quiet, ecclesial, conversational.
- **World:** a scriptorium — ink on parchment with maroon rubrics, keeping the existing sacred art behind each tab and the existing palettes/themes.
- **Signature (the rubric):** maroon (`--maroon` / `--accent-fill`) appears only on the primary action, the selected tab or segment, and unread marks — like rubrics in a missal. It is never used for link text in lists, names, stats, or navigation chrome.
- **Tokens only:** every social rule in `styles/main.css` uses existing palette tokens (`--surface`, `--cream`, `--cream-2`, `--rule`, `--ink`, `--muted-c`, `--faint`, `--maroon`, `--accent-fill`, `--accent-on`, `--radius`, `--radius-lg`, `--mc-h`). Zero hex literals and zero `!important` in the social vocabulary block.

---

## 2. Information architecture & headers

The six peer destinations in `app/chromebits.ts` (`TABS`: Home · Merecat · Feed · Community · Inbox · Profile) are peers on both phone (bottom bar) and desktop (left rail). None is a child of Community.

### Top-level screens (no crumb, no `.mc-up`, no intro sentence)
The chrome bar's title is the header; `<h1 class="mc-screen-title">` stays visually hidden on both breakpoints for a11y (one `<h1>` per document).
- `feed.html` (`Feed | Mere Catholicity`, `body[data-mc-tab="feed"]`, `max-width: 42rem`)
- `community.html` and its peer segments `?recent=1`, `?saved=1`, `?users=1` (`body[data-mc-tab="community"]`, `max-width: 56rem`)
- `messages.html` (`Inbox | Mere Catholicity`, `body[data-mc-tab="messages"]`, `max-width: 42rem`)
- `profile.html` (own profile, `Profile | Mere Catholicity`, `body[data-mc-tab="profile"]`, `max-width: 42rem`)
- `merecat-ai.html` (peer librarian chat)
- `community.html?notifications=1` (app-wide `McNotifications`, `Notifications | Mere Catholicity`, reached from the top-bar bell on every screen — no `.mc-up`)

### Sub-screens (at most ONE parent chip `.mc-up` on desktop)
On phones (`<=600px`), `.mc-up` is hidden (`display: none`) because `mc-appbar` provides Back. On desktop (`>=601px`), a sub-screen with a hierarchical parent shows ONE ghost parent chip `a.mc-up`:

| Sub-screen | Renderer | Desktop `.mc-up` |
|---|---|---|
| Room (`?cat=`) | `McBoardCat` (`app/views/board.ts`) | `‹ Community` |
| Topic (`?topic=`, `/t/…`) | `McTopic` (`app/views/topic.ts`) | `‹ <room>` |
| Search (`?q=`) | `McSearch` (`app/views/topic.ts`) | `‹ Community` |
| Feed post (`feed.html?post=`) | `viewPost` (`client/board.ts`) | `‹ Feed` |
| DM thread (`?dm=`, `?thread=`) | `viewDm` (`client/dm-thread.ts`) | `‹ Inbox` |
| Another member's profile (`?u=`, `/@handle`) | `McProfile` (`app/views/profile.ts`) | **none** (no hierarchical parent; Back only) |
| Admin sub-screen (`admin.html?*`) | `adminPage` (`app/views/admin_kit.ts`) | `‹ Administration` (or `‹ merecat questions` on `merecat-thread`) |

- Breadcrumbs (`crumb()`, `crumbTpl()`, and `.board-crumb`) are retired completely across the entire codebase.
- Chrome bars (`mc-appbar` on phone, `mc-deskbar` + `mc-sidebar` on desktop) keep Back/Forward in their standing slots.

---

## 3. Closed CSS vocabulary (`styles/main.css`)

All social surfaces are composed from this closed `mc-*` set (with legacy hooks mapped onto it):

- **Buttons (`.mc-btn`):** height `--mc-h` (`36px` desktop, `44px` phone), `border-radius: 10px`, 500 weight sans, zero shadow, zero hover lift, `2px` accent `:focus-visible` ring.
  - `.mc-btn-p` (primary): `--accent-fill` / `--accent-on` (at most one per region; mapped from `.btn-send`).
  - `.mc-btn-s` (secondary): `color-mix(in srgb, var(--ink) 7%, transparent)`, ink text (mapped from `.btn-anon`).
  - `.mc-btn-g` (ghost): transparent, `--muted-c`, hover tint (mapped from `a.mc-retry`, `.btn-preview`).
  - `.mc-btn-i` (icon): circular `--mc-h × --mc-h`, `20px` crisp inline SVG, **always** carries `aria-label` and `title` (mapped from `.btn-attach`).
- **Cards & lists:**
  - `.mc-card` (and `.comment.wall-post`): `--surface`, `1px solid var(--rule)`, `border-radius: var(--radius-lg)`, `16px` padding (`14px` on phone).
  - `.mc-list` / `.mc-row` (one unified design across both breakpoints; `.board-cats`, `.board-topics`, `.board-cat`, `.board-topic` map onto it): hairline-separated rows, `min-height: 56px`, `.mc-row-lead`, `.mc-row-main` (`.mc-row-t` 600 ink single-line ellipsis + `.mc-row-s` muted 2-line clamp), `.mc-row-end` (tabular meta + badge), `.mc-row-go` chevron.
- **Navigation & header primitives:** `.mc-up` (parent chip), `.mc-head` (right-aligned contextual actions), `.mc-note` (unread summary + ghost action), `.mc-seg` (equal `flex: 1 1 0; min-width: 0` segmented links or `role="tablist"` buttons, active item tinted `--maroon` at 12%).
- **Indicators:** `.mc-badge` (accent count pill, tabular figures), `.mc-tag` (quiet hairline word tag: `Admin`, `Pinned`, `Locked`, `Read only`, `Admins only`), `.mc-dot` (`8px` accent dot for unread).
- **Avatars:** `.mc-av` (round, `object-fit: cover`, `--av`: `32px` comments/board-form · `40px` posts/composer · `48px` inbox · `96px` profile) and `.mc-av-ph` (initial letter on 8% ink).
- **Search:** `.mc-search` (40px pill, `--cream-2`, leading `18px` SVG icon, Enter submits, no submit button).
- **Empty, error & loading:** `.mc-empty` (centred muted block on both breakpoints, zero emoji, optional single `.mc-btn`), `a.mc-retry` (ghost "Try again"), `.mc-load` (spinner).
- **Anchors:**
  - `section.comments.board a { text-decoration: none; }`
  - `section.comments.board a.body-link { text-decoration: underline; }`
  - Underline exists **only** on links in member-written rich text (`app/richtext.ts` marks every rendered link `a.body-link`). No `board-*`, `wall-*`, `comment-*`, `user-*`, or `identity-*` selector underlines on `:hover`.
- **Two-line post head (`.wall-who`):** author name (600 ink) on line 1, muted `Admin` tag · faith · rank · time on line 2 (`· ` separators in CSS pseudo-content so `textContent` stays clean). Per-post signatures are hidden on posts (`.comment > .comment-sig { display: none; }`) and shown on the profile's About card.
- **Link preview cards (`.mc-og-slot`, `a.mc-og`):** quiet `--cream-2` hairline card (`max-width: 32rem`, sans-serif, zero hover underline) showing at most one preview per item (first unquoted, non-Scripture HTTP/HTTPS link) on Feed posts/comments, Community topics/replies, enabled Page/Journal comments, and E2E DMs (sealed sender-side inside `E3.` with inline `data:` thumbnail and composer `✕` dismiss; zero recipient fetches). External cards route via `away.html?url=…` and public thumbnails ride same-origin `/api/comments/og/image?h=…`. Never rendered on profile bios/signatures, Merecat chat, Journal essays, or compact list rows.

---

## 4. Per-surface contracts

- **Community (`McBoardIndex`, `McBoardCat`, `McTopic`, `McUsers`, `McNotifications`, `client/board.ts`):**
  - Home has `.mc-search` pill (keyed), `.mc-seg` (`Rooms · Recent · Saved · Members`), optional unread `.mc-note`, sentence-case `.board-group-head`, `.mc-list`/`.mc-row` room tiles with `.mc-badge` and `.mc-tag`, and logged-out `.identity-line-out` join card (`Create an identity` + `I have a key`, no middot strip). Logged-in pill strip, intro sentence, and board-index admin link are retired (admin lives in Settings → Administration).
  - Rooms show `‹ Community` `.mc-up`, `.mc-head` (`New topic` + `RSS`), `.mc-row` topic rows with `.mc-dot` unread + `.mc-tag` states (no per-row mini-pager), and composer with 32px avatar header (`Post topic` / `Reply`).
  - Topics show `‹ <room>` `.mc-up`, `.mc-head` (`Watch` · `Save` · `RSS`), two-line `.wall-who` post cards with quiet `.mc-acts` (`React` · `Reply` entry points into the ONE press-and-hold surface), and `⋯` menu (`Message`, never `Direct Message`).
- **Feed (`client/wall.ts`, `client/composer.ts`):**
  - `wallComposer('post', ...)` mounts collapsed as `div.mc-card.wall-start` (40px avatar · `"What's on your mind?"` pill · clip icon) and expands in place into the single form (preserving drafts, `@mentions`, media stash, and Turnstile-on-intent).
  - Calls `mdEditor(..., { fold: true })`: formatting strip starts hidden behind `Aa` (`.md-aa`, desktop only; phones keep no formatting row per 2026-08-03 ruling), with Preview inside the folded panel and quiet glyph/icon buttons (`B`, `I`, `“`, `•`, link icon, smile icon, `✝` Scripture).
  - Composer reuses `window.mcRich.STANDARD_EMOJI` (no duplicate inline emoji list in `comments.js`).
- **Profile (`McProfile` in lazy `app/views/profile.ts`, `client/profile.ts`):**
  - Read card lives in lazy Lit `app/views/profile.ts` (`renderProfile` deleted from `client/profile.ts`).
  - Header `.mc-card.mc-phead`: 96px `.mc-av` (tap opens bare theater), name + `.mc-tag` `Admin`, `@handle · assigned`, faith without `"I hold to:"` prefix, rank, presence. Own actions: `Edit profile` (`.mc-btn-s`, opens `kit.editProfile(editHost, p, done)`) + `Share` icon (`.mc-btn-i`). Stranger actions: `Message` (`.mc-btn-p`) + `⋯` via `kit.postMenu` (`Copy link`, `Block`/`Unblock`), plus one `div.profile-admin` slot as last child when `kit.isAdmin()`.
  - About card (`.mc-card`, `h2 "About"`): bio, faith note, signature, brand-icon links (`"No bio yet"` on empty stranger, hidden on empty own).
  - Tabs (`div.mc-seg[role=tablist]`): `Posts` (mounts collapsed `.wall-start` + wall list with element-level `_wallMounted` guard) and `Forum activity` (lazily fetched on first tab click). With social switched off, `mc-seg` is omitted and Forum activity loads directly.
- **Inbox & DM (`McInbox` in `app/views/profile.ts`, `client/dm-inbox.ts`, `client/dm-thread.ts`):**
  - Canonical name is **Inbox** (`messages.html`, `PLATFORM_PAGES['messages.html']`, `Inbox | Mere Catholicity`).
  - Pill search `"Search or start a conversation"`, `.mc-list`/`.mc-row.dm-row` Messenger rows with 48px avatars (or up-to-3 group collage `.dm-col`), bold name + `.mc-dot` + `.mc-badge` when unread, presence/typing/members subline, `⋯`/hold `Delete` via `kit.postMenu`, no message preview by design (E2E ciphertext).
  - DM thread (`viewDm`) has desktop `‹ Inbox` `.mc-up` and crisp SVG call icon (`mcIcon('phone')`).

---

## 5. Copy rules & verification checklist

1. **Sentence case everywhere:** no ALL CAPS or tracked labels.
2. **No parenthesised state:** `(admin)`, `(sticky)`, `(locked)`, `(read only)`, `(3 new)`, `● new` are replaced by `.mc-tag`, `.mc-badge`, and `.mc-dot`.
3. **No `" · "`-joined action strips:** controls use flex gap / button spacing (never `createTextNode(' · ')`).
4. **No arrows in labels** (`→`, `›`), except the parent chip's leading `‹`.
5. **No emoji in UI button/anchor/empty-state labels** (brand `🐈` in `chromebits.ts`, reaction emoji in `reactSend`, and bare typographic `✝` for Scripture are the only exemptions).
6. **Verb buttons (`<=2` words), short placeholders, no trailing periods** on labels, buttons, tags, or placeholders.
7. **Canonical names:** `Inbox`, `Members`, `Message`, `Posts`, `Forum activity`.

### Verification gates
- **Layer 1:** `node --test tests/js/app_not_forum.test.ts tests/js/bundle_budget.test.ts tests/js/any_ratchet.test.ts` and `python3 -m unittest tests/css/test_style_css.py`.
- **Layer 2:** `python3 webtest/test_app_surfaces.py` and `python3 webtest/test_hscroll.py`.
- **Budgets:** new social CSS never moves into JS-injected blocks; bundle ceilings in `tests/_support/bundle_budget.json` only ratchet downward.
