# CI/CD — how work ships here

*The operating manual for the pipeline. Read this before deploying anything, changing
infrastructure, or touching a credential. `CLAUDE.md` carries the standing rules; this
document carries the procedure, the inventory, the exceptions and the traps. Keep it
current in the same change that alters a workflow, a secret, or a make target it names.*

Everything in this repository ships through GitHub Actions, and everything reaches `main`
through a pull request. There are eight workflows, three secrets (one Cloudflare account token,
one fine-grained GitHub PAT, one deploy key), three variables, three environments (two of them
gated) and one ruleset on `main`. Nothing else is needed, and — with the listed exceptions —
nothing else is allowed. **The source of truth is git and the build of record is CI.** A thing done by
hand that CI also does will be overwritten by the next run; a thing done by hand that CI
does not know about is drift, and the only cure for drift is to declare it (Terraform) or
build it (make) and ship it.

---

## 0. The golden path (what a normal change looks like)

```sh
# 1. edit sources — never the generated half of docs/ (see §7)
make tests           # the unit suite — CI's `check` job runs it on every PR; locally, run only the test you touched
make jscheck         # after ANY TypeScript edit (tsc over every project + psbuild)
make check           # link check over the built site (needs a local build; CI does it anyway)
git commit …         # on a branch, or in an agent worktree (scripts/agent_worktree.sh)
scripts/ship.sh      # push the branch, open the PR, arm auto-merge, wait for the merge
```

**`main` takes no direct push** (2026-10-09; the `main` ruleset in `terraform/github.tf`).
Every change is a pull request; it merges only when the three required checks pass — Build's
`build`, Workers' `check`, Terraform's `plan` — and **the merge is the deploy**. `scripts/ship.sh`
is the road: it pushes the checkout's commits to a branch (a detached agent worktree ships as
`agent/<worktree>`), opens the pull request or finds the open one, arms auto-merge so GitHub
merges the moment the checks are green, and waits for the merge or names the check that failed
(auto-merge stays armed: fix, commit, run it again). It acts only on **its own** pull request — this
repository's, never a fork's of the same branch name — and every merge it asks for names the
exact commit it pushed (`--match-head-commit`), so the owner's write access it runs with is never
lent to a stranger's pull request (2026-10-09). Every pull request carries ONE comment from
github-actions — the pipeline report (§2.7): its checks with the failing step's log tail, then
what the merge did on `main`, including a gate waiting for its reviewer.

