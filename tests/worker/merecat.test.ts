/* The librarian's config chain, held in shape.
 *
 * merecat's dials live in the LIBDB `config` table, written through
 * POST /api/merecat/config and read by merecatConfig(). Until 2026-09-10 that
 * chain had no kernel rule, no allowlist map, no coercion and no test — a
 * strict downgrade from app_settings. These are source-text drift guards, the
 * turnstile.test.ts idiom: they read the worker and assert the RULE, so a
 * later edit that reintroduces a literal, a raw write or a hardcoded
 * temperature fails here rather than in production.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lib = readFileSync(join(root, 'comments-worker', 'src', 'lib.ts'), 'utf8');
const index = routesSource();
const durable = readFileSync(join(root, 'comments-worker', 'src', 'durable.ts'), 'utf8');
import { clientAll } from '../_support/client.ts';
import { routesSource } from '../_support/worker_src.ts';
const client = clientAll();
const uncommented = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"])\/\/.*$/gm, '$1');

test('the defaults come from the kernel, never a literal', () => {
  const d = lib.slice(lib.indexOf('export const MERECAT_DEFAULTS'), lib.indexOf('export function merecatReasoningView'));
  assert.ok(/temperature: Merecat\.temperatureDefault/.test(d), 'temperature must default through Domain.Merecat');
  assert.ok(/band_weights: Merecat\.bandWeightsCsv\(Merecat\.bandWeightsDefault\)/.test(d), 'band weights must default through Domain.Merecat');
  assert.ok(/reasoning_on: Merecat\.reasoningDefaults\.on/.test(d) && /reasoning_default: Merecat\.reasoningDefaults\.deflt/.test(d)
    && /reasoning_max: Merecat\.reasoningDefaults\.max/.test(d) && /mention_effort: Merecat\.reasoningDefaults\.mention/.test(d),
    'the four reasoning dials must default through Domain.Merecat');
  assert.ok(/quota_guard_on: Merecat\.quotaGuardDefaults\.on \? 1 : 0/.test(d) && /quota_guard_pct: Merecat\.quotaGuardDefaults\.pct/.test(d),
    'the budget guard must default through Domain.Merecat (on, at 95)');
});

test('every dial is read through the kernel, so a bad row yields its default', () => {
  const r = lib.slice(lib.indexOf('export async function merecatConfig('), lib.indexOf('merecatConfigCache.at = Date.now()'));
  for (const k of ['mention_effort', 'reasoning_default', 'reasoning_max']) {
    assert.ok(new RegExp(`r\\.k === '${k}'\\) cfg\\.${k} = Merecat\\.effortParse\\(`).test(r), `${k} must be parsed by Merecat.effortParse`);
  }
  assert.ok(/r\.k === 'reasoning_on'\) cfg\.reasoning_on = Merecat\.reasoningOnFrom\(/.test(r), 'reasoning_on must read through Merecat.reasoningOnFrom');
  assert.ok(/r\.k === 'temperature'\) cfg\.temperature = Merecat\.temperatureFrom\(/.test(r), 'temperature must read through Merecat.temperatureFrom');
  assert.ok(/r\.k === 'band_weights'\) cfg\.band_weights = Merecat\.bandWeightsCsv\(Merecat\.bandWeightsFrom\(/.test(r), 'band_weights must read through the kernel and be stored normalised');
  assert.ok(/r\.k === 'quota_guard_on'\) cfg\.quota_guard_on = Merecat\.quotaGuardOnFrom\(/.test(r), 'the guard switch must read through the kernel (default-on polarity)');
  assert.ok(/r\.k === 'quota_guard_pct'\) cfg\.quota_guard_pct = Merecat\.quotaGuardPctFrom\(/.test(r), 'the guard line must read through the kernel (10..99)');
  assert.ok(!/backend|failover/.test(uncommented(r)), 'the retired backend/failover keys must not come back');
});

test('the write is an allowlist MAP with coercion, and only the kernel dials are in it', () => {
  const m = index.slice(index.indexOf('const MERECAT_CONFIG_KEYS'), index.indexOf('async function handleMerecatConfigSet'));
  const keys = [...m.matchAll(/^  ([a-z_]+): \(v\) =>/gm)].map((x) => x[1]).sort();
  assert.deepEqual(keys, ['band_weights', 'config_file_hash', 'global_daily', 'last_ingest', 'last_ingest_by', 'max_tokens', 'mention_effort', 'model',
    'persona_file_hash', 'quota_guard_on', 'quota_guard_pct', 'reasoning_default', 'reasoning_max', 'reasoning_on', 'temperature',
    'topk', 'user_cap_on', 'user_daily'].sort());
  assert.ok(/quota_guard_pct: \(v\) => String\(Merecat\.quotaGuardPctFrom\(/.test(m), 'the line is stored only as the kernel would read it');
  assert.ok(/quota_guard_on: \(v\) => \(String\(v\) === '0' \|\| String\(v\) === 'false'\) \? '0' : '1'/.test(m), 'only an explicit no switches the guard off');
  for (const k of ['mention_effort', 'reasoning_default', 'reasoning_max']) assert.ok(new RegExp(`${k}: \\(v\\) => Merecat\\.effortParse\\(`).test(m), k);
  assert.ok(/temperature: \(v\) => String\(Merecat\.temperatureFrom\(/.test(m));
  assert.ok(/band_weights: \(v\) => Merecat\.bandWeightsCsv\(Merecat\.bandWeightsFrom\(/.test(m));
  const h = index.slice(index.indexOf('async function handleMerecatConfigSet'), index.indexOf('async function handleMerecatConfigSet') + 1400);
  assert.ok(/for \(const k of Object\.keys\(MERECAT_CONFIG_KEYS\)\)/.test(h) && /put\(k, MERECAT_CONFIG_KEYS\[k\]\(cfg\[k\]\)\)/.test(h),
    'the endpoint must write only allowlisted keys, each through its coercion');
});

test('the ChatRoom clamps every ask: the switch first, then the ceiling', () => {
  const f = lib.slice(lib.indexOf('export function merecatEffortFor'), lib.indexOf('export function merecatThinkSuffix'));
  assert.ok(/if \(!cfg\.reasoning_on\) return 'off';/.test(f), 'reasoning off means off, whatever was asked');
  assert.ok(/Merecat\.effortClamp\(String\(cfg\.reasoning_max\)\)\(Merecat\.effortParse\(String\(cfg\.reasoning_default\)\)/.test(f),
    'the reader\'s level is parsed against the default and clamped to the ceiling');
  const ask = durable.slice(durable.indexOf('async #ask('), durable.indexOf('async #generate('));
  assert.ok(/const effort = merecatEffortFor\(cfg, m\.instant \? 'off' : m\.effort\);/.test(ask), 'the ask frame\'s effort is a request the DO clamps');
  assert.ok(!/String\(m\.effort \|\| 'high'\)/.test(ask), 'the raw effort must never be stored as the level');
});

test('the prompt closes with /think and a directive, or /no_think', () => {
  const s = lib.slice(lib.indexOf('export function merecatThinkSuffix'), lib.indexOf('export function merecatHeadroom'));
  assert.ok(/Merecat\.effortThinks\(String\(effort\)\)/.test(s) && /\/think'/.test(s) && /'\/no_think'/.test(s));
  /* the level is the LAST parameter and defaults to off; its neighbours' types
     are not the law (the Env typing pass, 2026-09-17) */
  assert.ok(/export async function merecatPrompt\([^)]*effort[^)]*= 'off'\)/.test(lib),
    'merecatPrompt must take the level and default to off');
  const code = uncommented(lib);
  assert.equal([...code.matchAll(/\/no_think/g)].length, 2, 'only the suffix helper and the fold (which never reasons) may name /no_think');
});

