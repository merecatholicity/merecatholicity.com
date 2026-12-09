/* merecat's master switch on the client (2026-12-03).
 *
 * The worker refuses every member-facing merecat road while the switch is off
 * (tests/worker/merecat_switch.test.ts runs them). What the client must not do
 * is OFFER what cannot be had, and every surface that offers merecat decides
 * before any fetch, from the mirror app/merecat_on.ts keeps. What would break
 * silently:
 * - the mirror's absent value disagreeing with the kernel's default, so a
 *   fresh browser shows a tab the server will refuse (or hides one it opens);
 * - the page script's own reader (deeplink.ts is built unbundled and cannot
 *   import the module) drifting from the key or the value;
 * - one surface forgetting to ask: the tab, the @ picker, the reader's chip,
 *   the library's line, the page itself. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as M from '../../purescript/output/Domain.Merecat/index.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

/* A browser's two globals, enough for the mirror. */
function browser() {
  const store = new Map<string, string>();
  const events: Array<{ type: string; on: boolean }> = [];
  (globalThis as any).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
  };
  (globalThis as any).CustomEvent = class { type: string; detail: any; constructor(t: string, i: any) { this.type = t; this.detail = i && i.detail; } };
  (globalThis as any).document = { dispatchEvent: (e: any) => { events.push({ type: e.type, on: e.detail.on }); return true; } };
  return { store, events };
}

test('the mirror reads absent as the kernel default, and says when it changes', async () => {
  const { store, events } = browser();
  const m = await import('../../app/merecat_on.ts');
  assert.equal(m.merecatOn(), M.switchDefault, 'a fresh browser must agree with a fresh database');
  assert.equal(m.merecatOn(), false);
  m.merecatMirror(true);
  assert.equal(store.get(m.MERECAT_MIRROR), '1');
  assert.equal(m.merecatOn(), true);
  m.merecatMirror(true);
  m.merecatMirror(false);
  assert.equal(store.has(m.MERECAT_MIRROR), false, 'off is the absent mirror');
  assert.equal(m.merecatOn(), false);
  assert.deepEqual(events, [{ type: 'mc-merecat-change', on: true }, { type: 'mc-merecat-change', on: false }],
    'one event per real change, so the bars redraw without a reload');
  (globalThis as any).localStorage = { getItem: () => { throw new Error('blocked'); } };
  assert.equal(m.merecatOn(), false, 'blocked storage reads off');
});