Then read what the merge started (`gh run list --limit 5`, or the PR's report) and let it finish:

| You changed…                                  | Workflow(s) that fire            | What happens on `main`                                              |
|-----------------------------------------------|----------------------------------|---------------------------------------------------------------------|
| anything at all                               | **Build**                        | site built incrementally, gates, PDFs published, Pages deployed, edge purged |
| anything a worker is built from, since its last deploy (`scripts/ci_scope.py`: the workers, `purescript/`, `package*.json`, the purs pin, the writings `content/` makes) | **Workers** (+ Build) | gates, dry-run; then D1 migrations applied and `wrangler deploy` |
| `terraform/`, `terraform.yml`, `scripts/tf_plan_summary.py` | **Terraform** (+ Build) | plan → **waits for approval** → apply                               |
| `press/` (Lérins Press)                        | **Press** (+ Build)              | tsc, build, dry-run; then `wrangler deploy` of `press/dist`, read back from the edge |
| `book/`, `*.tex`, `resources/*.py`            | Build (with TeX Live)            | corpus/book PDFs rebuilt and published                              |
| a chart page (`content/charting-communions.html`, `free-churches.html`, `objections.html`) or `styles/` | Build | the three chart PDFs reprinted and published |

A **pull request** runs all three workflows — Build's gates, Workers' gates and dry-run (its
`check` skips itself when the PR touches no worker input), Terraform's `fmt`+`validate` —
**with no credentials and no deploy of any kind**: a PR from this repository is treated
exactly like a fork's. The plan that gets reviewed is always the merge's.

Only Terraform ever waits for a human (or the operator): see §3.

---

## 1. Principles (the reasons behind every rule below)

1. **The merge is the deploy.** There is no release step, no tag, no button for the site or
   the workers. `main` is production and takes no direct push (since 2026-10-09; until then
   the push was the deploy, and an agent's push or a red PR's merge went straight out): a
   pull request runs the gates, and merging it — only once `build`, `check` and `plan` pass —
   is an act of deployment.
2. **CI is the build of record.** What the runner builds is what is served — the site
   artifact, the worker bundle, *and the PDFs in R2*. A local build is for previewing and
   for running the gates; its bytes are not what ships (a runner's TeX Live and Chrome emit
   different bytes from a dev box for the same sources — see §7).
3. **No secret is ever present on a `pull_request` event.** Not the site token, not the
   workers token, not the Terraform pair. A PR's code (make, npm, python, HCL data sources)
   is executed by the gates, and anything it could read it could exfiltrate. Every
   credentialed step is gated on `github.event_name == 'push'` (or dispatch).
4. **Infrastructure is declared, never clicked.** Cloudflare zone settings, DNS, rulesets,
   bot management, R2 buckets, D1 databases (as records), Turnstile widgets, GitHub
   repositories, Pages, environments, Actions policy and variables all live in `terraform/`.
   A change is a commit; the apply waits for approval. The exceptions are listed in §10 —
   if it is not there, do not do it by hand.
5. **Never apply a destroy or a replace from CI.** A replaced D1 database is the comments
   database, gone. The plan job fails on any delete action; the only way past it is a
   deliberate `workflow_dispatch` with `allow_destroy=true`, made in the open.
6. **This repository is public; so are its logs, summaries and artifacts.** The pipeline
   never prints a Terraform plan or apply, never uploads the plan file, and prints only
   summary lines of provider errors. Reviewers see `scripts/tf_plan_summary.py`'s rendering.
7. **Every deploy self-verifies.** Build checks the bucket against the manifest; Workers
   reads `/api/comments/config` after deploying; Terraform re-plans before applying and
   refuses if the plan moved since review; the purge answers `"success":true` or says why
   not.
8. **Pinned and policed.** Every `uses:` names a commit SHA; the repository requires it;
   only GitHub-owned and verified-creator actions may run; Dependabot bumps the pins by PR.

---

## 2. The eight workflows

### 2.1 `build.yml` — **Build** (every push and PR)

*Triggers:* `pull_request` (any), `push` to `main`. *Concurrency:* `build-<ref>`,
**cancel-in-progress** — a newer push cancels an older build of the same ref (never the
deploy job of a finished build). *Permissions:* `contents: read`; the `deploy` job alone
holds `pages: write` + `id-token: write`.

*The `build` job, in order:*

1. **Work out what changed** — `git diff --name-only $base HEAD`, where `$base` is **the
   commit whose build the site cache holds** (2026-10-09: a `lookup-only` restore reads the
   matched key, `site-2-<sha>`). It was `$before`, the previous push — but this workflow
   cancels a run when a newer one starts, so after a burst of merges the cache could be
   several commits behind, the cancelled commits' changes fell outside the diff, and make
   (every source flattened to an old mtime, the cached pages keeping their build time) took
   those pages for fresh and shipped them stale. A cache naming a commit no longer fetched (a
   PR's own merge commit) falls back to the PR's base or `$before`; no usable base at all is
   "everything changed" (full rebuild, TeX installed, all PDFs built). Outputs: `latex`,
   `book`, `charts`.
2. **Teach make what changed** — flattens every mtime to a fixed old timestamp, then
   touches only the diffed files. Without this, git's arbitrary checkout order makes `make`
   rebuild everything or nothing. (Trap: a diff ending in a deletion once failed this step;
   it guards `[ -e ]` now.)
3. Node 24 (official build — Ubuntu's `+dfsg` node cannot run the `.ts` tests), Python
   3.12, `pandoc`, `poppler-utils`, `pyyaml`; **TeX Live only when `latex=yes`**.
4. `npm ci`; **fetch the PureScript compiler by pinned hash** (`make toolchain`; `local/bin`
   cached under `tests/_support/toolchain.json`'s hash); restore the PureScript output cache; **restore the built site cache** (`docs/`
   keyed `site-2-<sha>`, fallback `site-2-`; the prefix is a generation — bump it to force one
   cold rebuild; a miss costs time, never correctness) — then
   **`git checkout -- docs` + `git clean -fd -- docs`, and the step fails if a tracked file
   still differs**: the cache is the previous build's WHOLE `docs/` tree, hand files
   included, so without this the previous commit's `nav.js`, `sw.js`, `turnstile.html`,
   images and architecture docs silently replaced this commit's before the gates and the
   artifact (found 2026-09-09; the same step guards `workers.yml`).
5. `make css` + `make bundle`, then `make -C resources pdf` (latex), `make pdf publish`
   (book), `make content` + `make html` (the site, incrementally; `make html` ends with
   the version stamp, the manifest and `make check`), `make chart-pdfs` (charts, after the
   site — they print the built pages, with `CHROMIUM=/usr/bin/google-chrome`), `make logos`
   (when the book changed or the docx is missing).
6. **Publish the rebuilt PDFs to R2** — `make publish-pdfs`, **push to `main` only**,
   with `CLOUDFLARE_ROOT_TOKEN`. Uploads only PDFs whose MD5 differs from the bucket's
   ETag, purges exactly those URLs. Unconditional on push: an ordinary push costs one
   list call.
7. **Gates** — `make tests`, `make jscheck`, `make check`, `make check-pdfs` (the token is
   present on push only; on a PR it falls back to public HEADs, which see absence only).
8. **CNAME + .nojekyll must be in the artifact** (losing CNAME once 404'd the whole site).
9. **Name the build** (`docs/version.json` → job output `build_id`).
10. **Hold the PDFs back** (they are served from R2; on Pages they would be unreachable
    bytes — 400 MB vs 113 MB artifact), package `docs/` — a `tar` plus a SHA-pinned
    `actions/upload-artifact` named `github-pages`, which is `actions/upload-pages-artifact`
    inlined: that composite references `upload-artifact@v4` by tag inside itself and the
    repository's SHA-pinning policy refuses nested tag references too — then **return the
    PDFs** to the cached tree so the next LaTeX change rebuilds one, not 244.

*The `deploy` job* (`main` pushes only): `actions/deploy-pages`, which polls until GitHub
reports the deployment succeeded, then **purges `sw.js` and `version.json`** at the
Cloudflare edge — the only two served files that cannot carry a content-hash key. The
purge is safe precisely there: purging BEFORE Pages publishes re-caches the old bytes under
a key the edge treats as immutable.

*What it proves:* `linkcheck: OK, … 244 published PDFs …`, `publish_pdfs: OK — the bucket
matches the manifest and every local PDF`, `{"success":true,…}` from the purge.

### 2.2 `workers.yml` — **Workers** (every PR and merge; `scope` decides)

*Triggers:* every `pull_request`, every `push` to `main`, `workflow_dispatch` — **no path
filter** (2026-10-09): `check` is a required check, and a workflow a filter skips never
reports, so the pull request would wait at "Expected" for ever. *Concurrency:* `workers` for
the deploy road, **never cancelled** mid-deploy; a pull request's runs are their own group
(`workers-pr-<ref>`, a newer push cancels the older) — one shared group once let four
Dependabot PRs cancel each other's pending checks.

*`scope`* (`scripts/ci_scope.py`) decides what the run has to do. On a pull request: does it
touch anything a worker is built from (base = the merge commit's first parent)? On `main`: did
anything a worker is built from change **since the last successful Workers run on main** — not
since the previous push, so a run cancelled in a burst of merges, or a red one fixed by a
commit elsewhere, is carried by the next merge (2026-10-09: a fix to `scripts/` left a wrangler
bump undeployed until a hand dispatch); a commit OLDER than that (a re-run) ships nothing,
never old code over new. A dispatch ships both. "Built from" is wider than the old filter:
the workers, `purescript/`, `package*.json`, `tsconfig.json`, `globals.d.ts`, the purs pin
(`tests/_support/toolchain.json`, `scripts/toolchain.py`), and `Domain.Writings` — generated
from `content/` and the Makefile, compiled into the kernel as the worker's comments
whitelist, so a new article's comments switch was dropped in silence until some unrelated
worker deploy. The writings are compared at both ends, so a new page redeploys and a typo fix
does not restart the Durable Objects. The contact worker ships when its own inputs change
(`contact-worker/`, the `egress.ts` seal it borrows, the npm toolchain).
`tests/py/test_ci_scope.py` walks both workers' import graphs and fails on a file outside the
lists.

*`check`* (no credentials; skipped — a pass — only when `scope` said no, and run anyway when
`scope` failed): pandoc + pyyaml + `npm ci` + `make toolchain`; restore the PureScript
cache; **restore the built site (read-only), re-assert the tracked half from the commit
(`git checkout -- docs`, as in `build.yml`) and `make css`** — `make tests` is not entirely
hermetic (tests/css reads the stylesheet, two Python suites read the baked corpus); on a
cold cache it builds the site; `make jscheck`, `make tests`; `wrangler deploy --dry-run`
for both workers (needs no auth).

*`deploy`* (push to `main` / dispatch, on `scope`'s yes and a green `check`): `make psbuild`;
with `CLOUDFLARE_ROOT_TOKEN`: `wrangler d1 migrations apply merecatholicity-comments --remote`
**then** `wrangler deploy` (comments worker; the contact worker only when `scope` says so,
after its own `wrangler d1 migrations apply lerins-press-list --remote`, the press's mailing
list); then `GET /api/comments/config` must not 5xx (Bot Fight Mode may 403 a runner — not a verdict).

*Order matters:* the migration ledger is applied before the new code; every migration in
this repository is additive, which is what makes those seconds safe for the old code.

**Staged rollout (2026-09-16, §12).** `workflow_dispatch` takes `mode` — `deploy` (the push
road), `stage` (upload a Version and send `percent` of traffic to it: `scripts/worker_stage.sh`),
`promote` (100% to the newest Version) — and `percent` (default 10). A push is always `deploy`.
The D1 ledger is applied before any mode.

### 2.3 `terraform.yml` — **Terraform** (every PR; path-filtered on main; gated)

*Triggers:* every `pull_request` (2026-10-09: `plan` is a required check, so it must report
on every PR — there it is `fmt` + offline `validate`, seconds); `push` to `main` touching
`terraform/**`, the workflow, or `scripts/tf_plan_summary.py`; `workflow_dispatch` with inputs
`apply` (bool) and `allow_destroy` (bool). *Concurrency:* `terraform`, never cancelled; a pull
request's run is its own group (`terraform-pr-<ref>`), so it never queues behind an apply
waiting days for its reviewer. *Permissions:* `contents: read`.

*`plan`*: `fmt -check`; if there are no credentials **(every PR, by rule)** → `init
-backend=false` + `validate` and stop. Otherwise derive the R2 state pair (or take the
`AWS_*` secrets), `init`, `validate`, `plan -out=tfplan -detailed-exitcode` **with output
to a file, never the log**; `terraform show -json tfplan` → `scripts/tf_plan_summary.py`
→ markdown to the job summary + the `tf-plan-summary` artifact (safe by construction:
addresses, actions, attribute names, values only where the provider does not mark them
sensitive; imports shown as `import`). **Any delete action fails the job** unless
`allow_destroy`. Outputs: `changes` (yes/no), `fingerprint` (the sorted `address action`
lines, base64).

*`apply`* (push to `main`, or dispatch with `apply=true`; only when `changes=yes`):
**waits on the `terraform-production` environment** → re-init, re-plan, re-summarise,
**refuse if the fingerprint differs from the reviewed one**, then `apply tfplan` with output
to a file; only `Apply complete! Resources: …` reaches the summary.

*Gotcha:* paths given to a `-chdir=terraform` terraform resolve *inside* that directory —
the plan file is `tfplan`, not `terraform/tfplan`.

### 2.4 `purge-cache.yml` — **manual purge**

`workflow_dispatch` only, input `everything` (bool). Purges `sw.js` + `version.json` (or the
whole zone) with `CLOUDFLARE_ROOT_TOKEN`. For "an edge rule changed and something is being
served stale" — never needed for a normal deploy, and **never run while a Build is
mid-deploy** (that is the re-cache trap).

### 2.5 `dependabot.yml`

Weekly grouped PRs bumping the SHA-pinned actions and — since 2026-09-17 — the npm toolchain:
development dependencies as one grouped minor/patch PR; a major, or `lit` (its bytes ship in
`app.js`), alone. Such a PR carries no secrets (rule 3), so it can only fail the gates, never
touch production. Merge it once its checks pass (they are required: a red one cannot merge);
the merge ships the new pins.

**The dependency policy.** One runtime dependency (`lit`). `esbuild`, `typescript` and `lit`
exact-pinned, because their bytes are the bundle and the byte-diff gate must mean something. The
PureScript compiler by sha256 (`tests/_support/toolchain.json`, `make toolchain`,
`scripts/toolchain.py`), never from npm — its installer carried four advisories nothing upstream
fixes. `npm audit` reads zero and the repository's Dependabot alerts (security updates are on,
`github.tf`) are the standing watch; an advisory nothing upstream fixes is written down as an
exception (§10), never lived with silently. Before 09-17 the audit had drifted from zero to ten
with nobody watching — Dependabot watched only the actions.

### 2.5 `merecat.yml` — **merecat** (the librarian's shelf, since 2026-09-10)

*Triggers:* `push` to `main` touching what the librarian is made of — `librarian/**` (the
manifest, persona, dials), `content/**`, `resources/**`, `book/**`, `partials/**`,
`scripts/content.py`, `scripts/nav.py`, the workflow itself; `schedule` daily at 04:10 UTC
(finishes a budgeted ingest, prunes works that left the manifest, takes the private shelf);
`workflow_dispatch` (`reason`, `only`) — which is how the private shelf's own pushes arrive
(a one-line workflow in that repository runs `gh workflow run merecat.yml`), and `config:
force` for the approval drill. Never on a `pull_request`. *Concurrency:* per job —
`merecat-ingest`, never cancelled, and `merecat-config`, where a newer change supersedes one
still waiting — so a reviewer's wait never holds the daily ingest. *Permissions:* `contents:
read` for the run; `actions: read` (to find the Build) and `id-token: write` on the jobs that
call the worker.

*The credential (2026-09-17): none is stored.* Each job that calls the worker asks GitHub for
its OIDC token (audience `merecatholicity-comments`) and sends it as `Authorization: Bearer`;
the worker checks GitHub's signature (`comments-worker/src/oidc.ts` — GitHub's published keys,
cached an hour, fail closed) and then the claims (`Domain.Pipeline`: this repository by its
ids, `main`, a push/schedule/dispatch, a GitHub-hosted runner, this workflow file, and — for
the persona and the dials — the `librarian-config` environment). The static key it replaced
(`MC_INGEST_KEY`, the worker's `MERECAT_INGEST_KEY`, published by the env disclosure) was
deleted the same day, once the tokens had run green (§4).

*The `ingest` job:* wait for this commit's **Build** to finish (a schedule/dispatch takes the
newest successful Build on `main` and checks out its sha); restore the built site from the
`site-2-<sha>` cache — **an exact hit is required**, a fallback would ingest an older site;
`git checkout -- docs` (the commit wins); clone the private shelf with the read-only deploy
key (absent → its works are skipped, and skipping never prunes); restore the parse ledger
(`merecat-ledger-*`); run `librarian/ingest.py --push --ledger --summary` against **the
worker's workers.dev hostname** (`MERECAT_INGEST_API` variable, default
`https://merecatholicity-comments.support-609.workers.dev/api/merecat`) — the zone's Bot Fight
Mode turns a GitHub runner away and cannot be skipped on the Free plan, and that hostname
serves nothing but the pipeline doors; save the ledger. The corpus only: it stamps
`last_ingest` and never pushes the persona or the dials (the worker would refuse them from this
job). The job summary says what was pushed, skipped, pruned, and whether the D1 row budget
stopped it (the next run resumes). **It needs no Cloudflare token.**

*The `config-status` job:* `ingest.py --config-status` — do `persona.md` or `config.yml` differ
from the file hashes the server last took (`/works` answers `persona_file_hash` and
`config_file_hash`)? Its output `changed` decides the next job.

*The `config` job:* when `changed` (or on a dispatch with `config: force`), in the
**`librarian-config`** environment, so it **waits for the owner's review** (the `ask` job
beside it says so — §3) — *Review deployments* in the browser, or `scripts/ci_approve.sh <run-id> --approve "why"` after reading
the two files' diff — then `ingest.py --config [--force]` pushes whichever file changed, with
its hash. The dials travel only when `config.yml` changes (before 2026-09-17 they rode every
ingest), so a dashboard edit stands until the file is next touched, as the persona's always
has. The hand road, `make librarian`, runs both halves with an admin's key.

### 2.7 `pr-report.yml` — **PR report** (the pipeline's report on each pull request, since 2026-10-09)

*Trigger:* `workflow_run` — `requested` and `completed` — of every workflow a pull request or
a merge runs (Build, Workers, Terraform, merecat; `test_pipeline_workflows.py` holds the list to
that). It runs **main's** copy of itself and of `scripts/ci_pr_report.py`, never a pull
request's code, with the job's token (`actions: read`, `issues: read`, `pull-requests: write`)
and no secret — which is also what lets it write to a Dependabot or fork pull request, whose own
runs hold a read-only token. *Concurrency:* one per pull request (or merge commit), queued.

**A fork's pull request is not reported:** its checks run the workflows as its author wrote them
(read-only and secret-less, but free to name their jobs and print what they like), so nothing of
them is repeated under the bot's name; only this repository's own branches, which only its
writers can push, get a report.

It keeps **ONE comment** per pull request (found again by the marker `<!-- mc-pipeline-report
-->`), rendered whole from the API on every call so the runs may land in any order: the checks
on the PR's head — each workflow's newest run, its jobs, and for a failed job the failing
step's name and **the tail of its log** (from the step's start to its last error, in a code
block). **Only a pull request's own runs are quoted**: they hold no secret by law (principle 3).
A merge's runs on `main` hold the credentials — GitHub masks them in the log, but a comment is
emailed and can never be recalled, while a run's log stays in Actions, where it can be deleted —
so a failed deploy is named (its step) and linked, never copied. Then, once merged, **what the
merge did on `main`** — the deploy runs, and a gate
waiting for its reviewer: the *Review deployments* link (GitHub offers the approve button only
on the run page and in its notification), the `ci_approve.sh` line, the plan summary and the
ask's issue; then the gate's outcome. The gates' `ask` and `settle` jobs re-render it too (no
run event marks a gate starting or stopping to wait). It is EDITED, never re-posted, and writes
no mention: the ask's issue stays the one notification (§3). A `completed` event can arrive
before the runs API stops calling that run in progress — the merge's last run was once reported
*running* for good — so the report asks again (up to a minute) until the API agrees, and then
takes the event's own word for its run. By hand: `gh workflow run pr-report.yml -f pr=<n>`
re-renders one report from main's code (the job refuses a dispatch from any other ref; a re-run
of an old report run would replay its old commit's script).

### 2.6 `ops-watch.yml` — **ops-watch** (the watchdog's outside leg, since 2026-09-16)

Daily at 03:45 UTC (half an hour after the worker's backup) and on dispatch. One step: POST
`{probe: true}` to `/api/comments/ops/report` on the worker's **workers.dev** hostname with
the job's OIDC token (no stored credential since 2026-09-17: `Domain.Pipeline`'s `probe` door,
which reads the health and nothing else; the token goes to the worker's own host only, so the
drill asks without it), print the heartbeat table
into the job summary, and **fail the run when `health.ok` is false** (a stale cron heartbeat, an
open alert condition, no plausible backup object for today or yesterday). GitHub's failed-run
email is the alert that needs no part of the worker to be alive; the worker's own self-check
(`comments-worker/src/ops.ts`) is the inside leg. The `host` input exists for the drill: point
it at nowhere and the run must go red. Scheduled runs notify the last committer of the
workflow file. Never on a pull_request (Principle 3). No `uses:` at all.

---

### 2.8 `press.yml` — **Press** (Lérins Press, since 2026-11-11)

*Triggers:* `pull_request` and `push` to `main` touching `press/**` or the workflow;
`workflow_dispatch`. The path filter is safe: Press is **not** a required check, so a pull
request that never runs it waits for nothing. That also means auto-merge does not wait for it:
read its result in the PR report before a press change merges. *Concurrency:* `press` for the
deploy, never cancelled; a pull request's runs are `press-pr-<ref>`.

The press is a static, single-page Lit catalogue with **its own npm project**
(`press/package.json` + lock, its own Dependabot entry), apart from the main app, so neither
Build nor Workers builds it. One job, in `press/`: `npm ci`, `tsc`, `make dry-run` (the build,
then `wrangler deploy --dry-run`). On `main` it then deploys with `CLOUDFLARE_ROOT_TOKEN`:
`wrangler deploy` uploads `dist/` as the static assets of the `lerins-press` worker, whose one
script (`src/worker.ts`) picks the storefront by the host.
Then it reads `https://lerinspress.com/?probe=<run>` back and requires the bundle
this build named. A 403 is Bot Fight Mode refusing the runner (a notice, verify from the dev
box), and anything else non-200 is red.

The worker serves `lerinspress.com` (the press's own domain since 2026-12-21) on zone **routes**
(wrangler's). The zone, the proxied AAAA `100::` records the routes need, its HTTPS and its bot settings
are Terraform's (`terraform/lerins_press.tf`). merecatholicity.com's response-header rule does not reach
another zone, so `src/worker.ts` sets the CSP, HSTS, COOP and the rest itself. `press.merecatholicity.com`,
the address before it, keeps its route and its record (`terraform/dns.tf`, `press`): it is printed in the
books, and the worker answers its pages with a 301 to the same page. The read-back asks for that too.
Assets under `/assets/` are content-hashed and served immutable (`press/static/_headers`).

The same worker serves `americanpaperbacks.com` (2026-12-20), the America and Schoolhouse books under
their own look (`press/america/`), and `oldworldlibrary.com` (2026-12-29), the Old World Library books
under their own look (`press/oldworld/`). `make build` writes those sites under `dist/_america/` and
`dist/_oldworld/` (`scripts/mount.ts`), and the host decides which tree answers. Their zones, route
records, HTTPS and bot settings are `terraform/american_paperbacks.tf` and
`terraform/old_world_library.tf`, behind the Terraform gate like the rest. Pages on all three hosts
now count as Worker requests. The shared folders (covers, scripts, cards, art) do not.

## 3. The approval gate (Terraform)

A merge that changes `terraform/**` produces a run whose `apply` job sits in **waiting**.

**The ask (since 2026-10-08; an issue since 2026-10-09).** GitHub notifies a required reviewer
that a deployment waits — but nobody of their own activity, and every run here is the owner's,
so the wait used to go unannounced. Beside every gated job (`apply` here, merecat's `config`)
runs an `ask` job with the same `needs` and `if`: `scripts/ci_ask_review.sh`, under the job's
own `GITHUB_TOKEN` (`issues: write`, `actions: read`, no secret; a sparse checkout of the one
script and one step), waits until the gate holds the run, reads the reviewers from
`pending_deployments` and opens an issue titled **Approval needed: <workflow> · <commit
subject>** that @mentions them, with the *Review deployments* link and the `ci_approve.sh` line.
The issue is github-actions[bot]'s, so the mention reaches the owner's inbox, email and GitHub
Mobile, titled by what it asks and opening onto the link (a commit comment, the first form, was
titled by the commit and opened below its diff). After the gated job, whatever its result, a
`settle` job (`ci_ask_review.sh close`) records the outcome from the run's approvals — the title
becomes *Approved:* / *Rejected:* / *Not reviewed:* — and closes the issue, editing rather than
commenting. Issues are on for this (`has_issues = true` in `terraform/github.tf`). A wait
approved before the asker looks is asked of nobody. `test_pipeline_workflows.py` holds every
reviewed environment to an asker with its gate's condition and a settler after it.

**In the pull request's thread (2026-10-09).** Every change reaches `main` through a pull
request, so the wait is shown where the change was argued: the issue names the pull request
(*from #N*), and the ask and the settle each re-render that PR's pipeline report (§2.7) — the
wait with its *Review deployments* link, the plan summary and the issue, then the outcome and
the reviewer's reason. Both hold `pull-requests: write` for that and nothing more; a report
that cannot be written is a warning, never the ask's failure.

Two ways to review and approve — they are the same API call:

**Human:** open the run → *Review deployments* → tick `terraform-production` → *Approve*.
The plan summary is in the `plan` job's summary tab.

**Operator / AI:**

```sh
scripts/ci_approve.sh                 # list runs waiting for review
scripts/ci_approve.sh <run-id>        # print the plan summary + what is pending
scripts/ci_approve.sh <run-id> --approve "why"   # or --reject "why"
```

Before approving, **compare the summary with what you intended**: the set of `address ·
action` rows must be exactly the change you pushed, nothing destructive, nothing you did
not expect (an unexpected row is drift being corrected — decide whether that is right).
The apply re-plans and refuses if the set moved since you looked.

Environment facts: required reviewer `a-schaefers`; `prevent_self_review=false` (one org
member — the pusher must be able to approve); **`can_admins_bypass=false`**; branch policy
`main` only. Created **through the API before any workflow named it** — GitHub creates a
referenced-but-unknown environment with *no* protection, which would have made the gate a
formality. Do the same for any future gated environment.

A **no-change plan** (`changes=no`) skips the apply and needs no approval.

`workflow_dispatch` with `apply=true` reruns the same flow by hand; `allow_destroy=true` is
the only way a delete/replace reaches an apply — read the summary twice.

---

## 4. Credentials, variables, environments, policy — the inventory

All set once by hand (`gh secret set NAME --body …`), all mirrored in
**`~/.config/merecatholicity/ci.env`** on the dev box (mode 600, outside the repo, for
local Terraform and local publishing: `set -a && . ~/.config/merecatholicity/ci.env && set +a`).
**Nothing under the repository may ever hold one** — push protection and secret scanning
are on, and would refuse the push.

| Name | Kind | Held by | Scope (exactly) |
|---|---|---|---|
| `CLOUDFLARE_ROOT_TOKEN` | secret | `build.yml`, `workers.yml`, `terraform.yml`, `purge-cache.yml` | account token `merecatholicity-root`, account-owned (`cfat_…`) — the one Cloudflare credential; every road uses it. Blanked on `pull_request` in each expression, swept by `tests/py/test_pipeline_workflows.py::OneCredential`. |
| — (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) | **derived, not stored** | `terraform.yml` (state backend) | R2's S3 pair is derived from the token: key = the token's id, secret = SHA-256 of its value (Cloudflare's documented scheme). `terraform.yml` derives and masks both each run, so a rotation carries the state backend with it. The secrets of these names were deleted 2026-09-19. |
| `GH_ROOT_TOKEN` | secret | `terraform.yml` (github provider) | **fine-grained PAT** `merecatholicity-root`, no expiry, on `merecatholicity.com` + `private-shelf` only — the one GitHub credential. Read/write on Actions, Administration, Contents, Deployments, Environments, Pages, Pull requests, Secrets, Variables, Webhooks and Workflows; Metadata read. Blanked on `pull_request` in each expression, swept by `tests/py/test_pipeline_workflows.py::OneCredential`. GitHub has no API for minting a PAT, so this is the one credential only the owner can create. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID` | **variables** | all | public ids; **Terraform-managed** (`github_actions_variable`) — workflows carry hardcoded fallbacks too |
| `PRIVATE_SHELF_DEPLOY_KEY` | secret | `merecat.yml` | the PRIVATE half of a read-only deploy key on `private-shelf` (dev-box copy: `~/.ssh/private-shelf-ci`); its public half is the variable below and the Terraform resource `github_repository_deploy_key.private_shelf_ci` |
| `PRIVATE_SHELF_DEPLOY_PUBLIC_KEY` | **variable** | `terraform.yml` (`TF_VAR_private_shelf_deploy_key`) | the public half; empty = no key resource |
| `MERECAT_INGEST_API` | **variable** (optional) | `merecat.yml` | overrides the ingest URL; default is the worker's workers.dev hostname |
| `SITE_DISPATCH_TOKEN` | secret **in the private-shelf repository** | its `notify-site.yml` | fine-grained PAT on `merecatholicity.com` only, *Actions: write* + *Metadata: read* — enough to `gh workflow run merecat.yml`, nothing more (set 2026-09-10; dev-box copy in `ci.env`; verified: cannot see the private repo, cannot write the site's contents) |

**Secrets are blanked on a `pull_request`.** `build.yml`, `terraform.yml` and `workers.yml` all
run on that event, so every secret reference in them is written
`${{ github.event_name != 'pull_request' && secrets.X || '' }}` in its own expression rather than
relying on a step's `if:`. `tests/py/test_pipeline_workflows.py::OneCredential` sweeps every
workflow a PR can trigger and fails on an unblanked secret, on a retired token name, and on an
absent token answered with `exit 0`. A missing `CLOUDFLARE_ROOT_TOKEN` is `::error::` and
`exit 1` on every road.

**The pipeline holds no key** (2026-09-17): `merecat.yml` and `ops-watch.yml` prove themselves
with the OIDC token GitHub signs for each job (§2.5 `merecat.yml`, §2.6), so there is nothing of
theirs to leak or rotate. The dev box's nightly (`scripts/webtest_nightly.py`) reports with
`MC_OPS_REPORT_KEY` from `ci.env` — the worker secret `OPS_REPORT_KEY`, which opens the ops report
door and nothing else.

**The `main` ruleset** (`github_repository_ruleset.main`, 2026-10-09): a pull request for every
change (no approving review — the owner is the only reviewer and GitHub refuses an author's
approval), the required checks `build`, `check` and `plan`, each pinned to GitHub Actions
(`integration_id = 15368`, so a commit status of the same name from anywhere else passes
nothing), not strict (a PR need not be rebased first: the merge's own runs gate the deploy
again), no force-push, no deletion, **no bypass actor**. With it, the repository allows
auto-merge, deletes a branch when it merges, and offers *Update branch*. The private shelf has
none: rulesets on a private repository need a paid plan (the API answers 403).

**Who can merge — and who cannot (2026-10-09).** Merging a pull request, or arming auto-merge on
one, takes write access to the repository: auto-merge lets a writer say "merge when the checks
pass", and nobody else. The writers are `a-schaefers` (admin; the organization's only member,
whose members read by default; no teams, no outside collaborators, no pending invitation, no
deploy key on the site) and the `claude` GitHub App the owner installed for the claude.ai
sessions (contents and pull requests write, every repository of the organization), which the
ruleset binds like everyone. A stranger can open a pull request from a fork and nothing more: no
merge, no auto-merge; its runs hold a read-only token and no secret; and its workflows wait for
the owner's approval before they run at all (`approval_policy: all_external_contributors`, §10,
exception 15). Verify: `gh api repos/merecatholicity/merecatholicity.com/collaborators` (one
admin), `gh api orgs/merecatholicity/installations`.

Environments: **`github-pages`** (deploy-pages' own; no rules), **`terraform-production`** (§3)
and **`librarian-config`** (2026-09-17: merecat's persona and dials reach production only from a
`merecat.yml` job that ran in it — the owner is its required reviewer, main only, no admin bypass;
§2.5 `merecat.yml`). Repository policy (all Terraform-managed): `allowed_actions = selected`
(GitHub-owned + verified creators), **`sha_pinning_required`**, secret scanning + push
protection + Dependabot security updates **on**.

**Rotating a Cloudflare token:** mint a new account token with the same policy (dashboard,
or the API with a token that has *Account API Tokens Write* — the three CI tokens
deliberately do not), `gh secret set …`, update `ci.env`, run one workflow that uses it
(dispatch Workers / ship a docs commit for Build / dispatch Terraform), then delete the
old token. **Rotating the PAT:** the browser form (GitHub has no API for minting a PAT),
same permissions, `gh secret set GH_ROOT_TOKEN`, `terraform plan` locally, dispatch a
Terraform plan. The org must allow fine-grained PATs and not require expiry — two org
toggles with neither a Terraform resource nor an endpoint.

**Rotating the worker's own secrets** (the drill run on 2026-09-17 after the env disclosure;
the log has the full record). Each is changed and then PROVEN, never assumed:

| Secret | How it is rotated | How it is proven | Also lives in |
|---|---|---|---|
| `OPS_REPORT_KEY` (since 2026-09-17; it replaced `MERECAT_INGEST_KEY` for the nightly, while the pipeline moved to OIDC and needs none) | a fresh `secrets.token_urlsafe(36)`, `wrangler secret put` | the ops door: new key 200, old key 403 | `MC_OPS_REPORT_KEY` in `ci.env` — back to back |
| `TURNSTILE_SECRET` | `POST …/challenges/widgets/<sitekey>/rotate_secret` with `invalidate_immediately: false` (the Terraform token can), then `wrangler secret put` | `siteverify` with a dummy token answers `invalid-input-response`, not `invalid-input-secret` | — |
| `VAPID_PRIVATE_KEY` | a P-256 pair from WebCrypto (PKCS8 private, raw public), round-tripped sign→verify; the private half by `wrangler secret put`, the public half in BOTH `VAPID_PUBLIC_KEY` entries of `wrangler.jsonc`; deploy them together | `/push/vapid-key` serves the new key, and a signature from the private key verifies against it | existing subscriptions move to the new key on the member's next app open (`app/push.ts`), or on their first tap after it where the browser wants a gesture — no toggle, no Settings visit |
| `TURN_KEY_SECRET` (+ the `TURN_KEY_ID` var) — **not rotated, by decision, §10** | a new TURN key in the dashboard or with a *Realtime/Calls: Edit* token — **no CI token has it**; then delete the old key | a relay credential mints with the new pair | — |
| `CF_USAGE_TOKEN` — **not rotated, by decision, §10** | a new *Account Analytics: Read* token — **no CI token can mint one**; then delete the old token | the usage page draws its bars | — |

`MC_TEST_BYPASS` and `TEST_HASHES` are no longer secrets of this worker (2026-09-17): the
Turnstile test bypass they gated was retired, since the established-identity skip already spares
the kit's test identities, and both were deleted with `wrangler secret delete`. Nor is
`MERECAT_INGEST_KEY`, the pipeline's static key, nor its Actions twin `MC_INGEST_KEY`: the
pipeline proves itself with GitHub's OIDC tokens (§2.5 `merecat.yml`), and both were deleted once
the tokens ran green. A secret added later needs no registration anywhere: the egress guard scans
every env string that is not in `env.ts` `PUBLIC_VARS`.

---

## 5. Terraform — the operating procedure

**Local prerequisites:** Terraform 1.16.x; the env file above (the `AWS_*` pair reaches the
R2 state bucket `merecatholicity-tfstate`, which is deliberately unmanaged); `GITHUB_TOKEN`
set to the PAT for the github provider:

```sh
set -a && . ~/.config/merecatholicity/ci.env && set +a && export GITHUB_TOKEN=$GH_ROOT_TOKEN
terraform -chdir=terraform init -lockfile=readonly
terraform -chdir=terraform plan          # THE DRIFT CHECK — expect: No changes.
```

**Changing something that is managed:** edit the `.tf`, `terraform fmt`, `validate`, plan
locally, commit, ship it (`scripts/ship.sh`), approve (§3). Never `terraform apply` locally for a change that could
go through the gate — the pipeline is the audit trail. (A local apply is not forbidden; it
is simply not the road, and the next CI plan will show `No changes` if you did it right.)

**Adopting something made by hand** (the trap this repository fell into on the very day
the state was created — the PDF move made a bucket, a DNS record and a redirect ruleset that
nobody declared):

```sh
# 1. find the id from the live API (rulesets list, dns_records, r2 buckets, gh api …)
# 2. add an `import { to = …  id = "…" }` block to terraform/imports.tf
# 3. let the provider write the HCL, then fold it into the topic file and delete generated.tf:
terraform -chdir=terraform plan -generate-config-out=generated.tf
# 4. iterate until `plan` shows the import and NOTHING ELSE (an "import+update" means your
#    HCL differs from what exists — declare what exists, don't change it in the same move)
# 5. commit, ship, approve; the CI apply is the adoption
```

Strip read-only attributes the generator emits (`etag`, ids) or they show as permanent
drift. An import block's `provider =` argument is legal only while generating.

**What Terraform cannot hold** (provider limits — documented, not chosen): Vectorize (no
resource); the R2 custom-domain bindings (`audio.`, `files.`) and the Realtime TURN key (no
import; declaring would create duplicates); Email Routing settings (provider decoder bug
#7301/#7302/#7304). Their DNS records ARE managed.

**The boundary with wrangler:** `wrangler deploy` rewrites a worker's routes, crons,
bindings, vars and secrets on every run. Terraform never declares those, or the two tools
would fight forever. Worker config lives in `wrangler.jsonc`; secrets in `wrangler secret put`.

---

## 6. Workers and migrations

- **Deploy:** merge a change to anything a worker is built from (§2.2); Workers runs. Watch it
  (or the PR's report). Manual road (emergencies only): `make worker-deploy` — it runs the gates first; never a bare `wrangler deploy`.
  A manual deploy is not drift (the next CI deploy ships the same git source), but it skips
  the ledger step, so run `make migrate` first if a migration is pending.
- **Schema change:** `cd comments-worker && npx wrangler d1 migrations create merecatholicity-comments <name>`
  → a NEW `migrations/NNNN_name.sql` with the **next** number — the last file's + 1, which
  `make migration NAME=<name>` derives (a kept number drifted three times; there were two
  0010s once, one is 0011 now) — additive only (`IF NOT EXISTS` / `ALTER` / table-swap);
  `make schema-snapshot` regenerates the read-only `schema.sql`; commit; the merge applies it
  before deploying. Check: `make migrate-status` → *No migrations to apply*.
- **Renaming an applied migration file** makes wrangler see it as pending: rename the row in
  `d1_migrations` too (prod AND local miniflare), or the next apply fails on a duplicate
  column.
- **Alerts (2026-09-16):** the worker speaks through Administration → Alerts — an
  email address (the `send_email` binding `EMAIL`, from `alerts@merecatholicity.com`; the
  `ALERT_FROM` var overrides) and a Discord webhook, each with a switch. The address must be a
  **verified destination**: Cloudflare dashboard → Email Routing → Destination addresses → add
  it → click the link Cloudflare mails (a dashboard act — Email Routing is §10 exception 5).
  Until then *Send a test alert* reports the refusal verbatim; Discord works at once. The
  daily backup (03:15 UTC) and the self-check ride the same road; the Health card there is
  the truth, and `POST /api/comments/ops/report {probe:true}` (the job's OIDC token; from the
  dev box, `{key: $MC_OPS_REPORT_KEY, probe: true}`) is the outside probe `ops-watch.yml`
  runs. **The restore drill** is `make comments-backup`: the site token fetches the latest
  daily object from R2 (outside the repo) and `scripts/backup_check.py`
  replays it twice into a local SQLite — `wrangler d1 export` is gone (it refuses FTS5).
- **Rollback and staged rollout** → §12 (`make worker-rollback`; `gh workflow run workers.yml
  -f mode=stage -f percent=10`, then `-f mode=promote`).
- **Scaling the live hub (2026-09-17):** the BoardHub is `HUB_SHARDS` Durable Object instances
  (`wrangler.jsonc` vars; `Domain.Hub` is the law). Raising it is a var change, shipped: a deploy
  disconnects every socket, so the clients reconnect under the new count with no other step. The
  Health card (and the ops probe's `hub`) shows sockets per shard — raise when a shard's count
  climbs into the thousands. A tab still running a bundle from before a change to the routing
  hint (`app/live.ts` `?h=`) lands off its home shard until it reloads (logged `hub_misrouted`):
  after such a client change, watch `wrangler tail` for it before and after raising. It has
  stood at `2` since 2026-09-17, the day the sharding shipped, so the cross-shard road runs daily.
- **Rate limits and replicas (2026-09-17):** six rate-limit bindings live in `wrangler.jsonc` — the
  three member buckets and their per-address backstops (`*_IP_LIMIT`); a number is a one-line change,
  shipped. D1 read replication on the comments database is declared in `terraform/d1.tf`
  (`read_replication.mode`), but the Terraform token cannot write D1, so a change to it is
  applied by hand with the workers token (§10, exception 13). The worker keeps working either
  way (without replicas every session is served by the primary). The ops probe's `d1` says
  where an unconstrained read ran.
- **Worker secrets** (`TURNSTILE_SECRET`, `VAPID_PRIVATE_KEY`, `TURN_KEY_SECRET`,
  `CF_USAGE_TOKEN`): `cd comments-worker && npx wrangler secret put NAME`.
  Never in git, never in CI. `CF_USAGE_TOKEN` (read-only, *Account Analytics: Read*)
  feeds both the Platform usage page and the librarian's AI budget guard — without it
  the guard has no meter and stands open, so rotating it means putting the new one
  before revoking the old.

---

## 7. The site and the PDFs

**The corpus sources (2026-09-16).** 364 MB of `resources/` — the 237 generated `*-body.tex`,
50 preserved `*-src.html`, 30 ThML/XML files, 8 source PDFs — are not in git. They ride the
GitHub Release `sources` of this public repository as four `.tar.xz` shards, each pinned by
sha256 in `resources/SOURCES.json` (tracked). `make fetch-sources` (`scripts/sources.py fetch`)
takes what is missing or differs — anonymously, so a `pull_request` build works with no secret
(Principle 3) and Bot Fight Mode is never in the way (github.com, not the zone); `build.yml`
caches the tarballs by the manifest's hash. The release is a shelf, not a software release:
assets are replaced in place (`--clobber`) when a source is regenerated. The history rewrite
that would shrink existing clones is a separate, owner-authorised act (§10 ex. 9).

- **`docs/` is a mixture.** Hand-maintained source (turnstile.html, images, the 17 hand pages, CNAME, .nojekyll) is
  tracked; everything the build writes (corpus pages, bundles, the page scripts and sw.js from
  `pagejs/*.ts`, the three npm libraries from `scripts/vendor.ts`, style.css, version.json,
  manifests, Bible JSON, the Logos docx) is git-ignored and rebuilt. `.gitignore` lists the
  generated set; `tests/py/test_docs_sources.py` fails if a new hand page is not added to it.
  **Never hand-edit a generated file; never commit one.**
- **Cache keys are stamped, never bumped by hand** (`scripts/stamp_versions.py`, run by
  `make bundle` and at the end of `make html`). **Never fetch a freshly-stamped `?v=N` URL
  mid-deploy** — probe a throwaway query string (`app.js?probe123`) instead.
- **Verifying a deploy:** `curl -s "https://merecatholicity.com/version.json?probe=$RANDOM"`
  → `build` must equal `docs/version.json`'s in the run's checkout (the run logs `shipping
  build <id>`). HTML is `cf-cache-status: DYNAMIC`; only `sw.js`/`version.json` are purged.
- **PDFs live in R2** (`merecatholicity-files`, `files.merecatholicity.com`, a Cloudflare
  redirect from `/<name>.pdf` on the site hosts). `docs/pdfs.txt` is the manifest (`make
  pdf-manifest`, inside `make html`), linkcheck validates `.pdf` hrefs against it, and
  `make check-pdfs` proves the bucket holds every manifest name and matches every local
  PDF. **CI's bytes are the record**: after a local `make -C resources pdf`, `check-pdfs`
  will say "rebuilt but unpublished" — that is the dev box differing from CI, not a reason
  to upload. `make publish-pdfs` exists for one-offs (needs `CLOUDFLARE_ROOT_TOKEN` in the
  env; uploads only what differs; purges those URLs). One PDF has no build:
  `The_Bishop_of_Rome.pdf` is a mirrored source in `resources/docs-src/`, copied in by
  `make mirrored-pdfs`.
- **Adding a corpus work:** converter + `WORKS` line + html stanza in `resources/Makefile`,
  `library.html`, `librarian/works.yml`; the PDF appears in `pdfs.txt` automatically
  (`list-pdfs`) and is published by the next merge to `main` that builds it.
- **Adding a hand page:** the file under `docs/`, an `!docs/<name>.html` line in
  `.gitignore`, `scripts/nav.py`'s `PAGES`, the test above.

---

## 8. Verification cheat-sheet

```sh
gh run list --limit 6                                   # what ran, what it concluded
gh pr checks <n>; gh pr view <n> --comments             # a pull request's checks, and its pipeline report
gh api repos/merecatholicity/merecatholicity.com/rulesets   # the `main` ruleset: active, no bypass
gh api repos/merecatholicity/merecatholicity.com/actions/permissions/fork-pr-contributor-approval   # all_external_contributors
gh run view <id> --json jobs --jq '.jobs[]|{name,conclusion}'
gh run view <id> --log-failed                           # the failing step, only
scripts/ci_approve.sh                                   # anything waiting on the gate?
terraform -chdir=terraform plan                         # drift check: No changes.
python3 scripts/publish_pdfs.py --check                 # bucket vs manifest vs local PDFs
cd comments-worker && npx wrangler d1 migrations list merecatholicity-comments --remote
gh secret list; gh variable list                        # the inventory in §4
gh api repos/merecatholicity/merecatholicity.com/actions/permissions   # selected + sha pinning
curl -s "https://merecatholicity.com/version.json?probe=$RANDOM" | grep build
```

---

## 9. Known traps (each one happened; each one is guarded now)

| Symptom | Cause | Guard |
|---|---|---|
| A workflow that "never fails" also never runs | its trigger event stopped firing (`page_build` after Pages moved to an artifact) | when a deploy mechanism changes, audit every trigger that watched the old road |
| `linkcheck: … 246 published PDFs`, `check-pdfs` 404s two names | `make -C resources list-pdfs` under a sub-make wrote `make[2]: Entering directory` into the manifest | `--no-print-directory` + a `.pdf` filter in `pdf-manifest` |
| `make tests` fails in CI on `docs/style.css` | the tests read built output the job never built | Workers restores the site cache and runs `make css` first |
| a test passes locally, fails on the runner against a file in `docs/` that the commit changed; the drift step warns about a doc nobody edited | the site cache restored the previous commit's copy of a TRACKED hand file over the checkout (`docs/` is a mixture) | `git checkout -- docs` + `git clean -fd -- docs` right after the restore, failing if anything tracked still differs |
| a corpus page whose `.tex` changed ships stale; the log says `'../docs/X.html' is up to date` | the version stamp in `make bundle` rewrote every page's `?v=` and bumped its mtime a minute before `make html`, so the cached page outranked its changed source | the stamp writes through `write_keeping_mtime` (invisible to make); the cache key prefix is a generation (`site-2-`) — bump it to force one cold rebuild of everything |
| plan succeeded, `show` cannot find the plan file | `-chdir` resolves paths inside the directory | `tfplan`, not `terraform/tfplan` |
| approval "failed" with a 422 but the apply ran | a fallback second POST after a jq error on the first, successful one | one JSON POST, tolerant printer |
| purge "skipping — not set" with the secret present | the step read the zone id as a *secret*; it is a *variable* | both purge steps read `vars.CLOUDFLARE_ZONE_ID` |
| importing an existing environment wants to *change* it | HCL omitted the policy deploy-pages had set | declare what exists before importing |
| `gh run list --commit <sha>` returns nothing for a run that exists | the filter is flaky with short shas | list unfiltered and match `headSha` |
| a rebuilt PDF keeps serving old bytes | the edge caches PDFs | `publish_pdfs` purges exactly the changed URLs |
| the artifact is 400 MB, not 113 | PDFs built by a LaTeX-touching run rode along | held back at packaging, returned to the cache |
| a public endpoint served the whole worker env (every secret) for six weeks, every check green | a handler passed `env` to a row mapper (`withNames(env, items)`), both typed `any`; no test read an answer for what it must NOT contain | the env is sealed and every answer scanned (`egress.ts`, `serve.ts`); `tests/worker/env_leak.test.ts` sweeps every road as four identities |
| the env disclosure published the pipeline's key, which opened the librarian's shelf, persona and dials | a static secret shared by the worker (`MERECAT_INGEST_KEY`) and the runners (`MC_INGEST_KEY`) — a worker that holds a pipeline key can lose it | the pipeline holds no key: each job's GitHub OIDC token, checked by `oidc.ts` against `Domain.Pipeline`; the persona and dials only from the `librarian-config` job a reviewer approved |
| the first leak sweep was green while proving nothing for 114 of 129 routes | it set `ALLOWED_ORIGINS` to a sentinel, so every POST stopped at the origin gate | the sweep keeps the gates real and holds reach floors; `sweep_control.test.ts` shows each detector firing |
| every Build fails at *Set up job* the moment SHA pinning is required | GitHub's own `upload-pages-artifact` composite references `upload-artifact@v4` by tag internally; the policy applies to nested references | the composite is inlined (tar + pinned upload named `github-pages`) — prefer plain actions over composites under this policy |
| a Dependabot PR whose Build was red was merged with the ordinary button, and the Build on `main` went red with it (2026-10-09, qrcode-generator 2.0 moved its file) | nothing required a check: `main` had no rule at all | the `main` ruleset: a PR, three required checks from GitHub Actions, no bypass |
| a change made in a commit whose Build was cancelled by a newer merge could ship stale | the diff ran from the previous push, not from what the site cache held | the diff runs from the cache's own commit (`site-2-<sha>`, a `lookup-only` restore) |
| a wrangler bump never deployed; the fix touched `scripts/` and Workers did not run | the deploy was path-filtered on the push's own diff | `scope` diffs from the last successful deploy (`scripts/ci_scope.py`) |
| a new article's comments switch would not stay on | `Domain.Writings` (the worker's whitelist) is generated from `content/`, outside the old filter | `scope` compares the writings at both ends; `test_ci_scope.py` walks the import graphs |
| four Dependabot PRs' Workers checks cancelled each other in seconds | one global concurrency group: a newer pending run cancels the older pending one | a pull request's runs are their own group (`workers-pr-<ref>`, `terraform-pr-<ref>`) |
| merecat went red after every burst of merges ("the Build of X ended with: completed cancelled") | its commit's Build was cancelled by a newer merge's | it follows the newer Build on `main` that carries its commit |

---

## 10. Exceptions — done by hand, on purpose, with the reason

1. **Worker secrets** — `wrangler secret put`; a secret does not belong in git or CI.
2. **The pipeline's own credentials for the librarian** — the ingest is a job since
   2026-09-10 (§2.5) and holds no key for the worker since 2026-09-17 (GitHub OIDC); what
   remains is minted by hand like every other: the private shelf's deploy key pair
   (`ssh-keygen`; the private half a secret, the public half a variable Terraform declares on
   the private repository), the private repository's dispatch PAT, and the dev box's
   `OPS_REPORT_KEY` (`wrangler secret put`, mirrored in `ci.env`). `make librarian` survives as
   the hand road, with an admin's key.
3. **The bootstrap secrets and the state bucket** — `gh secret set` for the five secrets;
   `merecatholicity-tfstate` unmanaged. A credential cannot be minted by the automation it
   authorises; a state store cannot manage itself.
4. **The PAT and the org's PAT policy** — GitHub offers no API for either; browser-only
   owner acts (Administration/Environments/Variables/Pages RW on the two repos; org allows
   fine-grained PATs; expiry not required). **The org's deploy-key policy** is an API
   toggle with no Terraform resource: `deploy_keys_enabled_for_repositories` was `false`
   (the private shelf's key failed with "Deploy keys are disabled for this repository") and
   was set `true` on 2026-09-10 with `gh api -X PATCH /orgs/merecatholicity
   -F deploy_keys_enabled_for_repositories=true`. Flip it back and the merecat workflow
   loses the shelf (skips it; never prunes).
5. **Email Routing settings** — provider decoder bug (#7301/#7302/#7304); its DNS is managed.
6. **R2 custom-domain bindings** (`audio.`, `files.`) and **the TURN key** — no provider
   import; declaring would create duplicates. **Vectorize** — no resource at all.
7. **One-off uploads** — the KJV audio (3.26 GB) and the private-shelf tarball.
8. **Headless verification against production** (`webtest/`) — Bot Fight Mode 403s a
   runner; it runs from the dev box after a deploy.
9. **A history rewrite** — deliberate, backed-up, owner-authorised (last: 2026-09-09,
   554 → 153 MB); never automated. Every pre-rewrite sha is gone; re-clone, don't pull.
10. **The private-shelf repo's scanning and branch rules** — GHAS is paid on private
    repositories, and so are rulesets (the API answers 403); its pushes run no checks to
    require in any case.
11. **The emergency door on the `main` ruleset** — it has no bypass actor, deliberately. When
    the gates themselves are broken and the fix cannot pass them, the owner sets the ruleset's
    enforcement to *Disabled* (Settings → Rules, or `gh api -X PUT
    repos/merecatholicity/merecatholicity.com/rulesets/<id> -f enforcement=disabled`), merges
    the fix's pull request, and sets it back — the next Terraform plan shows the drift if that
    was forgotten. Never a bypass actor added quietly. (Until 2026-10-09 `main` had no rule at
    all: the push was the deploy.)
12. **A rollback or a staged rollout from the dev box** (`make worker-rollback`,
    `make worker-stage`, `make worker-promote`) — the emergency hand roads of §12; the CI
    dispatch is the road (the build of record). A rollback is always followed by a
    `git revert` shipped as a pull request. **The nightly headless run** (`make nightly-install`) runs on the dev
    box for the same reason as 8, and reports through the ops door. It judges with MAIN's kit,
    fetched and rebuilt in `local/nightly-kit` every run (2026-10-07), so a merged change to
    `webtest/` reaches the next night with no pull on the box; the box's checkout is the door.
13. **D1 read replication on the comments database** (2026-09-17, owner-authorised) —
    `terraform/d1.tf` declares `read_replication.mode = "auto"`, but the Terraform token
    holds D1 Read only (by design: it cannot write D1), so its apply failed with "failed to
    make http request". The setting was applied once with the workers token (`PUT
    /accounts/{id}/d1/database/{id}` with `{"read_replication":{"mode":"auto"}}`); the plan
    then read *No changes*. A future change to any D1 database setting meets the same wall:
    either apply it this way, written here, or give the Terraform token D1 Edit first.

---

14. **`TURN_KEY_SECRET` and `CF_USAGE_TOKEN` were NOT rotated after the 2026-09-17 env
    disclosure** — the owner's call, made on the evidence and recorded here rather than
    re-argued. The other four worker secrets were rotated that day (§4). These two need
    permissions no CI token holds (Realtime/Calls edit; API-token write), and the measured
    picture was: **TURN relayed egress 0.000 GB this month**, nil on every day of it, so the
    leaked TURN key had not been used; the usage token is read-only account analytics.
    Un-measurable, and stated as such: whether anything ever fetched the leaking endpoint —
    no token here reads zone HTTP analytics, and the free plan would not retain the six-week
    window anyway. **What makes the decision safe is the daily check**, not luck: `turn.egress`
    is a metered row against the 1,000 GB free pool, so abuse speaks at 800 GB — inside the
    free pool, with 200 GB of headroom before a charge (the check runs 23:30 UTC, so a burst
    inside one day is the gap). Revisit if that meter ever moves off zero.
15. **A fork's workflows wait for the owner's approval** (2026-10-09) — `gh api -X PUT
    repos/merecatholicity/merecatholicity.com/actions/permissions/fork-pr-contributor-approval -f
    approval_policy=all_external_contributors`. GitHub's default, `first_time_contributors`,
    approves a contributor's runs for ever once one of their pull requests has merged; this asks
    every time anyone without write access opens one. The github provider has no resource for it
    (6.13), so it is set by hand, written here, and verified with the GET in §8.

## 11. Anti-drift checklist — what to update when you add…

- **a workflow or a step** → its header comment, this document (§2), the README table; a
  workflow a pull request or a merge runs → `pr-report.yml`'s `workflows:` list (the test
  holds it).
- **a required check** → the `main` ruleset's `required_check` (pinned to app 15368), and its
  workflow runs on EVERY pull request — no path filter; a job that may skip skips by its `if`,
  and one with `needs` carries `!cancelled()` so a failed need never skips it into a pass.
- **an input a worker is built from** (a file outside its directory, a generator) →
  `scripts/ci_scope.py`'s lists; `test_ci_scope.py` walks both import graphs.
- **a secret or variable** → §4 here, `terraform/README.md`, `ci.env`, and — for a
  variable — `github.tf` (`github_actions_variable`); a secret is set by hand and *named*
  in the workflow's header comment.
- **an infrastructure object** (DNS, bucket, rule, environment, repo setting) → declare it
  in `terraform/` (import block if it already exists) **in the same change**, or write
  down that you did not and why (§10).
- **a migration** → next number, additive, `make schema-snapshot`.
- **a generated file under `docs/`** → `.gitignore` + `tests/py/test_docs_sources.py`'s
  `buildable()`; a **hand** file → the `!docs/…` exception.
- **a corpus source or a regenerated `*-body.tex`** → `scripts/sources.py manifest`, `pack`,
  `publish` (the dev box's `gh`, repo scope — before the manifest is committed), then commit
  `resources/SOURCES.json`; never `git add` the file itself (`.gitignore` refuses;
  `tests/py/test_sources_manifest.py` too). The build fetches (`make fetch-sources`).
- **a published PDF** → it must come from a make target (or `resources/docs-src/` +
  `mirrored-pdfs`); never upload something no target can rebuild.
- **a gated environment** → create it via the API with its reviewers *before* any workflow
  names it; then import.
- **a deploy-mechanism change** → audit every trigger (rule 9 above).
- **a new place the librarian reads from** (a source directory, a generator) → the
  `paths:` list in `merecat.yml`, or a change there never rebuilds the shelf.
- **a cron** → `wrangler.jsonc` `triggers`, `usagecalc.ts` `cronsUsed`, a step list in
  `index.ts` run through `ops.ts` (`runChain`), `Domain.Ops.staleAfter` for its heartbeat,
  CLAUDE.md's count. Five per account on the free plan; four are in use.
- **a worker route** (2026-09-17) → its own commit; a `ROUTE_HINTS` entry (or seed) in
  `tests/_support/sweep.ts` until `env_leak.test.ts` sees it answer someone with success;
  `node scripts/response_shapes.ts --write` and a read of the diff; its `{ok, …}` shape in
  `comments-worker/API.md` (a GET is held to it by `test_api_parity.py`, which is documenting
  by calling); a list it always answers goes into `Domain.Wire`; `/security-review` before a
  public one ships.
- **a workflow job that calls the worker** → no stored key: `id-token: write` on that job
  alone (never the workflow), its door in `Domain.Pipeline` (`workflowOf`, and an environment
  if a reviewer must approve), the job in `tests/py/test_pipeline_workflows.py`'s `DOOR_JOBS`.
- **a worker secret** → nothing to register: the egress guard scans every env string that is
  not in `env.ts` `PUBLIC_VARS`. **A public var** → `PUBLIC_VARS` and the Env's vars section
  (the egress test holds both to `wrangler.jsonc`).
- **a webtest suite** → `SUITES` in `scripts/webtest_nightly.py` if it is read-only, then
  `make nightly-baseline` (it measures in the checkout that adds the suite) and commit
  `webtest/nightly_baseline.json`; the night runs it from main once it merges.
- **an inline `<script>`** (there are two: the anti-flash script every page carries and
  turnstile.html's bridge) → its hash in the CSP: `python3 scripts/csp_hashes.py`, the value in
  `terraform/rulesets.tf`; `tests/py/test_csp.py` refuses a policy that does not match.
- **a toolchain version** → `tests/_support/toolchain.json` (the tarball's and the binary's
  sha256 from the release, cross-checked against a known copy), `make toolchain`; both workflows'
  caches follow the pin file. **A JS dependency** → `npm install` (the lockfile is committed; exact
  for anything whose bytes ship); Dependabot proposes the rest weekly; `npm audit` stays at zero.
- **a passage of the long-form reference** → append it to `docs/architecture/log/<this
  month>.md` under its `## section` heading (a bullet, a **bold lead-in**, a date, 100
  columns — `scripts/infra_index.py --wrap`), then `scripts/infra_index.py --write`; the
  test refuses a stale index, a duplicated lead-in or an unwrapped line.

*Written 2026-09-09, the day the pipeline took over. If this document and the workflows
disagree, the workflows are right and this document is a bug — fix it in the same commit.*

---

## 12. Rollback and staged rollout — the drill (2026-09-16)

**Why a drill.** Until 2026-09-16 no rollback had ever been performed and every deploy went
to 100% of traffic at once. Cloudflare keeps the last hundred uploaded Versions of a Worker;
a rollback is a re-pointing of traffic at one of them — seconds, no build — and a staged
rollout is the same mechanism with a split. Both were exercised on production the day this
section was written; the record is below.

**The worker — roll back.**

```sh
make worker-rollback                # to the previous Version; VERSION=<id> for another
# = scripts/worker_rollback.sh: `wrangler deployments status --json` (the current),
#   `wrangler versions list --json` (the candidates), `wrangler rollback <id> -y`, a probe
git revert <sha> && scripts/ship.sh # ALWAYS — or the next merge re-deploys the bad Version
```

Refusals, both wrangler's: across a **Durable Object class migration** (`BoardHub`/`ChatRoom`
have v1/v2 migrations — a rollback that crosses one is refused; a `git revert` shipped as a
pull request is the road), and when a **binding** the target Version needs is gone. A rollback undoes **no D1
migration**: migrations are additive by law, so the older worker runs against the newer schema.
Verify: `curl -s "https://merecatholicity.com/api/comments/config?probe=$RANDOM"` → `ok:true`
and the `apiVersion` you expect; `webtest/test_worker_reads.py`; the Health card.

**The worker — stage, then promote.**

```sh
gh workflow run workers.yml -f mode=stage -f percent=10     # a Version, 10% of traffic
gh workflow run workers.yml -f mode=promote                 # 100% to the newest Version
# hand roads (emergencies): make worker-stage PERCENT=10 · make worker-promote · make worker-status
```

When: a DM envelope/roster, hub or call change no webtest covers. A staged Version does not
update triggers or routes (`wrangler triggers deploy` after a cron change); a split across a
DO class migration is refused. A staged Version that misbehaves: `make worker-rollback
VERSION=<the current id the stage printed>`.

**The site.** `git revert <sha>` shipped as a pull request (`build.yml` redeploys on the merge). The Pages artifact is kept one
day (`retention-days: 1`), so re-running an old Build is not a rollback. **Terraform:** `git
revert` shipped as a pull request, approve the plan (§3). **A migration** cannot be rolled back — it is additive;
a retirement is its own dated migration (CLAUDE.md, the retirement cadence).

**The drill record.**

| Act | Command | Result | Time |
|---|---|---|---|
| roll back | `make worker-rollback` | fe21d23b → c0148468 (the A3 Version); `/config` 200, `apiVersion` 1 | `wrangler rollback` 5 s; 16.6 s wall with the listings and the probe |
| roll forward | `make worker-rollback VERSION=fe21d23b…` | c0148468 → fe21d23b; `/config` 200 | 4 s; 11.0 s wall |
| stage 10% | `gh workflow run workers.yml -f mode=stage -f percent=10` | a Version uploaded from CI (5cb88e6a…), `deployments status`: 10% → 5cb88e6a, 90% → fe21d23b | the run 3 min 20 s (gates + upload + split) |
| promote | `gh workflow run workers.yml -f mode=promote` | 100% → 5cb88e6a (the staged Version); `/config` 200 | the run 3 min 10 s |
| ops-watch green | `gh workflow run ops-watch.yml` | success — the heartbeat table in the job summary, `ok: true` | ~40 s |
| ops-watch red | `gh workflow run ops-watch.yml -f host=https://nowhere.invalid` | failure, as designed (the door did not answer 200) — the red path proven | ~40 s |

