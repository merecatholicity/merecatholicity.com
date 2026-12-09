/* Classic client caching, soft-nav READ_LIMIT discipline, and cross-account
 * isolation contracts (Slice 4, 2026-12-08):
 *
 *   - C-17: `dmUnreadCheck` and `notifUnreadCheck` must check 90s badge
 *     freshness (`cacheBadgeShows`) BEFORE delegating to `window.mcBadges`,
 *     saving 2 keyed POSTs on every soft navigation (`mcBoot()`).
 *   - C-18: `setKey` and `clearKey` share one cleanup road that calls
 *     `mcStore.forget()`, drops `mc-muted` (so `loadPrefs` never unions a
 *     prior account's block list into a new account's `/prefs`), resets
 *     `mcPrefsFor` / `window.mcPrefs`, and revokes `mcDmBlobs`; `rotateKey`
 *     migrates `mc-push-owner` / `mc-push-resub`, calls `stampFresh()`, and
 *     reloads `loadMyProfile()`.
 *   - C-19 / C-20: post reactions, thread read marks, journal/recent reads,
 *     `renderProfileWall` (`__mcRseq` race guard), `mcDown` (`mcKit = undefined`),
 *     `notifClear` (`notifCacheSet(0)`), and `renderIdentity` (`cacheBadgeShows`). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { clientRoot, clientModule } from '../_support/client.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
const comments = clientRoot();
const profile = clientModule('profile');
const dmInbox = clientModule('dm-inbox');
const dmMsg = clientModule('dm-message');
const board = clientModule('board');
const surface = clientModule('surface');
const admin = clientModule('admin');
const adminCore = clientModule('admin-core');
const merecat = clientModule('merecat');

test('C-17: dmUnreadCheck and notifUnreadCheck check badge freshness BEFORE delegating to window.mcBadges', () => {
  for (const [name, src, fn] of [
    ['dm-inbox', dmInbox, 'function dmUnreadCheck'],
    ['profile', profile, 'function notifUnreadCheck'],
  ] as const) {
    const start = src.indexOf(fn);
    const body = src.slice(start, src.indexOf('\n  }', start));
    const freshAt = body.indexOf('cacheBadgeShows');
    const delegAt = body.indexOf('if (window.mcBadges)');
    assert.ok(freshAt > 0 && delegAt > freshAt,
      `${name}: freshness check must precede window.mcBadges.refresh so soft-navs fire 0 badge POSTs while fresh`);
  }
});

test('C-18: setKey and clearKey isolate mc-muted, mcStore, mcPrefs, and mcDmBlobs; rotateKey migrates push keys and stamps fresh', () => {
  const dropStart = comments.indexOf('function dropKeyCaches()');
  assert.ok(dropStart > 0, 'shared dropKeyCaches helper exists');
  const dropBody = comments.slice(dropStart, comments.indexOf('\n  function clearKey()', dropStart));
  assert.match(dropBody, /window\.mcStore\.forget\(\)/, 'forgets persisted mcStore');
  for (const k of ['mc-admin', 'mc-dm-unread', 'mc-notif-unread', 'mc-muted', 'mc-dm-verified', 'mc-key-nudged', 'mc-key-boots']) {
    assert.ok(dropBody.includes(`'${k}'`), `dropKeyCaches removes ${k}`);
  }
  assert.match(dropBody, /mcPrefsFor\s*=[\s\S]*null/, 'resets mcPrefsFor');
  assert.match(dropBody, /window\.mcPrefs\s*=\s*undefined/, 'clears window.mcPrefs');
  assert.match(dropBody, /URL\.revokeObjectURL/, 'revokes decrypted DM blob URLs');

  const setKeyBody = comments.slice(comments.indexOf('function setKey'), dropStart);
  assert.match(setKeyBody, /dropKeyCaches\(\)/, 'setKey runs dropKeyCaches');

  const clearKeyBody = comments.slice(comments.indexOf('function clearKey()'), comments.indexOf('\n  function lastAdminAnswer'));
  assert.match(clearKeyBody, /dropKeyCaches\(\)/, 'clearKey runs dropKeyCaches');
  for (const k of ['mc-my-id', 'mc-faith-v2', 'mc-faith-d2']) {
    assert.ok(clearKeyBody.includes(`'${k}'`), `clearKey removes ${k}`);
  }

  const rotStart = profile.indexOf('function rotateKey(');
  const rotBody = profile.slice(rotStart, profile.indexOf('\n  function hideKeyBox', rotStart));
  assert.ok(rotBody.includes("'mc-push-owner'") && rotBody.includes("'mc-push-resub'"), 'rotateKey migrates push owner keys');
  assert.match(rotBody, /\bstampFresh\(\);/, 'rotateKey calls stampFresh()');
  assert.match(rotBody, /\bloadMyProfile\(\);/, 'rotateKey refreshes own profile under new pubid');
});

test('C-19 & C-20: write-busting, __mcRseq profile wall guard, mcDown teardown, and badge freshness polish', () => {
  const reactBody = surface.slice(surface.indexOf('function reactSend('), surface.indexOf('function bump('));
  assert.match(reactBody, /if \(target === 'post'\) stampFresh\(\);/, 'post reaction busts post caches');

  const markBody = comments.slice(comments.indexOf('function markThreadRead('), comments.indexOf('function enableMemberLive('));
  assert.ok(markBody.includes("invalidate(API + '/board/read')") && markBody.includes("invalidate(API + '/board/unread')"),
    'markThreadRead invalidates board read/unread caches');

  assert.doesNotMatch(board, /localStorage\.setItem\('mc-posted-at'/, 'board.ts uses stampFresh() instead of raw mc-posted-at writes');
  assert.match(board, /\/journal\?p=' \+ pageNum \+ freshParam\('&'\),\s*freshOpts\(\)/, 'viewJournal passes freshParam and freshOpts');
  assert.match(board, /\/journal\?id=' \+ id \+ freshParam\('&'\),\s*freshOpts\(\)/, 'viewJournalArticle passes freshParam and freshOpts');
  assert.match(board, /\/recent\?p=' \+ p \+ freshParam\('&'\)/, 'viewRecent passes freshParam');

  const profView = read('app/views/profile.ts');
  const mountWall = profView.slice(profView.indexOf('_mountWall()'), profView.indexOf('_forumPagerTpl('));
  assert.match(mountWall, /if \(this\._wallMounted === wk && host\.firstChild\) return;/, 'McProfile guards against SWR / socialCfg wall double-mount');

  const mcDown = comments.slice(comments.indexOf('mcDown = function ()'), comments.indexOf('var API ='));
  assert.match(mcDown, /window\.mcKit = undefined;/, 'mcDown clears detached window.mcKit');
  assert.match(comments, /notifClear: function \(\) \{ notifCacheSet\(0\); \}/, 'notifClear zeroes badge cache without an extra POST');

  const idRender = profile.slice(profile.indexOf('function renderIdentity()'), profile.indexOf('function identityAction('));
  assert.doesNotMatch(idRender, /View My Profile|User List/, 'renderIdentity retired the logged-in five-link badge strip');

  const seenBody = dmMsg.slice(dmMsg.indexOf('function dmSeenPing('), dmMsg.indexOf('function fmtBytes('));
  assert.match(seenBody, /dmUnreadCheck\(true\)/, 'dmSeenPing refreshes DM unread badge after clearing DM_CACHE');
});

test('C-21..C-25: admin/merecat write-busting, shell early hydrate + comments loader, and SW chrome.js / versioned fast-path', () => {
  const adminKit = read('app/views/admin_kit.ts');
  const writeBody = adminKit.slice(adminKit.indexOf('export async function adminWrite'), adminKit.indexOf('export interface HubPillData'));
  assert.match(writeBody, /\bstampFresh\(\);/, 'adminWrite automatically calls stampFresh() on every admin write');

  const adminSettings = read('app/views/admin_settings.ts');
  assert.match(adminSettings, /adminWrite<[^>]+>\(kit,\s*'\/admin\/settings'/, 'Platform settings saves through adminWrite (stamps fresh)');
  assert.ok(adminSettings.includes("'mc-social-change'"), 'Features screen syncs mc-social mirror and dispatches mc-social-change');

  const adminMerecat = read('app/views/admin_merecat.ts');
  assert.match(adminMerecat, /adminWrite\(this\.kit,\s*'\/admin\/settings'/, 'merecat master switch saves through adminWrite (stamps fresh)');
  assert.ok(adminMerecat.includes("'mc-merecat-change'"), 'merecat settings screen syncs mc-merecat mirror and dispatches mc-merecat-change');

  const adminPeople = read('app/views/admin_people.ts');
  assert.equal((adminPeople.match(/adminWrite\(kit,\s*'\/admin',/g) || []).length, 2, 'Admins screen uses adminWrite on both add and remove');
  assert.match(adminPeople, /removeItem\('mc-admin'\)/, 'self-demoting admin clears mc-admin hint before leaving');

  assert.match(admin, /stampFresh\(\);\s*location\.reload\(\)/, 'openAdminProfileForm busts cache before reloading');

  const shadowLine = adminCore.slice(adminCore.indexOf('function modShadowLine('), adminCore.indexOf('function modIpBlock('));
  assert.match(shadowLine, /\bstampFresh\(\);/, 'fingerprint shadowban busts cache');

  const fwdBody = merecat.slice(merecat.indexOf('function stepConfirm()'), merecat.indexOf('function mcScrubLabel('));
  assert.match(fwdBody, /\bstampFresh\(\);/, 'merecat forward busts topic cache before linking');

  const shell = read('app/shell.ts');
  assert.match(shell, /store\.hydrate\(earlyId\)/, 'shell hydrates mcStore early when key and 64-hex mc-my-id exist');
  assert.match(shell, /register\('sw\.js',\s*\{\s*updateViaCache:\s*'none'\s*\}\)/, 'shell preserves updateViaCache:none on sw.js');
  assert.match(shell, /addEventListener\('mc-sw-cache-bust'/, 'shell clears soft-nav HTML cache on SW update');
  const cmOpen = shell.slice(shell.indexOf('function commentsClientIfOpen()'), shell.indexOf('if (latchOff)'));
  assert.ok(cmOpen.indexOf("section[data-comments]") < cmOpen.indexOf("loadedScripts['comments.js']"),
    'commentsClientIfOpen checks section[data-comments] before loadedScripts');
  assert.match(cmOpen, /loadedScripts\['comments\.js'\]\)\s*\{\s*bootLoaded\(\);/, 'commentsClientIfOpen boots already-loaded comments.js on soft-nav');

  const sw = read('pagejs/sw.ts');
  const shellMap = sw.slice(sw.indexOf('var SHELL'), sw.indexOf('var PAGES'));
  assert.ok(shellMap.includes("'chrome.js': 1"), 'SW SHELL includes chrome.js');
  assert.match(sw, /var networkFirst = \(name === 'nav\.js' \|\| name === 'style\.css'\) && !versioned;/,
    'versioned nav.js?v= and style.css?v= skip 2.5s network-first race');

  const nav = read('pagejs/nav.ts');
  assert.doesNotMatch(nav, /var urls = \['nav\.js'/, 'nav.ts no longer primes bare unversioned nav.js');
  assert.match(nav, /\(nav\\\.js\|app\\\.js\|chrome\\\.js\|deeplink\\\.js\|style\\\.css\)/, 'nav.ts primes stamped nav.js?v= from DOM');
  assert.match(nav, /mc-sw-cache-bust/, 'nav.ts notifies shell on mc-page-updated / mc-sw-updated');
});
