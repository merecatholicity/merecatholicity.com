/* The social layer is an app, not a forum (2026-12-08, docs/architecture/SOCIAL_UI.md).
 * Layer-1 textual sweep locking the seven app-surface invariants across every
 * social client/view file and the built docs/style.css:
 *   1. crumb() / crumbTpl() / .board-crumb are completely retired across social,
 *      admin, util, comments, and style.css.
 *   2. mc-up appears ONLY in the five social sub-screen renderers (D-B6):
 *      McBoardCat, McTopic, McSearch, viewPost, viewDm (plus admin_kit.ts
 *      sub-screens, never Admin hub or McNotifications).
 *   3. Zero createTextNode(' · ') action-strip joins in social files.
 *   4. Zero banned forum copy literals in social files.
 *   5. Zero emoji (\p{Extended_Pictographic}) in UI button/anchor/utilBtnLabel/
 *      mdButton labels (chromebits.ts brand 🐈, reactSend reaction emoji, and
 *      the spec's bare typographic cross '✝' for Scripture are exempt).
 *   6. client/wall.ts calls mdEditor(..., { fold: true }) and wallComposer('post'
 *      mounts behind .wall-start.
 *   7. Built docs/style.css enforces the D-B4 anchor rules, zero hover
 *      underlines on social selectors, zero .mc-empty::before attr() emoji,
 *      and sentence-case .board-group-head. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SOCIAL_FILES = [
  'client/wall.ts',
  'client/composer.ts',
  'client/board.ts',
  'client/profile.ts',
  'client/dm-inbox.ts',
  'client/dm-thread.ts',
  'client/merecat.ts',
  'app/views/board.ts',
  'app/views/topic.ts',
  'app/views/member.ts',
  'app/views/post.ts',
  'app/views/profile.ts',
] as const;

const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

function readSocial(rel: string): string {
  let raw = readFileSync(join(root, rel), 'utf8');
  if (rel === 'client/merecat.ts') {
    const cut = raw.indexOf('function viewMerecatAdmin');
    assert.ok(cut > 0, 'client/merecat.ts should still define viewMerecatAdmin');
    raw = raw.slice(0, cut);
  }
  return stripComments(raw);
}

function sliceBetween(src: string, startMarker: string, endMarker?: string): string {
  const start = src.indexOf(startMarker);
  assert.ok(start >= 0, `expected marker not found: ${startMarker}`);
  if (!endMarker) return src.slice(start);
  const end = src.indexOf(endMarker, start + startMarker.length);
  assert.ok(end > start, `expected end marker not found: ${endMarker}`);
  return src.slice(start, end);
}

/* 1. crumb() / crumbTpl() / .board-crumb are completely retired across the codebase. */
test('1. crumb() / crumbTpl() / .board-crumb are completely retired', () => {
  const hits: string[] = [];
  for (const rel of [...SOCIAL_FILES, 'app/views/admin_kit.ts', 'app/views/util.ts', 'client/comments.ts']) {
    const code = stripComments(readFileSync(join(root, rel), 'utf8'));
    const m = code.match(/\b(?:crumb|crumbTpl)\s*\(|board-crumb/g);
    if (m) hits.push(`${rel}: ${m.join(', ')}`);
  }
  assert.deepEqual(hits, [], 'crumb(), crumbTpl(), and .board-crumb are completely retired');
});

/* 2. mc-up appears ONLY inside the five social sub-screen renderers (D-B6) and admin sub-screens. */
test('2. mc-up appears only inside sub-screen renderers (McBoardCat, McTopic, McSearch, viewPost, viewDm, admin sub-screens)', () => {
  const noUpFiles = [
    'client/wall.ts',
    'client/composer.ts',
    'client/profile.ts',
    'client/dm-inbox.ts',
    'client/merecat.ts',
    'app/views/post.ts',
    'app/views/profile.ts',
  ];
  for (const rel of noUpFiles) {
    assert.equal(readSocial(rel).includes('mc-up'), false, `${rel} is top-level / parentless and must not emit mc-up`);
  }

  // app/views/board.ts: McBoardCat only, never McBoardIndex
  const boardView = readSocial('app/views/board.ts');
  const boardIndex = sliceBetween(boardView, 'class McBoardIndex', 'class McBoardCat');
  const boardCat = sliceBetween(boardView, 'class McBoardCat');
  assert.equal(boardIndex.includes('mc-up'), false, 'McBoardIndex must not emit mc-up');
  assert.equal(boardCat.includes('mc-up'), true, 'McBoardCat must emit mc-up');

  // app/views/topic.ts: McTopic and McSearch only (via shared upTo/COMMUNITY helpers)
  const topicView = readSocial('app/views/topic.ts');
  const topicClass = sliceBetween(topicView, 'class McTopic', 'class McSearch');
  const searchClass = sliceBetween(topicView, 'class McSearch');
  assert.ok(topicView.includes('mc-up'), 'topic.ts defines the mc-up helper');
  assert.ok(/upTo\(/.test(topicClass), 'McTopic must emit its parent chip via upTo()');
  assert.ok(/\bCOMMUNITY\b/.test(searchClass), 'McSearch must emit its parent chip');

  // app/views/member.ts: neither McUsers nor McNotifications emits mc-up
  const memberView = readSocial('app/views/member.ts');
  assert.equal(memberView.includes('mc-up'), false, 'McUsers and McNotifications are top-level/app-wide and must not emit mc-up');

  // app/views/admin_kit.ts: sub-screens only, never hub
  const adminKit = stripComments(readFileSync(join(root, 'app/views/admin_kit.ts'), 'utf8'));
  const adminPageBody = sliceBetween(adminKit, 'export function adminPage', 'export type PillTone =');
  assert.match(adminPageBody, /screen\.id === 'hub'\s*\?\s*nothing/, 'admin hub renders no mc-up');
  assert.equal(adminPageBody.includes('mc-up'), true, 'admin sub-screens render mc-up');

  // client/board.ts: viewPost only, never viewRecent / viewSaved / viewJoin
  const boardClient = readSocial('client/board.ts');
  const viewPostBody = sliceBetween(boardClient, 'function viewPost', 'function watchToggle');
  assert.equal(viewPostBody.includes('mc-up'), true, 'viewPost must emit mc-up');
  const boardOutsidePost = boardClient.replace(viewPostBody, '');
  assert.equal(boardOutsidePost.includes('mc-up'), false, 'client/board.ts must emit mc-up only in viewPost');

  // client/dm-thread.ts: inboxBack() called only by viewDm
  const dmThread = readSocial('client/dm-thread.ts');
  const inboxBackBody = sliceBetween(dmThread, 'function inboxBack', 'function viewDm');
  const viewDmBody = sliceBetween(dmThread, 'function viewDm');
  assert.equal(inboxBackBody.includes('mc-up'), true, 'dm-thread inboxBack() must emit mc-up');
  assert.ok(/\binboxBack\(\)/.test(viewDmBody), 'viewDm must call inboxBack()');
  const dmOutsideInboxBack = dmThread.replace(inboxBackBody, '');
  assert.equal(dmOutsideInboxBack.includes('mc-up'), false, 'client/dm-thread.ts must emit mc-up only in inboxBack()');
});

/* 3. Zero createTextNode(' · ') action-strip joins in social files. */
test("3. zero createTextNode(' · ') action-strip joins in social files", () => {
  const hits: string[] = [];
  const re = /createTextNode\(\s*['"]\s*(?:·|\\u00b7)\s*['"]\s*\)/g;
  for (const rel of SOCIAL_FILES) {
    const m = readSocial(rel).match(re);
    if (m) hits.push(`${rel}: ${m.join(', ')}`);
  }
  assert.deepEqual(hits, [], 'action strips must use button spacing, never middot text nodes');
});

/* 4. Zero banned forum literals in social files. */
test('4. zero banned forum literals in social files', () => {
  const BANNED = /\((?:admin|sticky|locked|read only)\)|\d+ new\)|● new|→$|Be the first|Show recent posts|View My Profile|User List|Direct Message/;
  const strRe = /(['"`])(?:\\.|(?!\1)[\s\S])*\1/g;
  const hits: string[] = [];
  for (const rel of SOCIAL_FILES) {
    const code = readSocial(rel);
    let m: RegExpExecArray | null;
    while ((m = strRe.exec(code)) !== null) {
      const inner = m[0].slice(1, -1);
      const hit = inner.match(BANNED);
      if (hit) hits.push(`${rel}: matched ${JSON.stringify(hit[0])} in ${m[0].slice(0, 60)}`);
    }
  }
  assert.deepEqual(hits, [], 'retired forum copy must not return in social files');
});

/* 5. Zero emoji in UI button/anchor/utilBtnLabel/mdButton labels.
 *    Exemptions: chromebits.ts brand 🐈 (outside SOCIAL_FILES), reactSend reaction
 *    emoji (data, not a button label), and '✝' (U+271D bare typographic cross in
 *    mdButton('✝', 'Scripture', ...) specified in SOCIAL_UI.md). */
test('5. zero emoji in UI button/anchor/utilBtnLabel/mdButton labels', () => {
  const PICTO = /\p{Extended_Pictographic}/gu;
  const isBannedEmoji = (text: string): boolean => {
    const found = text.match(PICTO) || [];
    // U+271D Latin Cross without variation selector is the spec's typographic glyph for Scripture
    return found.some((ch) => ch !== '✝');
  };
  const hits: string[] = [];
  const callRe = /\b(?:el\(\s*['"](?:button|a)['"]\s*,\s*[^,)]+,\s*(['"`][^'"`]*['"`])|utilBtnLabel\(\s*[^,]+,\s*(['"`][^'"`]*['"`])(?:\s*,\s*(['"`][^'"`]*['"`]))?|mdButton\(\s*(['"`][^'"`]*['"`])(?:\s*,\s*(['"`][^'"`]*['"`]))?)/g;
  const tplTagRe = /<(?:button|a)\b[^>]*>([^<]*)<\/(?:button|a)>/g;

  for (const rel of SOCIAL_FILES) {
    const code = readSocial(rel);
    let m: RegExpExecArray | null;
    while ((m = callRe.exec(code)) !== null) {
      for (const arg of m.slice(1)) {
        if (arg && isBannedEmoji(arg)) hits.push(`${rel}: ${m[0].slice(0, 80)}`);
      }
    }
    while ((m = tplTagRe.exec(code)) !== null) {
      if (m[1] && isBannedEmoji(m[1])) hits.push(`${rel}: ${m[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(hits, [], 'UI buttons and anchors use crisp SVG icons or plain text, never emoji labels');
});

/* 6. client/wall.ts calls mdEditor( with fold: true and wallComposer('post' mounts .wall-start. */
test("6. client/wall.ts folds formatting behind Aa (fold: true) and mounts wallComposer('post' behind .wall-start", () => {
  const wall = readSocial('client/wall.ts');
  assert.ok(/mdEditor\([^)]*\{\s*fold:\s*true\s*\}/.test(wall), 'client/wall.ts must call mdEditor(..., { fold: true })');
  const composerFn = sliceBetween(wall, 'function wallComposer', 'function wallInfiniteList');
  assert.ok(/if\s*\(\s*kind\s*!==\s*'post'\s*\)\s*return form/.test(composerFn), "wallComposer wraps kind === 'post' in .wall-start");
  assert.ok(/wall-start/.test(composerFn), "wallComposer('post', ...) must mount the collapsed .wall-start card");
  assert.ok(/wall-start-pill/.test(composerFn), "wallComposer('post', ...) must render .wall-start-pill");
  assert.ok(/wallComposer\(\s*'post'/.test(wall), "viewFeed must mount wallComposer('post', ...)");
});

/* 7. Built docs/style.css enforces anchor, hover, empty-state, and group-head invariants. */
test('7. built docs/style.css enforces social app CSS invariants', () => {
  const cssPath = join(root, 'docs', 'style.css');
  assert.ok(existsSync(cssPath), 'docs/style.css is not built — run make css first');
  const css = readFileSync(cssPath, 'utf8');

  assert.ok(css.includes('section.comments.board a{text-decoration:none'), 'missing D-B4 base no-underline rule');
  assert.ok(css.includes('section.comments.board a.body-link{text-decoration:underline'), 'missing D-B4 body-link underline rule');

  const hoverRe = /([^{};]*:hover[^{};]*)\{([^}]*text-decoration:underline[^}]*)\}/g;
  const hoverHits: string[] = [];
  let hm: RegExpExecArray | null;
  while ((hm = hoverRe.exec(css)) !== null) {
    if (/\.(?:board|wall|comment|user|identity)-/.test(hm[1])) {
      hoverHits.push(`${hm[1]}{${hm[2]}}`);
    }
  }
  assert.deepEqual(hoverHits, [], 'no social selector may underline on hover');

  assert.equal(/\.mc-empty::?before\{[^}]*content:attr\(/.test(css), false, '.mc-empty::before must not paint attr() emoji');
  const groupHead = css.match(/\.board-group-head\{([^}]*)\}/);
  assert.ok(groupHead, '.board-group-head rule must exist');
  assert.equal(/text-transform\s*:\s*uppercase/.test(groupHead[1]), false, '.board-group-head must be sentence case, not uppercase');
});