test('temperature and headroom ride every model call from the config, not a literal', () => {
  const gen = uncommented(durable.slice(durable.indexOf('async #generate('), durable.indexOf('async #emit') > 0 ? durable.indexOf('async #emit') : durable.length));
  /* `this.gen` or the local alias #generate takes of it (2026-09-17, the typing
     pass): the law is the SOURCE of the level and the temperature, not the name
     the generation object goes by inside one method. */
  assert.ok(/max_tokens: cfg\.max_tokens \+ merecatHeadroom\((?:this\.)?gen\.effort\), temperature: cfg\.temperature/.test(gen),
    'the ask must add the level\'s headroom and use the configured temperature');
  assert.ok(/merecatPrompt\(this\.env, q, history, summary, cfg, (?:this\.)?gen\.effort\)/.test(gen), 'the prompt must be built at the clamped level');
  assert.ok(/effort: (?:this\.)?gen\.effort/.test(gen), 'the meta frame must tell the reader the level that actually ran');
  const mention = uncommented(lib.slice(lib.indexOf('const mentionEffort = merecatEffortFor(cfg, cfg.mention_effort);'), lib.indexOf('answer = merecatFinishAnswer(answer, sources);')));
  assert.ok(/max_tokens: 900 \+ merecatHeadroom\(mentionEffort\), temperature: cfg\.temperature/.test(mention));
  assert.ok(!/temperature: 0\.35/.test(uncommented(durable)) && !/temperature: 0\.35/.test(uncommented(lib)), 'no ask or mention may hardcode the temperature');
});

