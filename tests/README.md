# tests/ — the unit suite

Fast, hermetic unit tests. No browser, no network. `make tests` runs the whole
thing; it is the Layer-1 suite in the project's testing story (see the **Testing
policy** section in `CLAUDE.md`).

## Why these tests exist

Tests here are meant to **clarify what the code does** for someone reading the
repo, and to **guard the rules that would break silently**. They read like a
rulebook for the app's logic. This is deliberately **not** a coverage-chasing
suite — there is no 99% target, and there is no test for a trivial getter. If a
piece of logic is worth a human understanding, and getting it wrong would break
something, it belongs here. If not, it doesn't.

The center of gravity is the **PureScript `Domain` layer**: those modules already
distil the app's rules (rank ladder, permission matrix, FTS injection safety,
route priority, scripture parsing, validation caps), so a test over each one
reads as that rule's spec.

## The three test layers (where a new test goes)

| Layer | Location | What it is | Speed |
|---|---|---|---|
| **1 — unit** | `tests/` (this dir) | pure functions, hermetic, `make tests` | ms |
| **2 — integration / render** | `webtest/` | headless Chromium, real DOM/soft-nav parity, mostly vs prod | slow |

A pure function (validation, permissions, parsing, math, a state transition, a
formatting rule) → Layer 1, here. Something that only shows up when client JS
runs in a real browser (anchor jumps, board/DM rendering, scroll-to-comment) →
Layer 2, `webtest/`.

## Layout (one file per concern)

