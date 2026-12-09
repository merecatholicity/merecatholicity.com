/* Admin UI system invariants (Admin UI S0, 2026-12-08, docs/architecture/ADMIN_UI.md).
 * Layer-1 hermetic sweep enforcing the seven laws from ADMIN_UI.md & spec §5 + v2 D1–D12:
 *   1. Registry invariants (unique ids/hrefs, valid cat/kind, sentence-case titles <=4 words, purposes 20–140 chars).
 *   2. Doors <-> registry <-> router parity across client/admin.ts, client/merecat.ts, client/comments.ts.
 *   3. Screen-file bans (app/views/admin.ts + admin_*.ts minus kit/registry): closed adm-* primitives only,
 *      no raw form/button/style tags, no class=${/classMap/styleMap, no fetch/appConfirm/document.title/etc.
 *   4. Copy rules across admin files (PAREN_LEGACY holds pre-migration classic files until S-A / S-D).
 *   5. Danger confirm policy (static + runtime act() check), adminWrite() stampFresh(), SettingsCard drafts + draft:false.
 *   6. CSS invariants (no .adm- in main.css; ADMIN_CSS has zero hex, zero !important, 600px + kb-open rules)
 *      + kit-level card() commit-cue check ("Applies at once" iff action card without savebar).
 *   7. Hub customElements.get filter & LEGACY_DOORS replacedBy validity (D2). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import {
  CATEGORIES,
  HUB_SCREEN,
  KINDS,
  LEGACY_DOORS,
  SCREENS,
  hubGroupsFor,
} from '../../app/views/admin_registry.ts';
import {
  ADMIN_CSS,
  SettingsCard,
  act,
  adminPage,
  adminWrite,
  card,
  empty,
  numberRow,
} from '../../app/views/admin_kit.ts';
import type { AdminKit } from '../../app/views/admin_kit.ts';

declare global {
  interface Window {
    mcNav?: (href: string, replace?: boolean) => void;
    mcSelectSheet?: (sel: HTMLSelectElement) => { refresh: () => void };
    mcRich?: { fillBody: (el: HTMLElement, body: string, plain?: boolean) => void };
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8');
const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/* Classic files swept by Test 4 copy rules; PAREN_LEGACY retired empty in S-D. */
const CLASSIC_COPY_FILES = [
  'client/admin-core.ts',
  'client/board.ts',
  'client/admin.ts',
  'client/merecat.ts',
] as const;

export const PAREN_LEGACY: ReadonlyArray<string> = [];

const PROPER_NOUNS = new Set(['merecat', 'Discord', 'Cloudflare', 'Turnstile', 'IP', 'DM']);
const CAPS_ALLOW = new Set([
  'IP', 'IPv4', 'IPv6', 'DM', 'DMs', 'AI', 'TURN', 'URL', 'UTC', 'GB', 'MB', 'KB', 'API', 'ID',
  'CDN', 'POST', 'GET', 'CSS', 'JSON', 'DOM', 'HTML', 'PWA', 'UTF', 'RGB',
]);

function flattenTemplate(t: unknown): string {
  if (t == null || typeof t === 'boolean') return '';
  if (typeof t === 'string' || typeof t === 'number') return String(t);
  if (Array.isArray(t)) return t.map(flattenTemplate).join('');
  if (typeof t === 'object' && 'strings' in (t as Record<string, unknown>)) {
    const tr = t as TemplateResult;
    let out = '';
    for (let i = 0; i < tr.strings.length; i++) {
      out += tr.strings[i];
      if (i < tr.values.length) out += flattenTemplate(tr.values[i]);
    }
    return out;
  }
  return '';
}

function screenFiles(): string[] {
  const dir = join(root, 'app', 'views');
  return readdirSync(dir)
    .filter((f) => (f === 'admin.ts' || (f.startsWith('admin_') && f.endsWith('.ts'))) && f !== 'admin_kit.ts' && f !== 'admin_registry.ts')
    .map((f) => 'app/views/' + f)
    .sort();
}