test('the search leg weights the bands from the config, through the kernel', () => {
  const r = lib.slice(lib.indexOf('export async function merecatRetrieve'), lib.indexOf('export async function merecatPrompt'));
  assert.ok(/Merecat\.bandCaseSql\(Merecat\.bandWeightsFrom\(String\(cfg\.band_weights \|\| ''\)\)\)/.test(r), 'the CASE must be built from cfg.band_weights');
  assert.ok(!/WHEN 1 THEN 1\.6/.test(uncommented(r)), 'the hardcoded ladder is back');
  assert.ok(/export const MERECAT_RV = (1[6-9]|[2-9]\d);/.test(lib), 'MERECAT_RV must be bumped for the retrieval change');
});

test('the client is told, so the selector can show only what is allowed', () => {
  assert.ok(/reasoning: merecatReasoningView\(cfg\)/.test(index), '/usage and /backends must carry the reasoning view');
  assert.ok(index.split('reasoning: merecatReasoningView(cfg)').length >= 3, 'both /usage and /backends');
  const c = client.slice(client.indexOf('function offerModes('), client.indexOf('function renderQuota('));
  assert.ok(/if \(!r \|\| !r\.on\) \{ modeRow\.hidden = true; return; \}/.test(c), 'the selector hides when the admin has reasoning off');
  assert.ok(/core\.merecatEffortClamp\(cap, lv\) === lv/.test(c), 'the selector offers nothing above the ceiling');
  assert.ok(/a\.effort = mode;/.test(client) && !/a\.instant = true/.test(client), 'the ask frame sends the level, and the retired instant flag is gone');
});