```
tests/
  _support/ps.ts      shared Maybe/Either erasure readers for the compiled PS output
  _support/client.ts  the browser client's sources for the source-rule tests (the root and the
                       thirteen feature modules of client/ — the DM family is six since 2026-09-16 —
                       as one text, one at a time, or the DM family alone (clientDm))
  _support/any_baseline.json  the two `any` counts the ratchet holds (see js/any_ratchet): the client's, and the workers' zero
  _support/worker.ts  the worker, RUN: loadWorker() (index.ts in plain Node behind one resolve hook), freshDb()
                       (every migration on node:sqlite), d1() (the D1-shaped shim), makeEnv() (limiters that allow,
                       R2 buckets that record, an EMAIL spy that records into env.emails or refuses on demand,
                       an optional hub spy, Workers AI that throws), netSpy() (a fetch that
                       throws and records), identity()/establish()/publishKey(), call()/client() through
                       default.fetch, resetCaches()
  _support/worker_src.ts  the worker's sources for the source-rule locks: routesSource() (routes/*.ts + index.ts),
                       libSource(), workerSource(), handlerBody(name) — bounded by the next top-level declaration
  _support/routes.json the ROUTES table's committed snapshot (worker/routes)
  _support/sweep.ts   the leak sweep (2026-09-17): every road as anon/member/outsider/admin against a fresh ledger
                       seeded with SENTINELS — every non-public env string, every private column, each with the
                       readers allowed to see it — plus ROUTE_HINTS (the bodies a success path needs), the
                       workers.dev doors (anonymous, admin, and as the GitHub job each admits), /@handle, the
                       upgrades and the four crons; runSweep({ only, wrap })
  _support/github_oidc.ts  a stand-in GitHub OIDC issuer: its own RSA key, the key set it serves at GitHub's URL,
                       the claims a merecat.yml / ops-watch.yml job is given, signed (worker/pipeline, the sweep)
  _support/env_flow.ts  the env-flow law as a function: the env reaches only a parameter named env (worker/env_leak)
  _support/shapes.ts  an answer read into key paths and types; the snapshot and its diff (worker/response_shapes)
  _support/response_shapes.json  every route's committed answer shape — `node scripts/response_shapes.ts --write`,
                       from the sweep; also read by webtest/test_public_shapes.py every night
  _support/hub_runtime.ts  the Workers runtime a Durable Object touches, in Node: FakeSocket, fakeCtx, the 101 Response
  purescript/          one file per Domain module — the rulebook
  js/                  the app/ layer: core (the membrane), store (cache), api (the SDK),
                       the build ↔ kernel parity of the commentable pages, the DM press-and-hold
                       surface's laws (the overlay's three layers, the reply envelope round trip),
                       the classic client's module wiring (client_modules: every binding
                       filled and provided, no var initializer before bind, shared state on B only,
                       and — since the lazy chunks — nothing eager binds a lazy module's export),
                       the conversation's chat-app basics (dm_chat_basics: the jump button, the
                       unread line, seen only when reached, typing in the header, foot and inbox),
                       the bottom bar's own laws (tabbar: six equal slots that may shrink, no
                       raised hero, the Inbox badge spoken in the tab's label), and the shared
                       press-and-hold surface (surface: one overlay root, both post renderers arm
                       the hold with the reaction, the acts go home on close, the nearest armed
                       node, the kernel before the wire, the phone selection rule), and the profile
                       picture's pop-out (profile_avatar: the theater takes a URL, the avatar is a button),
                       the keyboard shackle (keyboard: the shell's net over every field, the lifts), and the
                       answerable ring, the recorded miss and the haptics (calls: the wake, the report, the
                       service worker's ring, the thread's line, the one haptic engine), and the badges
                       (badges: the shell owns the refresh, the classic defers, reading marks read),
                       the bundles' budget (bundle_budget: comments.js, app.js and style.css under their ceilings,
                       a ceiling that only comes down),
                       the Lérins Press shelves (press_shelves: a book in a second part by `alsoIn`, once per part
                       and counted once, its number only on its own shelf; a part's own line and words),
                       the Alerts section and the Health card of Platform settings (alerts_panel: the four
                       keys the panel saves are the door's, the address rule shared through the membrane,
                       the card reads the one health object and Back up now presses the documented door),
                       and the `any` ratchet (any_ratchet: counted exactly — the word minus what
                       survives type stripping — the workers held at zero with no .js, the client
                       at _support/any_baseline.json, a number that only ever falls)
  worker/              the security-critical worker helpers (IP/ban keys, back-room privacy,
                       the usage monitor's maths, the librarian's config chain and its AI budget guard,
                       the comments switches and the journal sweep's SQL on real migrations,
                       the DM reaction ledger — 0012's backfill and the handler's kernel gate —
                       and the last-seen stamp — 0013, the hub as its one writer; the unread
                       count and the thread's pre-open unread query RUN on the ledger, the hub's
                       typing gate, and the tab badge's summed count over the ledger (dm_unread);
                       the reactions ledger — 0014's backfill, the bell's SQL run on the ledger,
                       the handlers' visibility rules and the list's joins (reactions); no DM
                       handler ever screens (dm_privacy); the pending-call store, the miss recorded once on
                       the ledger, the pending read and the end's rules (call); the read-marks every door
                       makes, on the ledger (notif_read); every delete and expiry road purging its media, and
                       delete-user's feed sweep on the ledger (media_hygiene);
                       the hourly DM sweep in bounded slices, a backlog drained run by run with its
                       media released and the ledger whole after every slice, and the time budget (dm_sweep);
                       the route table held to its snapshot and every entry dispatched through the loaded worker (routes);
                       the worker's voice — the settings door's address/webhook validators, the test door sending
                       through exactly the channels the settings open and reporting each refusal (alerts);
                       the member directory hiding the test and probe identities (hidden_hashes: the secret's
                       and the var's lists joined, whole hashes only, run through the door);
                       the one preamble and its options (gates: gated/adminGated/readLimited, and the
                       pipeline's pipelineGated — each refusal with the text the option names, an optional
                       key hashing to the empty identity as before, the block gate only when asked);
                       the TURN guard RUN (turn_guard: the relay off at the line with the owner told and
                       /call/turn at once STUN-only, back on only in a later month and only if the guard
                       threw it, an admin's hand forgotten not overruled, no meter no trip, both chains,
                       the settings door's default-on coercion);
                       the pipeline's doors keyless (pipeline: a GitHub job's OIDC token RUN through the
                       router — a forged key, a swapped payload, alg none, a refused bearer beside a good
                       key, every claim the policy reads, the key set's hour and its once-a-minute refetch;
                       the persona and dials only from the reviewed job, the ingest job's stamp, the ops
                       door's two callers, the retired static key opening nothing);
                       one road registering a member and the directory listing members only (directory:
                       a keyed read leaves the row and is spared, a nick, a live post or a published key
                       lists it, a bare row or a deleted post does not);
                       the retirement ledger's tripwire (retire: _support/retirements.json names every shim and
                       dead column with its due date — present until then, gone from then, or the suite is red);
                       the CSP report collector (csp_report: both browser shapes tallied by directive, blocked
                       origin and document path, a collector that never argues, the top hundred);
                       the backup — the dump replayed twice into a fresh SQLite and the same ledger both times,
                       runBackup's object, prune and record, the avatar mirror (backup); the cron chains, the
                       self-check and the health read RUN — a throwing step that stops nothing, once/quiet/recovered,
                       the scope rule, the report door (ops);
                       plus the db builder, calls, media, webpush, the
                       social switch, the Discord bridge)
  py/                  the Python build tooling: nav, the content pages' frontmatter, the converters,
                       slug parity, the docs/ source-vs-generated split and its orphans, the version
                       stamp, the boot splash, the baked partials, the librarian's sources and ingest
                       ledger (and its credential: the job's OIDC token, renewed, masked, no key in the body;
                       the persona and dials pushed apart, only what changed), the pipeline's workflows
                       (pipeline_workflows: no stored key, a token grant only on the jobs that call a door,
                       no pull request, the reviewer's environment and its separate queue; the pull-request
                       road — main's ruleset requiring three checks from GitHub Actions that report on every
                       PR, a PR's runs in their own group, the report running main's code with no secret and
                       hearing every workflow a change runs), what a worker is built from (ci_scope: both
                       workers' import graphs inside the scope's lists, the writings compared at both ends, a
                       site change shipping no worker, never old code over new), the pipeline's report on a
                       pull request (pr_report: the failed step's own log tail, a fence no backtick closes, no
                       mention written into an edit, one comment under GitHub's limit), the writings detector behind the comments switches, the corpus sources' manifest (sources_manifest: every body and
                       source under resources/ listed and untracked, every shard a published asset, a present
                       file matching its sha), the CSP's hashes (csp: the
                       ruleset carries exactly the two inline scripts' hashes from scripts/csp_hashes.py, names
                       the collector, admits wss: and blob:), the restore drill's
                       checker (backup_check: twice to the same counts, the FTS tail skipped where the
                       box's sqlite lacks FTS5, a non-idempotent dump named), the nightly run's summary
                       parser and its baseline comparison (webtest_nightly: a rise above the baseline or
                       a crash a re-run repeats is a regression, the admin-key shape is not; the kit is
                       main's, rebuilt whole in local/nightly-kit from real repositories in a temp dir — a
                       never-pulled checkout untouched, the keys linked and surviving the old tree, a failed
                       fetch or a stranger at the path told in the report), the webtest kit's
                       driver start (webtest_kit: a port a leftover driver holds passed over, a driver that
                       exited at start an error), API.md's parity with the
                       route table (api_parity: every mounted route named — abbreviations resolved — and every
                       named path mounted or documented as retired), the infrastructure log's index and rules
                       (infra_index: the committed index equals the generated one, lead-ins unique, every passage
                       under a section heading, prose wrapped at 100 columns), and CLAUDE.md's ceilings (claude_md: 280 lines, no
                       bullet over six, the next migration number derived, the pointer to the log); the js/ layer
                       also sweeps for HTML and code sinks (no_html_sinks: no innerHTML, outerHTML,
                       insertAdjacentHTML, document.write, eval or new Function in app/ or client/)
  css/                 the Tailwind build invariants (asserted on the committed docs/style.css)
```