/* 1. Registry invariants */
test('1. registry: unique ids/hrefs, valid cat/kind, sentence-case titles <=4 words, purposes 20–140 chars', () => {
  assert.ok(SCREENS.length >= 14, 'registry has all admin screens');
  const ids = new Set<string>([HUB_SCREEN.id]);
  const hrefs = new Set<string>([HUB_SCREEN.href]);
  const tags = new Set<string>([HUB_SCREEN.tag]);
  const cats = new Set<string>(CATEGORIES);
  const kinds = new Set<string>(KINDS);

  const checkTitlePurpose = (entry: { id: string; title: string; purpose: string }) => {
    const words = entry.title.trim().split(/\s+/);
    assert.ok(words.length >= 1 && words.length <= 4, `${entry.id}: title <= 4 words ("${entry.title}")`);
    assert.equal(entry.title.endsWith('.'), false, `${entry.id}: title has no trailing period`);
    assert.equal(entry.title.includes('!'), false, `${entry.id}: title has no exclamation mark`);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (PROPER_NOUNS.has(w)) continue;
      if (i === 0) {
        assert.match(w, /^[A-Z][a-z]+$/, `${entry.id}: first word "${w}" is sentence-case`);
      } else {
        assert.match(w, /^[a-z]+$/, `${entry.id}: non-initial word "${w}" is lowercase unless in allowlist`);
      }
    }
    assert.ok(entry.purpose.length >= 20 && entry.purpose.length <= 140,
      `${entry.id}: purpose length ${entry.purpose.length} in 20..140`);
    assert.equal(entry.purpose.endsWith('.'), false, `${entry.id}: purpose has no trailing period`);
    assert.equal(entry.purpose.includes('!'), false, `${entry.id}: purpose has no exclamation mark`);
  };

  checkTitlePurpose(HUB_SCREEN);
  for (const s of SCREENS) {
    assert.equal(ids.has(s.id), false, `duplicate screen id: ${s.id}`);
    assert.equal(hrefs.has(s.href), false, `duplicate screen href: ${s.href}`);
    assert.equal(tags.has(s.tag), false, `duplicate screen tag: ${s.tag}`);
    ids.add(s.id);
    hrefs.add(s.href);
    tags.add(s.tag);
    assert.ok(cats.has(s.cat), `${s.id}: cat "${s.cat}" in CATEGORIES`);
    assert.ok(kinds.has(s.kind), `${s.id}: kind "${s.kind}" in KINDS`);
    assert.match(s.tag, /^mc-adm-[a-z0-9-]+$/, `${s.id}: tag starts with mc-adm-`);
    checkTitlePurpose(s);
  }
});