test("the reader's chip reads the same mirror the module writes", async () => {
  const m = await import('../../app/merecat_on.ts');
  const dl = read('pagejs', 'deeplink.ts');
  assert.ok(dl.includes(`localStorage.getItem("${m.MERECAT_MIRROR}") === "1"`), 'deeplink.ts must read the mirror by its key, "1" = on');
  assert.equal(m.MERECAT_MIRROR, 'mc-merecat');
  assert.equal(m.MERECAT_CHANGE, 'mc-merecat-change');
  assert.ok(/function onSelection\(\) \{\s*if \(!isCorpus\(\) \|\| !merecatOn\(\)\) \{ hideChip\(\); return; \}/.test(dl),
    'the "Ask merecat" chip must not show while merecat is off');
});

test('every surface that offers merecat asks the switch first', () => {
  const bits = read('app', 'chromebits.ts');
  assert.ok(/\(t\.key !== 'merecat' \|\| cat\)/.test(bits) && /cat = merecatOn\(\)/.test(bits),
    'visibleTabs must drop the Merecat tab while the switch is off');
  assert.ok(/TAB_CHANGES = \['mc-social-change', MERECAT_CHANGE\]/.test(bits), 'the bars redraw on either switch');
  const chrome = read('app', 'appchrome.ts');
  assert.equal((bits.match(/for \(const e of TAB_CHANGES\) document\.addEventListener/g) || []).length
    + (chrome.match(/for \(const e of TAB_CHANGES\) document\.addEventListener/g) || []).length, 2,
    'the phone tab bar and the desktop rail both listen');
  const comp = read('client', 'composer.ts');
  assert.ok(/catOn = localStorage\.getItem\('mc-merecat'\) === '1'/.test(comp) && /if \(catOn && dmScore\(q, 'merecat'\) > 0\)/.test(comp),
    'the @ picker offers the librarian only while it is on (client/ reads the mirror, never imports the shell)');
  assert.ok(/\$\{merecatOn\(\)[\s\S]{0,140}\? html`<p class="mc-lib-intro mc-lib-ai">/.test(read('app', 'views', 'library.ts')),
    "the library's line about the librarian shows only while it is on");
});

test('the page asks /config before anything renders, and off is "No such page."', () => {
  const c = read('client', 'comments.ts');
  const i = c.indexOf("if (page === 'merecat-ai.html') {");
  assert.ok(i > 0);
  const branch = c.slice(i, c.indexOf("if (page === 'feed.html')", i));
  assert.ok(/merecatCfg\(\)\.then\(function \(on: boolean\) \{\s*section\.textContent = '';\s*if \(!on\) return viewNoSuchPage\(\);/.test(branch),
    'off must answer before the join prompt or the chat view');
  assert.ok(branch.indexOf('viewNoSuchPage') < branch.indexOf("lazyView('merecat'"));
  assert.ok(/d\.merecat\.enabled === true/.test(c), 'only an explicit yes from the worker is on (a worker that predates the switch reads off)');
  /* the client writes the mirror the shell's module reads: same key, same value, same event */
  assert.ok(/if \(on\) localStorage\.setItem\('mc-merecat', '1'\); else localStorage\.removeItem\('mc-merecat'\);/.test(c));
  assert.ok(/new CustomEvent\('mc-merecat-change'/.test(c));
  assert.ok(/socialCfg\(\);\s*merecatCfg\(\);/.test(c), 'every platform page refreshes the mirror, off the same cached /config read');
});

test('the admin slider writes the key the worker allows, read through the kernel', () => {
  const a = read('app', 'views', 'admin_merecat.ts');
  const kit = read('app', 'views', 'admin_kit.ts');
  assert.ok(/merecatSwitchOnFrom\(s\.merecat_enabled\)/.test(a), 'the slider shows the stored value as the kernel reads it');
  assert.ok(/on \? 'merecat is on' : 'merecat is off'/.test(a), 'the slider label reflects whether merecat is currently on or off');
  assert.ok(/key:\s*'merecat_enabled'[\s\S]*?write:\s*\(v\)\s*=>\s*\(v\s*\?\s*'1'\s*:\s*'0'\)/.test(a), 'and the save sends 1 or 0');
  assert.ok(/adminWrite\(this\.kit,\s*'\/admin\/settings',\s*\{\s*set:\s*dirtySet\s*\}\)/.test(a), 'saves through /admin/settings');
  assert.ok(/localStorage\.setItem\('mc-merecat', '1'\)/.test(a)
    && /localStorage\.removeItem\('mc-merecat'\)/.test(a)
    && /document\.dispatchEvent\(new CustomEvent\('mc-merecat-change', \{ detail: \{ on \} \}\)\)/.test(a),
    'syncs the client mirror and dispatches mc-merecat-change on save');
  assert.ok(/switchRow\(this\._masterCard,\s*\{[\s\S]*?key:\s*'merecat_enabled'/.test(a), 'uses the kit switchRow primitive');
  assert.ok(/role="switch"/.test(kit), 'switchRow announces the control as role="switch"');
  assert.ok(/confirmOff:/.test(a), 'turning merecat off asks for confirmation before saving');
});

/* "There should be no mention of merecat anywhere if its gated" (2026-12-03).
   The served page is the same document whether the switch is on or off, so it
   carries no name, no description and no index entry; the client names it
   only after /config says merecat is on. The dead nav list names it nowhere. */
test('the served page names no librarian until the client knows it is on', () => {
  const page = read('docs', 'merecat-ai.html').replace(/merecatholicity/g, '').replace(/merecat-ai\.html/g, '');   // its own address (the canonical) is no mention
  assert.doesNotMatch(page, /merecat|librarian|🐈/i, 'the static merecat-ai.html');
  assert.match(page, /<meta name="robots" content="noindex">/, 'kept out of the sitemap and the index');
  const shell = read('app', 'shell.ts');
  assert.match(shell, /'merecat-ai\.html': \{ h1: 'Mere Catholicity', title: 'Mere Catholicity' \}/, "the shell's instant paint");
  const cfg = read('client', 'comments.ts');
  const named = cfg.indexOf("h1.textContent = 'Ask Merecat'");
  assert.ok(named > 0 && cfg.lastIndexOf('if (!on) return viewNoSuchPage();', named) > cfg.lastIndexOf('merecatCfg().then', named),
    'the name goes on only after the switch is read');
  for (const f of [['scripts', 'nav.yml'], ['partials', 'nav.html']]) {
    assert.doesNotMatch(read(...f).replace(/merecatholicity/g, ''), /merecat/i, f.join('/'));
  }
});