## Frameworks (stdlib only — matches the repo's no-new-deps discipline)

- **TypeScript + PureScript**: Node's built-in runner, `node --test` +
  `node:assert/strict`. Every test and helper is a strict `.ts` file that Node runs
  by stripping its types (so only erasable syntax: no enums, no parameter
  properties, `import type` for a type), and `npm run tsc` (`make jscheck`) type-checks
  them under two projects: `tests/tsconfig.json` (the client, kernel and script tests,
  DOM lib) and `tests/worker/tsconfig.json` (the worker tests and their helpers,
  against `@cloudflare/workers-types`). A test hands the worker's branded `Env` a
  `makeEnv()` env through a cast to the function's own parameter type
  (`as unknown as Parameters<typeof f>[0]`). The PureScript tests import the compiled ESM from `purescript/output/`, so
  `make psbuild` must have run first (`make tests` / `make pstest` do it for you).
- **Python + CSS**: stdlib `unittest` (pytest is not installed). Each file is
  standalone-runnable and puts the source dir it targets on `sys.path`.
- **The worker, run (2026-09-16)**: `tests/_support/worker.ts` loads
  `comments-worker/src/index.ts` in plain Node and drives its handlers through
  `default.fetch` against a real SQLite behind a D1-shaped shim, every binding a
  request can touch stubbed or spying and the network a fetch that throws — a
  request that passes has provably touched nothing outside the ledger. Rules:
  import index.ts only through `loadWorker()` (dynamically — its Durable Object
  re-export needs the one resolve hook, and ESM links a static graph before any
  hook runs); `resetCaches()` in `beforeEach` (lib.ts caches app_settings for
  five minutes); an identity passes Turnstile once `establish()` gives it a
  `profiles` row. Lock source text (`worker_src.ts`) only for a law that IS
  textual — the privacy sweep, the Turnstile sweep, the one-fragment rule; prove
  a road by running it.
- **A test that asserts ABSENCE counts what it reached (2026-09-17)**: the
  first leak sweep passed while 114 of its 129 calls stopped at the origin
  gate. `worker/env_leak` holds per-identity reach floors and requires every
  route to answer SOME identity with success — a new route brings its
  `ROUTE_HINTS` entry (or its seed) in the same commit — and
  `worker/sweep_control` plants leaks (around the worker, never in it) to show
  each detector firing. Never sentinel a var the gates themselves read.

## Running

**`make tests` must be green before a merge**: CI's `check` job runs it on every pull
request, so the dev box does not (2026-11-04); run the one file you touched with
`node --test <file>`, and the whole suite before `make worker-deploy`. It's a standing gate: if a change turns a test red, fix
the code — or update the test in the same commit to document the new rule. Never
delete a test to make a red build green.

```sh
make tests          # everything (runs psbuild first)
make pstest         # just the PureScript slice (fast)

# one file at a time:
node --test tests/purescript/fts.test.ts
node --test tests/js/store.test.ts
python3 tests/py/test_nav.py
python3 tests/css/test_style_css.py
```

## Adding tests

When you add or change a rule (a validation, a permission, a state transition, a
parser, a piece of math), add or adjust its test **in the same change** — the
test is that rule's documentation. Prefer to put new domain logic in a PureScript
`Domain` module and test it under `tests/purescript/`. Don't add tests for
trivial or DOM/network-coupled code (that's Layer 2's job). Keep each test named
for the behavior it locks.