/* 2. Doors <-> registry <-> router parity */
test('2. doors <-> registry <-> router parity', () => {
  const adminClient = stripComments(read('client/admin.ts'));
  const merecatClient = stripComments(read('client/merecat.ts'));
  const router = stripComments(read('client/comments.ts'));

  const doorIds = new Set<string>();
  for (const m of adminClient.matchAll(/\badminScreen\(\s*'([a-z0-9-]+)'/g)) {
    doorIds.add(m[1]);
  }
  for (const m of merecatClient.matchAll(/mcViews!\.admin\(\s*section\s*,\s*[^,]+,\s*'([a-z0-9-]+)'/g)) {
    doorIds.add(m[1]);
  }

  const registryIds = new Set<string>([HUB_SCREEN.id, ...SCREENS.map((s) => s.id)]);
  for (const id of doorIds) {
    assert.ok(registryIds.has(id), `door id "${id}" must exist in admin_registry.ts`);
  }
  for (const id of registryIds) {
    assert.ok(doorIds.has(id), `registry id "${id}" must have a door in client/admin.ts or client/merecat.ts`);
  }

  const routerAdminTags: Array<[string, string]> = [
    ['IpBans', 'viewIpBans'],
    ['Settings', 'viewPlatformSettings'],
    ['Admins', 'viewAdmins'],
    ['AdminHome', 'viewAdminHome'],
    ['Discord', 'viewDiscordHooks'],
    ['Shadowbans', 'viewShadowbans'],
    ['Usage', 'viewUsage'],
    ['Audit', 'viewAudit'],
    ['MerecatAdmin', 'viewMerecatAdmin'],
    ['MerecatThread', 'viewMerecatThread'],
    ['MerecatThreads', 'viewMerecatThreads'],
  ];
  for (const [tag, fn] of routerAdminTags) {
    assert.match(router, new RegExp(`case '${tag}':\\s*return lazyView\\('(?:admin|merecat)',\\s*'${fn}'`),
      `router tag ${tag} reaches ${fn}`);
  }
  /* D11: ?users=1 is a member view, not admin — routed directly without loading client/admin.ts. */
  assert.match(router, /case 'Users':\s*return isMember\(\)\s*\?\s*window\.mcViews!\.users\(section,\s*window\.mcKit\)/,
    'Users route mounts window.mcViews.users directly without loading admin chunk (D11)');
  assert.doesNotMatch(adminClient, /\bviewUsers\b/, 'client/admin.ts no longer owns viewUsers (D11)');
  /* D2: ?settings=1 and unknown ?settings= values redirect to the hub. */
  assert.match(adminClient, /return go\('admin\.html',\s*true\)/,
    'viewPlatformSettings redirects ?settings=1 / unknown values to admin.html (D2)');
  /* S-D: no legacy fallback parameter or legacy* bodies remain in client/admin.ts or admin_kit.ts. */
  assert.doesNotMatch(adminClient, /\bfunction legacy[A-Z]/, 'client/admin.ts has no legacy* view bodies');
  assert.doesNotMatch(merecatClient, /\bfunction (?:legacyMerecatAdmin|renderMerecatDials)\b/,
    'client/merecat.ts has no legacy admin bodies');

  const shell = stripComments(read('app/shell.ts'));
  assert.match(shell, /admin:\s*\(\)\s*=>\s*import\('\.\/views\/admin\.ts'\)/, 'shell registers single admin lazy key');
  for (const oldKey of ['adminHome', 'merecatThreads', 'merecatThread', 'usage']) {
    assert.doesNotMatch(shell, new RegExp(`\\b${oldKey}\\s*:`), `retired lazy key ${oldKey} removed from shell`);
  }
});

/* 3. Screen-file bans (D6 + D12) */
test('3. screen files use only closed adm-* primitives (bans + adm- class prefix)', () => {
  const files = screenFiles();
  assert.ok(files.includes('app/views/admin.ts'), 'sweep includes app/views/admin.ts (D6)');
  assert.ok(files.length >= 6, 'sweep covers admin.ts and the 5 slice modules');

  const BANS: Array<[string, RegExp]> = [
    ['raw form/button/style tag', /<(?:input|select|textarea|button|style)\b/i],
    ['inline style=', /\sstyle=/],
    ['createElement(', /\bcreateElement\s*\(/],
    ['kit.el(', /\.el\s*\(/],
    ['@change/@input instant-apply wiring', /@(?:change|input)\s*=/],
    ['crumbTpl(', /\bcrumbTpl\s*\(/],
    ['document.title', /\bdocument\.title\b/],
    ['fetch(', /\bfetch\s*\(/],
    ['appConfirm(', /\bappConfirm\s*\(/],
    ['mcToast', /\bmcToast\b/],
    ['.title =', /\.title\s*=/],
    ['location.reload', /\blocation\.reload\b/],
    ['empty catch handler', /\.catch\(\s*(?:function\s*\([^)]*\)|\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?:=>)?\s*\{\s*\}\s*\)|catch\s*(?:\([^)]*\))?\s*\{\s*\}/],
    ['class=${ (D6)', /\bclass=\$\{/],
    ['classMap (D6)', /\bclassMap\b/],
    ['styleMap (D6)', /\bstyleMap\b/],
  ];

  const hits: string[] = [];
  for (const rel of files) {
    const code = stripComments(read(rel));
    for (const [label, re] of BANS) {
      if (re.test(code)) hits.push(`${rel}: ${label}`);
    }
    for (const m of code.matchAll(/\bclass="([^"]+)"/g)) {
      for (const tok of m[1].trim().split(/\s+/)) {
        if (!tok.startsWith('adm-')) hits.push(`${rel}: non-adm class "${tok}"`);
      }
    }
  }
  assert.deepEqual(hits, [], 'screen files must stay on closed adm-* primitives');
});

/* 4. Copy sweep */
test('4. copy rules in admin view/kit/registry files', () => {
  const files = [
    'app/views/admin_registry.ts',
    'app/views/admin_kit.ts',
    ...screenFiles(),
    ...CLASSIC_COPY_FILES.filter((f) => !PAREN_LEGACY.includes(f)),
  ];
  const PICTO = /\p{Extended_Pictographic}/u;
  const GLYPHS = /[✓⚠▾]/;
  const PAREN_ACTION = /\((?:remove|delete|ban|unban|lock|unlock|sticky|unsticky|read-only|un-read-only|approve|dismiss|shadow ban|un-shadowban|unban all|ban all IPs|author\s*▾|admin|saved)\)/i;
  const strRe = /(['"`])(?:\\.|(?!\1)[\s\S])*\1/g;

  const hits: string[] = [];
  for (const rel of files) {
    let code = stripComments(read(rel));
    if (rel === 'client/board.ts') {
      /* viewJoin holds the non-admin merecat onboarding card with the brand 🐈 mark;
         sweep the rest of client/board.ts (including renderTrustLine) in full. */
      code = code.replace(/function viewJoin\b[\s\S]*?(?=function segNav\b)/, '');
    }
    if (rel === 'client/merecat.ts') {
      /* viewMerecat is the member chat UI (holds the brand 🐈 mark and member chat copy);
         sweep all admin doors and helpers outside viewMerecat in full. */
      code = code.replace(/function viewMerecat\b[\s\S]*?(?=function viewMerecatAdmin\b)/, '');
    }
    let m: RegExpExecArray | null;
    while ((m = strRe.exec(code)) !== null) {
      const inner = m[0].slice(1, -1);
      if (PAREN_ACTION.test(inner)) hits.push(`${rel}: parenthesized action in ${m[0].slice(0, 60)}`);
      if (/\btoggle-/.test(inner)) hits.push(`${rel}: toggle- literal in ${m[0].slice(0, 60)}`);
      if (PICTO.test(inner) || GLYPHS.test(inner)) hits.push(`${rel}: emoji/glyph in ${m[0].slice(0, 60)}`);
      /* Strip template interpolations ${...}, HTML tags, and <code>...</code> before checking prose ALL-CAPS / '!'. */
      const prose = inner
        .replace(/\$\{[\s\S]*?\}/g, ' ')
        .replace(/<code>[\s\S]*?<\/code>/g, ' ')
        .replace(/<[^>]+>/g, ' ');
      for (const wm of prose.matchAll(/\b([A-Z]{3,})\b/g)) {
        const w = wm[1];
        if (CAPS_ALLOW.has(w)) continue;
        /* Skip env-var style SCREAMING_SNAKE identifiers */
        const before = prose[wm.index! - 1] || '';
        const after = prose[wm.index! + w.length] || '';
        if (before === '_' || after === '_') continue;
        hits.push(`${rel}: ALL-CAPS word "${w}" in ${m[0].slice(0, 60)}`);
      }
      if (/!\s*$/.test(prose.trim()) && /[a-z]/i.test(prose)) {
        hits.push(`${rel}: trailing exclamation in ${m[0].slice(0, 60)}`);
      }
    }
  }
  assert.deepEqual(hits, [], 'admin copy must follow ADMIN_UI.md copy rules');
});

/* 5. Danger confirm policy + adminWrite stampFresh + SettingsCard draft:false */
test('5. danger:true requires confirm, adminWrite stamps fresh, SettingsCard drafts honor draft:false', async () => {
  /* Static check: every danger:true literal in app/views/admin*.ts carries confirm: */
  for (const rel of ['app/views/admin_kit.ts', ...screenFiles()]) {
    const code = stripComments(read(rel));
    for (const m of code.matchAll(/\{[^{}]*\bdanger\s*:\s*true\b[^{}]*\}/g)) {
      const obj = m[0];
      if (/\bokLabel\b/.test(obj) && !/\bverb\b/.test(obj)) continue; // appConfirm options object
      assert.match(obj, /\bconfirm\s*:/, `${rel}: danger:true object must carry confirm: (${obj.slice(0, 80)})`);
    }
  }

  /* Runtime check: act() rejects when danger:true has no confirm */
  let freshCalls = 0;
  const mockKit: AdminKit = {
    state: { key: 'k', myHash: 'abcdef0123456789', myAdmin: true, adminHint: true, profileLoaded: true },
    API: '/api/comments',
    MERECAT_API: '/api/merecat',
    isAdmin: () => true,
    onProfile: () => {},
    blockedOut: () => false,
    displayName: (h) => h.slice(0, 8),
    profileHref: (h) => 'profile.html?u=' + h,
    fmtDateTime: (e) => String(e),
    go: () => {},
    appConfirm: (_m, _o, cb) => cb(true),
    postMenu: () => { throw new Error('unused'); },
    stampFresh: () => { freshCalls += 1; },
  };
  await assert.rejects(
    () => act(mockKit, { verb: 'Purge', danger: true, run: async () => ({ ok: true }) }),
    /requires confirm/,
  );

  /* Runtime check: adminWrite calls kit.stampFresh() on ok:true */
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ json: async () => ({ ok: true, saved: 1 }) }) as unknown as Response) as typeof fetch;
  try {
    const res = await adminWrite(mockKit, '/admin/settings', { set: { x: '1' } });
    assert.equal(res.ok, true);
    assert.equal(freshCalls, 1, 'adminWrite automatically calls kit.stampFresh() on success');
  } finally {
    globalThis.fetch = origFetch;
  }

  /* Runtime check: SettingsCard D5 sessionStorage persistence + draft:false (#22 Note 1) */
  const store = new Map<string, string>();
  const origSS = (globalThis as Record<string, unknown>).sessionStorage;
  (globalThis as Record<string, unknown>).sessionStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  try {
    const host: ReactiveControllerHost = {
      addController(_c: ReactiveController) {},
      removeController(_c: ReactiveController) {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const makeCard = () => new SettingsCard(host, {
      screen: 'alerts',
      card: 'channels',
      getHash: () => 'abcdef0199999999',
      fields: [
        { key: 'alert_email', read: (s) => String(s.alert_email || '') },
        { key: 'alert_discord_webhook', draft: false, read: (s) => String(s.alert_discord_webhook || '') },
      ],
      save: async () => ({ ok: true }),
    });
    const c1 = makeCard();
    c1.hydrate({ alert_email: 'a@example.com', alert_discord_webhook: 'https://discord.com/api/webhooks/1/secret' });
    c1.set('alert_email', 'b@example.com');
    c1.set('alert_discord_webhook', 'https://discord.com/api/webhooks/2/newsecret');

    const key = 'mc-adm-draft:abcdef01:alerts:channels';
    assert.equal(c1.draftKey(), key);
    const savedDraft = JSON.parse(store.get(key) || '{}');
    assert.equal(savedDraft.values.alert_email, 'b@example.com', 'normal dirty key persisted to sessionStorage');
    assert.equal('alert_discord_webhook' in savedDraft.values, false, 'draft:false credential key never written to sessionStorage');

    /* Restore on fresh mount when server base matches */
    const c2 = makeCard();
    c2.hydrate({ alert_email: 'a@example.com', alert_discord_webhook: 'https://discord.com/api/webhooks/1/secret' });
    assert.equal(c2.get('alert_email'), 'b@example.com', 'dirty draft restored when server base matches');
    assert.equal(c2.restoredCount, 1);
    assert.equal(c2.get('alert_discord_webhook'), 'https://discord.com/api/webhooks/1/secret', 'draft:false key stays at server value');

    /* Drop with notice when another admin changed the server base */
    const c3 = makeCard();
    c3.hydrate({ alert_email: 'other@example.com', alert_discord_webhook: '' });
    assert.equal(c3.get('alert_email'), 'other@example.com', 'draft dropped when server value changed');
    assert.equal(c3.droppedCount, 1);
    assert.match(c3.status, /1 change dropped: changed by another admin/);

    /* Save clears storage */
    c2.set('alert_email', 'c@example.com');
    assert.ok(store.has(key));
    const ok = await c2.saveAll(mockKit);
    assert.equal(ok, true);
    assert.equal(store.has(key), false, 'Save clears draft from sessionStorage');

    /* Row-level numberRow validator blocks saveAll() and skips sessionStorage persistence */
    let numSaves = 0;
    const cNum = new SettingsCard(host, {
      screen: 'media',
      card: 'limits',
      getHash: () => 'abcdef0199999999',
      fields: [{ key: 'img_mb', read: (s) => String(s.img_mb || '10') }],
      save: async () => { numSaves += 1; return { ok: true }; },
    });
    cNum.hydrate({ img_mb: '10' });
    numberRow(cNum, { key: 'img_mb', label: 'Image limit', unit: 'MB', range: [1, 100] });
    cNum.set('img_mb', '500');
    assert.ok(cNum.errors.img_mb, 'out-of-range numberRow sets row error');
    assert.equal(store.has(cNum.draftKey()!), false, 'invalid out-of-range value is not persisted to sessionStorage');
    const savedBad = await cNum.saveAll(mockKit);
    assert.equal(savedBad, false, 'out-of-range numberRow blocks saveAll()');
    assert.equal(numSaves, 0, 'save callback not invoked while row error stands');
  } finally {
    if (origSS === undefined) delete (globalThis as Record<string, unknown>).sessionStorage;
    else (globalThis as Record<string, unknown>).sessionStorage = origSS;
  }
});

/* 6. CSS invariants + card() commit cue check (D4 + D12) */
test('6. CSS invariants and card() commit cue ("Applies at once" iff action card without savebar)', () => {
  const mainCss = stripComments(read('styles/main.css'));
  assert.doesNotMatch(mainCss, /\.adm-/, 'styles/main.css has no .adm- selectors');

  assert.doesNotMatch(ADMIN_CSS, /#[0-9a-f]{3,8}\b/i, 'ADMIN_CSS uses theme vars only — zero hex colors');
  assert.doesNotMatch(ADMIN_CSS, /!important/i, 'ADMIN_CSS has zero !important');
  assert.match(ADMIN_CSS, /@media\s*\(\s*max-width:\s*600px\s*\)/, 'ADMIN_CSS has <=600px phone stacking block');
  assert.match(ADMIN_CSS, /html\.mc-kb-open\s+\.adm-savebar/, 'ADMIN_CSS drops sticky savebar under mc-kb-open');

  /* Kit-level unit check of card() per D4 & D12 */
  const host: ReactiveControllerHost = {
    addController() {}, removeController() {}, requestUpdate() {}, updateComplete: Promise.resolve(true),
  };
  const sc = new SettingsCard(host, {
    screen: 'features', card: 'social', getHash: () => '12345678', fields: [], save: async () => ({ ok: true }),
  });
  const dummyKit = { appConfirm: () => {} } as unknown as AdminKit;

  const settingsHtml = flattenTemplate(card({ kind: 'settings', title: 'Social', body: empty('ok'), savebar: sc.savebar(dummyKit) }));
  assert.ok(settingsHtml.includes('adm-savebar'), 'settings card renders adm-savebar');
  assert.equal(settingsHtml.includes('adm-card-commit'), false, 'settings card never renders adm-card-commit');
  assert.equal(settingsHtml.includes('Applies at once'), false, 'settings card never claims Applies at once');

  for (const kind of ['list', 'actions', 'danger'] as const) {
    const htmlStr = flattenTemplate(card({ kind, title: 'Acts', body: empty('ok') }));
    assert.match(htmlStr, /<p class="adm-card-commit">Applies at once<\/p>/, `${kind} card shows Applies at once`);
    assert.equal(htmlStr.includes('adm-savebar'), false, `${kind} card never renders adm-savebar`);
  }

  for (const kind of ['report', 'read', 'observe'] as const) {
    const htmlStr = flattenTemplate(card({ kind, title: 'Read', body: empty('ok') }));
    assert.equal(htmlStr.includes('adm-card-commit'), false, `${kind} card has no commit cue`);
    assert.equal(htmlStr.includes('adm-savebar'), false, `${kind} card has no savebar`);
  }

  /* adminPage() anatomy: no crumbTpl / '| Community', no .mc-up on hub, single .mc-up on sub-screens */
  const kitSrc = stripComments(read('app/views/admin_kit.ts'));
  assert.doesNotMatch(kitSrc, /\bcrumbTpl\b/, 'admin_kit.ts must not import or call crumbTpl');
  assert.equal(kitSrc.includes('Community'), false, 'admin_kit.ts must not reference Community');
  assert.equal(kitSrc.includes('| Community'), false, 'admin_kit.ts must not use | Community title');

  const fakeHost = { requestUpdate() {} } as unknown as import('lit').LitElement;
  const fakeKit = {
    state: { key: 'k', myHash: 'abcdef', myAdmin: true, adminHint: true, profileLoaded: true },
    isAdmin: () => true,
    onProfile: () => {},
  } as unknown as AdminKit;
  const origDoc = (globalThis as Record<string, unknown>).document;
  const mockDoc = { title: '' };
  (globalThis as Record<string, unknown>).document = mockDoc;
  try {
    const hubHtml = flattenTemplate(adminPage(fakeKit, fakeHost, HUB_SCREEN, empty('ok')));
    assert.equal(mockDoc.title, 'Administration | Mere Catholicity', 'hub document.title');
    assert.equal(hubHtml.includes('mc-up'), false, 'hub renders no .mc-up parent chip');
    assert.equal(hubHtml.includes('board-crumb'), false, 'hub renders no .board-crumb');

    const usageSpec = SCREENS.find((s) => s.id === 'usage')!;
    const usageHtml = flattenTemplate(adminPage(fakeKit, fakeHost, usageSpec, empty('ok')));
    assert.equal(mockDoc.title, 'Usage | Administration', 'sub-screen document.title');
    assert.match(usageHtml, /<a class="mc-up" href="admin\.html">‹ Administration<\/a>/, 'sub-screen renders Administration .mc-up');

    const threadSpec = SCREENS.find((s) => s.id === 'merecat-thread')!;
    const threadHtml = flattenTemplate(adminPage(fakeKit, fakeHost, threadSpec, empty('ok'), { title: 'Conversation 42' }));
    assert.equal(mockDoc.title, 'Conversation 42 | Administration', 'merecat-thread document.title');
    assert.match(threadHtml, /<a class="mc-up" href="admin\.html\?merecatthreads=1">‹ merecat questions<\/a>/, 'merecat-thread renders merecat questions .mc-up');
  } finally {
    if (origDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = origDoc;
  }
});

/* 7. Hub customElements.get filter & retired LEGACY_DOORS (D2 + D12 + S-D) */
test('7. hub filters by customElements.get and LEGACY_DOORS is retired empty', () => {
  assert.equal(LEGACY_DOORS.length, 0, 'all legacy doors retired in Slice S-D');
  assert.equal(PAREN_LEGACY.length, 0, 'PAREN_LEGACY retired empty in Slice S-D');

  const adminSrc = stripComments(read('app/views/admin.ts'));
  assert.match(adminSrc, /customElements\.get\(/, 'admin.ts filters hub entries via customElements.get');

  /* Partial definition still filters to only defined non-sub screens */
  const subset = new Set(['mc-adm-usage', 'mc-adm-merecat-threads', 'mc-adm-merecat-thread']);
  const subIds = hubGroupsFor((tag) => subset.has(tag)).flatMap((g) => g.entries.map((e) => e.id));
  assert.deepEqual(subIds, ['usage', 'merecat-threads'], 'hub lists only defined non-sub screens');

  /* All 15 screens defined: zero legacy doors, all 14 non-sub screens across all 5 groups */
  const allDefined = new Set(SCREENS.map((s) => s.tag));
  const allGroups = hubGroupsFor((tag) => allDefined.has(tag));
  const allEntries = allGroups.flatMap((g) => g.entries);
  assert.equal(allGroups.length, CATEGORIES.length, 'all 5 hub groups populated');
  assert.equal(allEntries.some((e) => e.legacy), false, 'zero legacy doors once all screens defined');
  assert.equal(allEntries.length, SCREENS.filter((s) => !s.sub).length, 'all 14 non-sub registry screens on hub');
});