test('the pipeline\'s doors: the three librarian endpoints and the ops report door take a GitHub job\'s token, and nothing else does', () => {
  /* who each door admits is RUN in tests/worker/pipeline.test.ts; this holds
     which handlers open through the pipeline gate (oidc.ts, 2026-09-17) */
  const gate = readFileSync(join(root, 'comments-worker', 'src', 'oidc.ts'), 'utf8');
  assert.ok(/if \(auth !== null\) \{[\s\S]*?return door \? \{ road: 'oidc', door \} : null;\s*\}/.test(gate), 'a bearer is judged alone, never beside a key');
  assert.ok(/diff \|= a\[i\] \^ b\[i\]/.test(gate), 'the keys are compared in constant time');
  for (const [fn, doors] of [['handleMerecatWorks', "['ingest']"], ['handleMerecatIngest', "['ingest']"], ['handleMerecatConfigSet', "['config', 'ingest']"]]) {
    const h = index.slice(index.indexOf('async function ' + fn + '('), index.indexOf('async function ' + fn + '(') + 300);
    assert.ok(h.includes('await pipelineGated(request, env, ' + doors + ');'), fn + ' opens through the pipeline gate for ' + doors);
  }
  const ops = index.slice(index.indexOf('async function handleOpsReport('), index.indexOf('async function handleOpsReport(') + 500);
  assert.ok(ops.includes("await pipelineCaller(request, env, String(data.key || ''), ['probe'], { reportKey: true });"), 'the ops door: the watchdog\'s token or the nightly\'s key');
  const gates = [...index.matchAll(/pipelineGated\(request, env|pipelineCaller\(request, env/g)].length;
  assert.equal(gates, 4, 'exactly the three librarian endpoints and the ops report door open for the pipeline');
  assert.ok(!/requireIngest|ingestGated/.test(lib + index), 'the static-key gate is gone');
  /* the router (serve.ts hands it every request since 2026-09-17) */
  const f = index.slice(index.indexOf('async function route(request: Request'), index.indexOf('for (const r of ROUTES)'));
  assert.ok(f.length > 100, 'the router is where the front doors are decided');
  assert.ok(/url\.hostname\.endsWith\('\.workers\.dev'\)/.test(f) && /INGEST_DOORS\.indexOf\(path\) !== -1/.test(f),
    'workers.dev must serve only the ingest doors');
  assert.ok(/INGEST_DOORS = \['\/api\/merecat\/works', '\/api\/merecat\/config', '\/api\/merecat\/ingest', '\/api\/comments\/ops\/report'\]/.test(index),
    'the three librarian doors and the ops report door (2026-09-16) are the ingest doors');
  const wr = readFileSync(join(root, 'comments-worker', 'wrangler.jsonc'), 'utf8');
  assert.ok(/"workers_dev": true/.test(wr) && /"preview_urls": false/.test(wr), 'the workers.dev route is declared, previews are not');
});

test('the budget guard binds every ask before anything is minted, admins included', () => {
  const ask = durable.slice(durable.indexOf('async #ask('), durable.indexOf('async #generate('));
  const gate = ask.indexOf('const quota = await merecatQuota(this.env, cfg);');
  assert.ok(gate > 0, 'the ChatRoom reads the guard');
  assert.ok(gate < ask.indexOf('INSERT INTO chats'), 'before the thread is minted, so a refusal leaves no empty conversation');
  assert.ok(gate > ask.indexOf("event: 'chat_caps_failed'"), 'after the count caps and outside their try');
  assert.ok(/if \(quota\.resting\) \{[\s\S]*?resting: true, quota: true, reset_in_h: quota\.reset_in_h, error: quota\.note/.test(ask),
    'the refusal names the guard and the hours');
  assert.ok(!/admin[^\n]*quota\.resting|quota\.resting[^\n]*admin/.test(ask), 'no admin bypass: the guard protects the account, not the ration');
  assert.ok(/quota: quotaPublic\(quota\)/.test(ask), 'the used object carries the member-facing slice');
  const init = index.slice(index.indexOf('async function handleMerecatAskInit('), index.indexOf('async function handleMerecatLive('));
  const g2 = init.indexOf('const quota = await merecatQuota(env, cfg);');
  assert.ok(g2 > 0 && g2 < init.indexOf('INSERT INTO chats'), 'ask-init reads the guard before minting');
  assert.ok(/resting: true, quota: true, reset_in_h: quota\.reset_in_h, error: quota\.note \}, 503,\s*\{ 'Retry-After': String\(quota\.reset_in_h \* 3600\) \}/.test(init),
    'a resting ask-init is a 503 with Retry-After');
  const mention = lib.slice(lib.indexOf('export async function merecatMentionReply'), lib.indexOf('export async function merecatMentionReply') + 3000);
  assert.ok(/if \(!refuse\) \{\s*const quota = await merecatQuota\(env, cfg\);\s*if \(quota\.resting\) refuse = quota\.note \+ seeWhen;/.test(mention),
    'a mention at the line gets the no-cost resting note, gated by an earlier refusal only, never by admin');
});

test('a resting librarian names the hours wherever the day is spent', () => {
  assert.ok(/export function merecatRestingNote\(nowMs = Date\.now\(\)\) \{\s*return Merecat\.restingNote\(Merecat\.hoursUntilUtcMidnight\(nowMs\)\);/.test(lib));
  assert.ok(/todayQ >= cfg\.global_daily\) \{\s*this\.#send\(ws, JSON\.stringify\(\{ t: 'state', phase: 'error', resting: true, error: merecatRestingNote\(\) \}\)\)/.test(durable),
    'the question cap says the hours too');
  assert.ok(/refuse = merecatRestingNote\(\) \+ seeWhen;/.test(lib), 'and so does the mention at the question cap');
});

test('the guard rides the wire, closes the box, and is set from the admin page', () => {
  assert.ok(/quota: quotaPublic\(await merecatQuota\(env, cfg\)\)/.test(index), '/usage carries the member slice');
  assert.ok(/quota: await merecatQuota\(env, cfg\)/.test(index), '/backends carries the whole view');
  const v = client.slice(client.indexOf('function applyGuard('), client.indexOf('function offerModes('));
  assert.ok(/q\.disabled = resting;\s*send\.disabled = resting;/.test(v), 'a resting guard closes the box');
  assert.ok(/if \(!isMember\(\)\) return;/.test(v), 'only a member\'s box: the identity gate owns it until then');
  assert.ok(/if \(u\.quota\) applyGuard\(u\.quota\);/.test(client) && /if \(d\.quota\) applyGuard\(\{ on: true, resting: true \}\);/.test(client),
    'every used object and every refusal feed the guard');
  const adm = readFileSync(join(root, 'app', 'views', 'admin_merecat.ts'), 'utf8');
  assert.ok(/key:\s*'quota_guard_on'[\s\S]*?write:\s*\(v\)\s*=>\s*\(v\s*\?\s*1\s*:\s*0\)/.test(adm)
    && /key:\s*'quota_guard_pct'[\s\S]*?write:\s*\(v\)\s*=>\s*clampGuardPct\(v\)/.test(adm)
    && /adminWrite\(this\.kit,\s*'\/config',\s*\{\s*config:\s*dirtySet\s*\},\s*'merecat'\)/.test(adm),
    'the admin page saves both budget guard dials through /config');
  assert.ok(/core\.merecatQuotaGuardPctFrom\(v\)/.test(adm), 'the line is clamped by the kernel before it is saved');
  assert.ok(/if \(!g\.configured\)/.test(adm) && /if \(g\.unread\)/.test(adm), 'no meter, and an unread meter, are both said out loud');
});
