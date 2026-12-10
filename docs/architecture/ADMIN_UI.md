# The admin UI — one system, and the rules that keep it one

*The long form behind CLAUDE.md's "Admin is ONE system" law. Written 2026-12-08 from the approved
v2 design spec (`admin-architect` + `admin-verifier`, built on the same day's surface inventory) after
the owner's complaint that `admin.html` "feels like slop": no consistent way of doing things, wild
variation from one subcategory to the next, "I never know exactly what type of admin panel I am going
to be presented with." Read this before you add, change or restyle ANY screen an admin reaches, and
before you add a setting to one. Where this file and an old screen disagree, this file is the target
and the screen is debt.*

**Status.** The system lands in slices (§13). Every intermediate merge deploys live, so the transition
is explicit (§4, §12): until a screen's Lit element is defined, the hub keeps its legacy door and the
dispatcher falls back to the classic body (rendered outside `.adm`). Old code under migration is listed
in `tests/js/admin_ui.test.ts`'s `PAREN_LEGACY` allowlist, which only ever shrinks. **A new or touched
screen follows this file, never the old bodies' habits.**

## 1. Direction

A staff room for a Catholic reading community: quiet, exact, ledger-like. The world is the site's own —
cream paper, maroon ink, hairline rules (the existing theme variables, so dark mode is free). The one
moment worth drawing is the **live status** (the hub's `"N held"` and Health's verdict). The signature
is the **text status pill**. No emoji, no uppercase tracked labels, no gradients, glows or shadows on
cards, no pulsing. Polish, not a rebrand: an admin should never wonder whose site they are on.

## 2. Page anatomy — every `admin.html` screen, no exceptions

```html
<div class="adm" data-adm-screen="{id}" data-adm-kind="{kind}">
  <a class="mc-up" href="admin.html">‹ Administration</a>           <!-- sub-screens only (desktop only; hidden ≤600px) -->
  <header class="adm-head">
    <h1 class="adm-title">{Title}</h1>                              <!-- shown on phone too: .mc-up is gone there -->
    <p class="adm-purpose">{one line, ≤140 chars, no period}</p>
  </header>
  {cards, in the template's order for the kind}
</div>
<!-- Hub: no crumb and no .mc-up; document.title = "Administration | Mere Catholicity" -->
<!-- Sub-screens: document.title = "{Title} | Administration" (Conversation N uses <a class="mc-up" href="admin.html?merecatthreads=1">‹ merecat questions</a>) -->
```

- **One area name: "Administration"** — the shell `<h1>`, the Settings-sheet door (`"Administration"` /
  `"Moderation, people, platform, operations, merecat"` in `app/appchrome.ts`), the hub title, and
  every parent chip. Administration is a top-level app area reached from Settings → Administration,
  never a child of Community; `.board-crumb` and `crumbTpl()` are retired. "Administrative options",
  "merecat administration" as a door label and "Platform settings" as a catch-all are retired names;
  do not reintroduce them.
- **A screen never writes its own crumb, title or `document.title`.** `adminPage()` does, from the
  registry entry. A screen is a body handed to `adminPage()`; nothing else.
- **There is NO screen-level mode line** (v2 D4: `adm-mode` is retired). Mixed screens — Alerts,
  Discord, Health, Media and storage — carry both settings and immediate actions, so a single screen
  cue would lie. **The card itself announces how it commits**, and never lies (§3, §5.2).

## 3. Screen kinds and card commit cues

A screen is one of five **kinds** (used for card order, `data-adm-kind`, and tests):

| kind | card order | screens |
|---|---|---|
| `settings` | settings cards → optional actions card → danger zone LAST | Features, Comments sections, Media and storage, Messages and calls, Ads, Alerts, Discord, merecat settings |
| `list` | one actions card: add form on top, items below | Admins, Shadow bans, IP bans |
| `queue` | summary line → one actions card per group | Moderation queue |
| `report` | verdict / fact / meter cards (`read`) → optional actions card | Health, Usage |
| `observe` | one read/list card, or the transcript | merecat questions, Conversation N |

Each **card** announces its own commit model:

| card kind | commit cue | save bar? | used for |
|---|---|---|---|
| `settings` | Save bar is **always present** — clean: last status (or `"No unsaved changes"`) + disabled Save; dirty: `"N unsaved changes"` · Discard · Save, sticky | yes | Every group of settings |
| `actions` | `<p class="adm-card-commit">Applies at once</p>` in the card head | no | List cards, queue groups, Health's `"Backup"` card (`"Back up now"`), Alerts' `"Test"` card (`"Send test alert"`), Discord's `"Per-feed subscriptions"` |
| `danger` | `<p class="adm-card-commit">Applies at once</p>` in the card head | no | Last card on a settings screen (`dangerZone`) |
| `read` | No controls, no commit line | no | Health verdict/fact cards, Usage meters, read-only lists/transcripts |

Concrete mixed-screen splits:
- **Health** = verdict and fact cards (`read`) + `"Backup"` (`actions`, `"Back up now"`).
- **Alerts** = `"Channels"` (`settings`) + `"Test"` (`actions`, `"Send test alert"`, disabled with help
  `"Save your changes to test them"` while Channels is dirty).
- **Discord** = `"Announce every post"` (`settings`) + `"Per-feed subscriptions"` (`actions`).

## 4. Navigation — the hub, drawn from the registry

Every screen is one entry in `app/views/admin_registry.ts` (pure data, zero imports, importable by Node
tests): `{id, cat, title, purpose, kind, href, tag}` plus `CATEGORIES`, `KINDS` and `LEGACY_DOORS`.
The hub (`admin.html`, bare) renders FROM it: five `<section class="adm-group">` each with an
`<h2 class="adm-group-title">` and a list of `adm-item` links (title · purpose · optional live pill).
**A screen not in the registry is not on the hub, and a registry entry without a door fails the test.**

| group | screens (title · route) |
|---|---|
| Moderation | Moderation queue · `?audit=1` (live pill `"N held"`, from `/pending`) |
| People | Admins · `?admins=1` — Shadow bans · `?shadowbans=1` — IP bans · `?ipbans=1` |
| Platform | Features · `?settings=features` — Comments sections · `?settings=comments` — Media and storage · `?settings=media` — Messages and calls · `?settings=calls` — Ads · `?settings=ads` |
| Operations | Health · `?settings=health` (live pill `"All well"` / `"Needs a look"`, from `/admin/health`) — Usage · `?usage=1` — Alerts · `?settings=alerts` — Discord · `?discord=1` |
| merecat | merecat settings · `?merecatadmin=1` (the master switch lives here) — merecat questions · `?merecatthreads=1` (→ Conversation N · `?merecatthread=N`) |

- **Hub live pills (D8)**: exactly two cheap reads after first paint, never awaited by the hub, no
  poller (the `READ_LIMIT` budget law): Health verdict (`/admin/health`) and `"N held"` on Moderation
  queue (`/pending`). The hub NEVER calls `/audit` (the report count lives on the queue screen). A
  failed pill read renders no pill — the **one** sanctioned silent failure, documented as such in the
  kit.
- **Live transition via `LEGACY_DOORS` (D2)**: `admin_registry.ts` carries `LEGACY_DOORS` (the seven
  legacy names: Activity audit, IP ban list, Shadow bans, Add / Remove Admins, Platform settings,
  Discord webhooks, merecat administration), each with `replacedBy: [ids]`. The hub shows a registry
  screen ONLY when `customElements.get(screen.tag)` is defined, and keeps showing a legacy door until
  EVERY id in its `replacedBy` is defined (so `"Platform settings"` stays until slices B and C both
  land — no door ever leads to a duplicate monolith). `?settings=1` renders the legacy monolith until
  slice D, when it becomes `go('admin.html', true)`.
- **Routing needs no kernel change.** `Domain.Route` already maps any truthy `?settings=` to Settings;
  the admin chunk reads the value (`features|comments|media|calls|health|alerts`). Unknown values go to
  `go('admin.html', true)`. **Every existing URL keeps working**; `admin.html?usage=1` in the worker's
  alert links is unchanged.
- **Members (`?users=1`) is NOT an admin screen** (D11): not in the registry, not on the hub. Slice D
  moves its door out of the admin chunk into the router (`window.mcViews!.users(section, window.mcKit)`
  behind `isMember()`).
- **Contextual in-page admin tools (D10)** — the fingerprint drawer (`client/admin-core.ts`), the topic
  `⋯` corner (`client/admin-core.ts` / `client/board.ts`), and the profile admin form
  (`openAdminProfileForm` in `client/admin.ts`) — stay classic because they sit outside `admin.html`
  (and `admin-core.ts` rides eager `comments.js`). They do NOT use `adm-*` primitives, but they ARE
  bound by three rules of this system: **copy rules (§9)**, **confirm policy (§7)**, and **feedback
  (§8: write the result or error into the tool's own line — never swallow a failure)**. On another
  member's profile, `app/views/profile.ts` reserves one `div.profile-admin` slot as the last child of
  the card when `kit.isAdmin()` and calls `kit.annotateProfileMeta(hash, slot)` then
  `kit.adminProfileEditor(slot, hash, profile)`.

## 5. The closed primitive set (12 primitives)

All live in `app/views/admin_kit.ts`, all classes `adm-*`. **Closed means closed**: a screen composes
these 12 primitives and nothing else; a thing they cannot express is a change to the kit (§12, §15),
not a local workaround.

1. **`adminPage(kit, screen, body, state)`** — the anatomy of §2 and the ONE gate: wait →
   `skelTpl('short')`; not an admin (or the server's `"No."`) →
   `<p class="adm-empty">This page is for admins</p>`. Sets `document.title`; injects `ADMIN_CSS` once.
2. **`card({title, help?, kind, body, savebar?})`**, `kind` ∈ `settings|actions|read|danger` →
   `<section class="adm-card" data-kind><header class="adm-card-head"><h2 class="adm-card-title"/>
   [<p class="adm-card-help"/>][<p class="adm-card-commit">Applies at once</p>]</header>
   <div class="adm-card-body"/>[<footer class="adm-savebar">]</section>`.
   One card = one concern, ≤ ~8 rows. Headings below the page title are only card titles (`<h2>`).
   `actions` and `danger` cards always render `<p class="adm-card-commit">Applies at once</p>` and no
   save bar; `settings` cards always render the save bar and no commit line; `read` cards render
   neither.
3. **Setting rows (D3)** — exactly four controls and one read-only row, **one unified row DOM**:
   ```html
   <div class="adm-row" data-control="switch|number|select|text|fact">
     <label class="adm-row-main" for="{id}">
       <span class="adm-row-label">{label}</span>
       <span class="adm-row-help" id="{id}-help">{one line}</span>
     </label>
     <div class="adm-row-ctl">{control id="{id}" aria-describedby="{id}-help"}</div>
     <details class="adm-row-more"><summary>More</summary><p>…</p></details>   <!-- optional, OUTSIDE label -->
     <p class="adm-row-error" id="{id}-err" role="alert" hidden></p>
   </div>
   ```
   Grid areas `"main ctl" "more more" "err err"` (at ≤600px non-switch stacks `"main" "ctl" "more"
   "err"`). Native `<label for>` semantics give the hit area: tapping the label or help toggles a
   switch or focuses an input, while `More` sits OUTSIDE the label so tapping it never toggles a
   control.
   - `switchRow` — `<input type="checkbox" role="switch" class="adm-switch" id="{id}">`, row ≥ 44px,
     drawn like the member `.mc-set-switch`. Optional `confirmOff: '…'`.
   - `numberRow` — `<input type="number" inputmode="numeric">` + `<span class="adm-unit">MB</span>`.
     **Ranges and clamps come from the PureScript kernel via `app/core.ts` (`window.mcCore`)** (D9:
     `mediaClampKindBytes`, `mediaClampAudioSeconds`, `mediaClampCapBytes`, `callIdleClampSecs`,
     turn-guard pct, prune days, merecat cap…) — never hard-coded TS literals; if the kernel has a
     clamp the membrane does not yet export, add the `app/core.ts` export. Out of range → row error
     and Save refuses. **Units live in the suffix, never in the label.**
     Supports `inherit: { from: () => number }` for the 12 override keys (`overrideKeys` in
     `comments-worker/src/routes/admin.ts`): blank = inherit, placeholder `"Inherits 25"`, saving blank
     sends `''` (the worker DELETEs the override row).
   - `selectRow` — `<select>` wrapped by `window.mcSelectSheet` (built once per control key and cached
     on the card controller — §12 D7).
   - `textRow` — `text|email|url|textarea`, optional `validate(v) → message` (alerts use
     `mcCore.opsIsEmailAddress`), and optional `draft?: boolean` (`draft: false` mandatory on
     credential-like webhook URLs — §6).
   - `factRow` — `<span class="adm-row-main">` (nothing to label) + `<output class="adm-fact">` in
     `.adm-row-ctl`, e.g. `"Storage used · 1.2 GB of 2 GB"`. Replaces disabled-checkbox-with-excuse
     (`"AI screening · Not possible: end-to-end encrypted"`).
   - Multi-choice ("allowed kinds") is several switch rows. No other control exists.
   - **Each row binds `{key, read(stored) → shown, write(shown) → stored}`**, keeping unit maths and
     kernel polarity (`wallEnabledFrom`, `merecatSwitchOnFrom`, `commentsPageEnabled`,
     `turnstileSkipFrom`) in one place beside its label. Dirty keys save byte-identically to today's
     wire representation.
4. **`item({title, href?, meta, body?, pill?, verb?, menu?})`** — list/table row:
   `<div class="adm-item"><div class="adm-item-main"><a class="adm-item-title"/><p class="adm-item-meta"/>
   [<div class="adm-item-body"/>]</div><div class="adm-item-acts">[pill][<button class="btn adm-btn">
   Verb</button>][⋯]</div>[<div class="adm-item-more"/>]</div>`.
   **At most ONE visible verb**; every other act goes in the `⋯`, which IS
   `kit.postMenu({items, hold: row})` — the site's one press-and-hold surface (`⋯` click, long-press,
   right-click; `client/surface.ts`), built once per row key, cached on the card controller, and armed
   via one flag-guarded `ref()` (D7: never inside `render()`). Menu items are
   `<button class="adm-menu-item">Verb</button>` (`.danger` for destructive). A row with one act shows
   only that verb. `"Author details"` expands `kit.annotateProfileMeta` into `.adm-item-more`. Lists
   page by **"Show 20 more"** — never a nested scroll box.
5. **`addForm({fields, verb, picker?: 'member'})`** — top of a list card, `<form class="adm-add">`;
   1–3 `textRow` specs; member picker = `kit.attachAuthorPicker`. Enter submits. Result goes to the
   card's status line.
6. **`pill(tone, text)`** → `<span class="adm-pill" data-tone="ok|warn|bad|off">text</span>`. Words
   only, never a glyph.
7. **States, card-scoped** (one failed endpoint never blanks a screen): loading = `skelTpl('short')`
   only (**no `"Loading…"` text anywhere** — the owner prefers spinners); `empty(text)` →
   `<p class="adm-empty">`; `failed(text, retry)` →
   `<p class="adm-error" role="alert">{text} <button class="btn adm-btn">Try again</button></p>`.
8. **`dangerZone(items)`** — one `card({kind:'danger', title:'Danger zone'})`, LAST on the screen,
   never inside a settings card. Item = title · one-sentence consequence · `btn adm-btn-danger` verb ·
   its own status line; runs only via `act({danger:true, confirm})`. An item that reads a setting uses
   the **SAVED** value, says so in its sentence, and is disabled while the card holding that setting is
   dirty (this kills `"save first if you changed it"`).
9. **`button({verb, tone, onPress})`**, `tone` ∈ `primary|quiet|danger`, and
   **`act({verb, run, confirm?, danger?})`** — the only button and the only `appConfirm` caller. While
   running: disabled + `aria-busy`; result goes to the owning card's status line.
10. **`adminRead(kit, path, body, api?)`** (`fetchRetry` `[1000, 3000]`) and **`adminWrite(kit, path,
    body, api?)`** (one attempt) → `{ok, data, error}` with the standard sentences; `api` ∈
    `comments|merecat`. Every successful `adminWrite` calls `kit.stampFresh?.()` automatically so
    cached reads bust without per-screen boilerplate. **Screens never call `fetch`.**
11. **`meterRow`** — the Usage bars; band → pill tone. The report kind's one chart-ish primitive.
12. **`transcript(msgs)` (D6)** — the `observe` kind's conversation view (Conversation N), so
    `app/views/admin.ts` needs no `kit.el` or raw DOM assembly.

## 6. The save model — per-card Save with dirty tracking and session drafts

One model for every setting. A `SettingsCard` (a Lit `ReactiveController` in `admin_kit.ts`) tracks the
card's dirty keys.

- **Always-visible save bar (D4)**:
  - **Clean**: `<footer class="adm-savebar">` shows the last status (or `"No unsaved changes"`) and a
    disabled **Save** button.
  - **Dirty**: shows `"N unsaved changes"` · **Discard** · **Save** (primary), `position: sticky;
    bottom: calc(var(--mc-tabbar-h, 0px) + env(safe-area-inset-bottom) + .5rem)`, and **static under
    `html.mc-kb-open`** (the keyboard shackle wins; inputs get `scroll-margin-bottom`).
- **Partial writes only**: Save sends ONLY the card's dirty keys through `save(set)`
  (`POST /admin/settings {set}`, or merecat `/config`) — the door already takes partial sets. Never
  submit an untouched key.
- **Site-wide-off confirm**: a Save that turns a `confirmOff` switch off (social, merecat, media,
  calls) asks one `appConfirm` first.
- **Dirty drafts survive navigation (D5)** — the composer's draft precedent, with no shell hook and no
  `beforeunload`:
  - `SettingsCard` writes dirty values to
    `sessionStorage['mc-adm-draft:' + tag8 + ':' + screen + ':' + card]` as `{values, base}` (`tag8` =
    first 8 hex of `kit.state.myHash`, so another identity in the same tab never restores them).
  - Survives soft navigation, back gestures, tab hops, and page reloads. Because `sessionStorage` dies
    with the tab or a closed/killed PWA, drafts do NOT survive a killed app — that is an acceptable
    failure mode because nothing is ever saved by accident.
  - **Credential rows opt out (`draft: false`)**: Discord and alert webhook URL rows MUST set
    `draft: false` so webhook URLs (which act as bearer credentials) never sit in `sessionStorage`.
  - On mount: any drafted key whose `base[k]` still equals the server value is restored and the save
    bar opens dirty with `"N unsaved changes restored"` · Discard · Save. Any key changed elsewhere
    meanwhile is dropped and named (`"1 change dropped: changed by another admin"`). Cleared on Save
    success or Discard.
- **Nothing saves on change, blur or Enter-in-a-number-field.** No autosave notes that accumulate.

Why not instant-apply: four control types would need four commit rules (switch on change, number on
blur, text on Enter…) — that IS the current confusion; site-wide kill switches would flip on a stray
tap; values reach readers about five minutes later, so the commit must be a deliberate moment; and
Discord and merecat already saved per section. Why not one page-wide Save: a 70-key form with its
result at the foot of a 6,000px page is the complaint itself.

**Actions and danger cards ACT AT ONCE** — no save bar; they carry `"Applies at once"` in their head.

## 7. The confirm policy — one table, enforced in `act`

| when | rule |
|---|---|
| **always** | irreversible acts (delete post/topic/member, purge, prune, remove a subscription); granting or removing admin (self included → clear `mc-admin`, then `go('community.html')`); a Save turning a site-wide surface off; a persona replaced by < 200 characters |
| **on only** | restricting a person: ban an IP, shadow ban, lock |
| **never** | lifting a restriction, approve, dismiss, pin, read-only views, test alert, back up now, refresh |

Every confirm goes through `appConfirm` (→ `window.mcConfirm`, the overlay's three layers). Never the
native `confirm()`, never a second overlay. `act` throws on `danger: true` without `confirm:`.

## 8. The feedback model — inline, card-scoped

`<p class="adm-status" role="status" aria-live="polite">` in the save bar, the actions card's foot, or
the danger item. **No toasts, no `title=` tooltips, no `alert()`, no silent `.catch(() => {})` (except
the hub pill reads in §4), no `location.reload()` in a screen.** A row act updates or removes the row
AND says so (`"Approved"`, `"Unbanned 203.0.113.7"`). Failures: `"Could not {verb}: {server error}"` or
`"Could not {verb} — check your connection"`. Edge-propagated keys: `"Saved — live for every reader
within about five minutes"`. The status line replaces itself; it never accumulates.

## 9. Copy rules

- **Sentence case** everywhere. Brand `merecat` stays lowercase; proper nouns Discord, Cloudflare,
  Turnstile, IP, DM keep theirs.
- **Buttons and menu items are verbs**: `"Save"`, `"Add admin"`, `"Unban"`, `"Lift"`, `"Approve"`,
  `"Dismiss"`, `"Delete topic"`, `"Purge forum media"`, `"Back up now"`, `"Send test alert"`.
- **Never** a parenthesized link action (`(toggle-locked)`, `(author ▾)`), a `toggle-x` word, an
  `"(admin)"` suffix, a `"user-fingerprint"` label, ALL CAPS emphasis (EVERY, ALL, STALE, OVER, FAILED
  → a pill or plain word), an emoji or glyph label (✓ ⚠ 🎙 🐈 ▾), or an exclamation mark.
- Titles ≤ 4 words; labels ≤ 6 words; **help = one line ≤ 120 chars** (the rest goes in `"More"`);
  purpose ≤ 140 chars.
- **No trailing period** on titles, labels, buttons, pills or status lines.
- Numbers use `tabular-nums`; bytes via `fmtBytes`; times via `fmtDateTime` or the kit's one `ago()`.
  Errors read `"Could not …"` — the site's voice.

## 10. Visual tokens (`ADMIN_CSS`)

Theme variables only (zero hex colours, so dark mode is free); a 4px grid in rem. Card padding 1rem
phone / 1.25rem desktop, card gap 1rem / 1.5rem; rows ≥ 44px with hairline separators; card radius
`var(--radius-lg)`, controls `var(--radius)`. Type: page title 1.5rem/500, card title 1.05rem/600, help
.875rem `var(--faint)`. **Accent `var(--maroon)` only on the primary button, a switch that is on, the
focus ring and danger.** Pills via `color-mix`: ok `var(--grade-y)`, warn `var(--brown)`, bad
`var(--maroon)`, off `var(--faint)`. Transitions: color, background, transform at 150ms, nothing else.
Zero `!important`.

## 11. 390px — nothing scrolls sideways

CLAUDE.md's phone law applies in full. Rows are a two-column grid (`"main ctl" "more more" "err err"`)
above 600px; at ≤ 600px number, select and text controls stack under the label (`"main" "ctl" "more"
"err"`) at 100% width while the switch stays right. Every flex row wraps or its children carry
`min-width: 0`; `overflow-wrap: anywhere` on titles, meta, URLs, IPs and code; **no fixed widths and no
inline `style.width`**; item acts wrap under the text; one column of cards; the save bar switches to
static under `html.mc-kb-open` so it never covers a focused field. The crumb is hidden at ≤ 600px,
which is why `adm-title` stays visible. Sweep: `webtest/test_admin_ui.py` (every hub screen at 390×844
and 1280) and `webtest/test_hscroll.py`.

## 12. Where it lives, and what it may not do

Direction: **Lit, in the lazy admin chunk of `app.js`** — P2 of the port plan already commits the admin
consoles to Lit; the hub, Usage and merecat questions are already Lit, so one renderer means one
primitive implementation; templates are greppable, so "primitives only" is mechanically checkable; and
`comments.js` and `style.css` only shrink.

| file | role |
|---|---|
| `app/views/admin_registry.ts` | `CATEGORIES`, `SCREENS`, `KINDS`, `LEGACY_DOORS` — pure data, zero imports |
| `app/views/admin_kit.ts` | the 12 primitives, `AdminKit` type (no `any`), `SettingsCard` (with `sessionStorage` drafts), `adminRead`/`adminWrite`, `ADMIN_CSS` + `ensureAdminCss`, the gate, `adminPage`, `mountAdmin` dispatcher |
| `app/views/admin.ts` | `window.mcViews.admin = mountAdmin`; hub, Usage, merecat questions and Conversation N; statically imports the five screen modules |
| `app/views/admin_{people,moderation,settings,ops,merecat}.ts` | one module per concern; each defines its `mc-adm-*` elements |
| `client/admin.ts` | doors only: `adminScreen(id, legacyX)`; `adminKit()` = `mcKit` + classic helpers built in the lazy chunk (`comments.js` grows 0 bytes); `openAdminProfileForm` stays |
| `client/merecat.ts` | doors only: calls `mcViews.admin` with `window.mcKit` (a lazy module may not bind another lazy module's export) |
| `client/admin-core.ts` | EAGER (rides `comments.js`): fingerprint drawer, topic `⋯` corner (`topicAdminItems`), profile editor hook — copy, confirm and feedback rules only, never new weight |

- **CSS**: one `ADMIN_CSS` string in `admin_kit.ts`, injected once as `<style id="mc-admin-css">`
  (`textContent`, not an HTML sink). `styles/main.css` styles no `adm-*` — an injected block that
  disagrees with the stylesheet wins silently. Old `.admin-danger*`, `.admin-set-rule`, `.mc-usage-*`
  and `dm-styles.ts`'s `.admin-set-row` / `.admin-health-*` are deleted when their last user goes.
- **Classic widgets inside Lit (D7)**: `postMenu` and `mcSelectSheet` are built ONCE per row/control
  key, cached in a `Map` on the card controller, rendered as `${node}`, and `postMenu`'s hold is armed
  via one flag-guarded `ref()` — never inside `render()` (re-renders must never pile listeners). No
  new overlay: `⋯` is `postMenu` → `openActs`, confirms are `appConfirm`, selects are `mcSelectSheet`,
  extra help is `<details>`.
- **Laws held**: `tests/js/client_modules.test.ts` (module wiring), `tests/js/any_ratchet.test.ts`
  (zero new `any`; the baseline only falls), `tests/js/no_html_sinks.test.ts` (Lit templates and
  `textContent`, no `innerHTML`), `lazy_mount` (the shell's stub holds the key), `READ_LIMIT` (no
  poller).
- **Dispatcher fallback (D2)**: `mountAdmin` checks `if (!customElements.get(screen.tag)) return
  legacy()`. Legacy renders straight into the section (never inside `.adm`), letting parallel slices
  land without editing `client/admin.ts`.
- **Ratchet ownership (D1)**: `any_ratchet.test.ts` checks exact equality and `bundle_budget.test.ts`
  fails >5% under ceiling. **Every slice rebases on `main`, runs both tests, and records the numbers
  they name in its own commit** (never raising a ceiling; a merge conflict on either JSON file means
  rebase and recount).
- **Kit changes go first and alone.** A feature slice never edits `admin_kit.ts` or `admin_registry.ts`;
  a needed primitive change lands in its own small pull request first.

## 13. The migration — slices, in order

- **S0 Foundation** (lands first): `admin_registry.ts` (with `LEGACY_DOORS`), `admin_kit.ts` (all 12
  primitives, `SettingsCard` drafts, `mountAdmin`, `ADMIN_CSS`), five empty `admin_*.ts` modules,
  `admin.ts` (hub with `customElements.get` filter + two post-paint pills, Usage, merecat questions,
  Conversation N via `transcript`), `app/shell.ts` (`LAZY_VIEWS` consolidated onto `'admin'`),
  `app/appchrome.ts` (`"Administration"` door label), `client/admin.ts` (`adminKit()` + doors, keeping
  `?settings=1` legacy), `client/merecat.ts` (door lines only), `client/admin-core.ts`
  (`topicAdminItems` split), `tests/js/admin_ui.test.ts`, `webtest/test_admin_ui.py` (proving one
  `selectRow`, one `⋯` `postMenu`, and the hub filter before A/B start), `webtest/test_admin_reads.py`.
- **In parallel after S0** (strictly disjoint files):
  - **S-A People and moderation**: `admin_people.ts`, `admin_moderation.ts`, copy/confirm/feedback
    updates in `client/admin-core.ts` and `client/board.ts`.
  - **S-B Platform**: `admin_settings.ts` (Features, Comments sections, Media and storage, Messages
    and calls; kernel clamps via `app/core.ts` and `inherit` mode for the 12 override keys).
  - **S-C Operations**: `admin_ops.ts` (Health, Alerts with `draft: false` on webhook URLs, Discord
    with `draft: false` on webhook URLs), `tests/js/alerts_panel.test.ts` retargeted.
  - **S-E merecat**: `admin_merecat.ts` (master switch + dials + instructions, per-card Save),
    `tests/js/merecat_on.test.ts` and `tests/worker/merecat.test.ts` retargeted.
- **S-D Cleanup** (after A, B, C, E merge): delete legacy bodies from `client/admin.ts` and
  `client/merecat.ts`, delete `mountAdmin` fallback and `LEGACY_DOORS` / webtest legacy skip, turn
  `?settings=1` into `go('admin.html', true)`, move `?users=1` door out of the admin chunk into the
  router (D11), delete dead CSS in `styles/main.css` and `dm-styles.ts`, polish `openAdminProfileForm`
  copy, empty `PAREN_LEGACY`, update `CODEBASE.md` rows and record the final ratchets.

## 14. Enforcement — rules a test holds

`tests/js/admin_ui.test.ts` (hermetic) sweeps seven invariants:

1. **Registry** — ids and hrefs unique; `cat` ∈ `CATEGORIES`; `kind` ∈ `KINDS`; titles sentence case
   (allowlist merecat, Discord, Cloudflare, Turnstile, IP, DM) and ≤ 4 words; purpose 20–140 chars, no
   trailing period, no `!`.
2. **Doors ↔ registry** — every `adminScreen('<id>'` in `client/admin.ts` and
   `mcViews!.admin(section, …, '<id>'` in `client/merecat.ts` names a registry id; every id has a door;
   every admin tag in the router reaches one.
3. **Screen files** (`app/views/admin.ts` + `app/views/admin_*.ts`, minus `admin_kit.ts` and
   `admin_registry.ts`) refuse: `<input`, `<select`, `<textarea`, `<button`, `<style`, ` style=`,
   `createElement(`, `.el(`, `@change=`, `@input=` (no instant-apply wiring), `class=${`, `classMap`,
   `styleMap` (dynamic state goes in `data-*`), `crumbTpl(`, `document.title`, `fetch(`, `appConfirm(`,
   `mcToast`, `.title =`, `location.reload`, an empty catch; every static `class="…"` token starts
   `adm-`.
4. **Copy** — over string literals and template text in the admin files (and `admin-core.ts` /
   `board.ts` moderation lines once out of `PAREN_LEGACY`): no `(word)` action literal or `toggle-`; no
   emoji or ✓ ⚠ ▾; no ALL-CAPS word of 3+ letters outside `{IP, IPv4, IPv6, DM, DMs, AI, TURN, URL,
   UTC, GB, MB, KB, API, ID}`; no trailing `!`.
5. **Danger** — every object literal with `danger: true` carries `confirm:`.
6. **CSS and commit cues** — `styles/main.css` has no `.adm-` selector; `ADMIN_CSS` has no hex colour
   and no `!important`, has the `max-width: 600px` block and the `html.mc-kb-open .adm-savebar` rule;
   kit-level unit check of `card()` asserts `.adm-card-commit` text equals `"Applies at once"` exactly
   where no save bar renders.
7. **Transition & hub filtering** — the hub filters registry screens by `customElements.get`, and every
   `replacedBy` id in `LEGACY_DOORS` exists in `SCREENS`.

`webtest/test_admin_ui.py` (prod, as owner, 390×844 and 1280, read-only, nightly): every hub link whose
screen renders inside `.adm` (skipping legacy screens until S-D) asserts `.adm-title` equals its
registry title (never `document.title`), `scrollWidth <= innerWidth`, no `.trust-toggle`,
`.board-topic` or `.key-box` inside `.adm` (explicitly allowing `comment-menu-wrap`, `comment-menu`,
`comment-menu-pop`, and the select sheet's classes), and every input, select and textarea in `.adm` has
a label.

## 15. Checklists an agent follows, step by step

### Add a setting to an existing screen

1. **Pick the row control**: on/off → `switchRow`; quantity → `numberRow` (unit in the suffix); fixed
   choice → `selectRow`; string → `textRow`; read-only value → `factRow`. If none fits, re-read §5.3;
   if you truly need a new control, change the kit first (§12).
2. **Keep shared meaning in the kernel**: polarities, clamps (`numberRow` range/clamp), validators and
   defaults live in `purescript/src/Domain/*` and cross through `app/core.ts` (`window.mcCore`), never
   hard-coded in the row. A comments-sections-style switch ships CLOSED and opens only on `'1'`.
3. **Teach the worker**: add the key to `/admin/settings`' allow-list and validator, its read and
   default, `comments-worker/API.md` §8 shape, and a worker test run against SQLite. Any new state store
   joins `runBackup()`'s mirror; any new route is documented by calling it.
4. **Add the row** to the card that owns the concern (≤ ~8 rows; start a new card rather than a ninth
   row). Bind `{key, read, write}` (and `inherit` if it is an override key; `draft: false` if it holds a
   webhook URL or secret). Label ≤ 6 words, sentence case, no period; help one line ≤ 120 chars; extra
   detail in `"More"`.
5. **Set `confirmOff`** if turning the switch off removes a site-wide surface from readers.
6. **Write nothing outside the card's `save(set)`.** No `fetch`, no `@change`/`@input` handler, no
   reload.
7. **If a danger or test action depends on the value**, it reads the SAVED value and is disabled while
   the governing settings card is dirty.
8. **Update tests and ratchets**: worker test, any screen grep (`alerts_panel` / `merecat_on`),
   `any_ratchet` and `bundle_budget` if moved; run them and ship.
9. **Update docs in the same change**: this file if a rule moved; a dated log passage for a decision.

### Add a screen

1. **Name its kind** (§3) and **group** (§4). A screen that mixes incompatible templates is two screens.
2. **Add the registry entry** — `{id, cat, title ≤ 4 words, purpose 20–140 chars no period, kind, href,
   tag}` — in `app/views/admin_registry.ts` (kit PR first).
3. **Write `mc-adm-<id>` in the right `app/views/admin_*.ts` module**: a Lit element returning its body
   through `adminPage(kit, screen, body, state)`. Cards in the kind's order; rows, items, pills, states
   and transcript from `admin_kit.ts` only; dynamic state in `data-*` attributes (no `class=${`). Reads
   via `adminRead`, writes via `adminWrite`, acts via `act`.
4. **Add the door**: `adminScreen('<id>', …)` in `client/admin.ts` (or the merecat door), preferring
   `?settings=<value>` over a new kernel route tag unless a distinct route is required.
5. **Gate and privacy**: the worker answers non-admins as `"No."`; any merecat surface checks the master
   switch first (`merecat_switch.test`); the back room stays nonexistence to non-admins.
6. **Check budgets and ratchets**: `make psbuild && make css && make bundle` (twice for determinism),
   then `tests/js/bundle_budget.test.ts` (`comments.js` and `style.css` must not grow), `any_ratchet`,
   `client_modules`, `no_html_sinks`, `lazy_mount`, and `admin_ui.test.ts`. Record any lowered ratchet
   in the same commit (D1).
7. **Check 390px and 1280px**: run `webtest/test_admin_ui.py` and `webtest/test_hscroll.py`.
8. **Update docs in the same change**: the hub table in §4, `CODEBASE.md` admin rows, dated log passage.

### Add a row action to a list

At most one visible verb; every other act goes into `⋯` (`kit.postMenu`). Pick its confirm row from §7
and run through `act`. On success, update or remove the row AND write what happened into the card's
status line; on failure write `"Could not {verb}: {why}"`. `adminWrite` calls `stampFresh()` for you;
a new worker write route still brings its `ROUTE_HINTS` entry and `API.md` shape.

### Add or change a primitive

Edit `admin_kit.ts` (and `admin_registry.ts` for data) in its own small pull request FIRST: update the
DOM contract and class under `adm-`, add `ADMIN_CSS` rules (tokens only, zero hex/`!important`, the
`max-width: 600px` case, and the keyboard case if relevant), update `tests/js/admin_ui.test.ts`, and
update §5 of this file. Only then may a screen use it.

## 16. What the old screens did — and what replaces it

| old habit (the inventory) | now |
|---|---|
| four names for the area; "Administrative options" | one: Administration |
| a flat list of nine doors, no live status | five groups from the registry, two post-paint pills (`"N held"`, Health verdict) |
| classic `el()` for every screen that writes, Lit for reads only | Lit, one closed 12-primitive kit |
| `checkRow`: a bare text node beside a checkbox, words do not toggle | unified `<label class="adm-row-main">` row grid, `More` outside the label |
| per-control instant fetch, autosave notes, reload, one page-bottom status | per-card Save with `sessionStorage` drafts; actions cards say `"Applies at once"`; inline card status |
| `(toggle-locked)`, `(author ▾)`, `"user-fingerprint"`, `"(admin)"` | verbs in the `⋯` menu: `"Lock"`, `"Author details"`, `"Moderation"` |
| native `confirm()`, `appConfirm` or nothing, by author's mood | one confirm policy table, one `act` caller |
| ≥ 9 loading texts, spinners and `"Loading…"` | `skelTpl('short')` spinner only |
| `.comments-status`, `.form-status`, bare `textContent`, `board-cat-desc` | `adm-empty`, `adm-error`, `adm-status` |
| three runtime `<style>` blocks, inline `style.width`, hard-coded hex | one `ADMIN_CSS`, theme variables only |
| two nested scroll boxes in the audit | `"Show 20 more"` |
| a 70-key settings page, 6,000px tall, no anchors | Features / Comments sections / Media and storage / Messages and calls / Health / Alerts |
| hard-coded min/max literals; override keys unclear | kernel clamps via `app/core.ts`; `numberRow` `inherit` mode |
