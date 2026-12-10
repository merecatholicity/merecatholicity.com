/* Nickname primary + signup nickname + theater/profile/avatar polish (2026-12-09).
 *
 * Layer-1 guards holding the six client/worker contracts in place:
 *   1. wallEnrich never double-cloaks author_hash, and handleReactWho uses publicName.
 *   2. state.profile is seeded/synced via mc-my-prof + syncMyProfile/seedMyProfile so
 *      myNick(), myAvatar(), and myPostCount() work synchronously; wallComposer stamps
 *      author_admin and calls stampFresh().
 *   3. openLightbox renders post headers through wallAv + wallWho, and main.css pads
 *      desktop .wall-lb-rail > .comment-head clear of the close button.
 *   4. McProfile renders .profile-faith-note inside .profile-names right after the
 *      faith declaration, never inside .profile-about.
 *   5. Both mcOnboard and showAgreeBox expose a nickname input wired into mintIdentity.
 *   6. Avatar <img> error handlers replace broken images with .mc-av-ph placeholders. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

test('1. wallEnrich passes undefined for serve and handleReactWho uses publicName', () => {
  const lib = read('comments-worker/src/lib.ts');
  const enrichIdx = lib.indexOf('export async function wallEnrich');
  const enrichBody = lib.slice(enrichIdx, enrichIdx + 500);
  assert.match(enrichBody, /withNames\([\s\S]*undefined,\s*admins\)/, 'wallEnrich must not pre-cloak before cloakIds');
  assert.doesNotMatch(enrichBody, /\(h\)\s*=>\s*serveId/, 'wallEnrich must not call serveId inside withNames');

  const wallRoute = read('comments-worker/src/routes/wall.ts');
  const whoIdx = wallRoute.indexOf('async function handleReactWho');
  const whoEnd = wallRoute.indexOf('async function handleWallPost', whoIdx);
  const whoBody = wallRoute.slice(whoIdx, whoEnd);
  assert.match(whoBody, /await publicName\(env,\s*r\.author_hash,\s*r\.nick\)/, 'handleReactWho must mint pseudonyms via publicName');
});

test('2. state.profile + mc-my-prof sync/seed, optimistic author_admin, and wall stampFresh()', () => {
  const comments = read('client/comments.ts');
  assert.match(comments, /profile:\s*null,/, 'state initial literal includes profile: null');
  assert.match(comments, /Object\.assign\(B,\s*\{[^}]*\bpeekJson\b/, 'B exposes peekJson');
  assert.match(comments, /['"]mc-my-prof['"]/, 'dropKeyCaches clears mc-my-prof');
  assert.match(comments, /syncMyProfile:\s*syncMyProfile/, 'mcKit exposes syncMyProfile');

  const profile = read('client/profile.ts');
  assert.match(profile, /function syncMyProfile\(/, 'syncMyProfile helper defined');
  assert.match(profile, /function seedMyProfile\(/, 'seedMyProfile helper defined');
  const loadBody = profile.slice(profile.indexOf('function loadMyProfile()'), profile.indexOf('function flushProfileWaiters()'));
  assert.match(loadBody, /seedMyProfile\(\);/, 'loadMyProfile seeds synchronously before cachedJson');
  assert.match(loadBody, /syncMyProfile\(d\.profile\);/, 'loadMyProfile syncs resolved profile');
  const editBody = profile.slice(profile.indexOf('function editProfile('), profile.indexOf('function myNick()'));
  assert.match(editBody, /syncMyProfile\(d\.profile\)/, 'editProfile calls syncMyProfile');
  assert.match(editBody, /syncMyProfile\(Object\.assign\(\{\},\s*p,\s*\{\s*avatar:\s*d\.avatar\s*\}\)\)/, 'pushAvatar calls syncMyProfile');
  assert.match(editBody, /syncMyProfile\(Object\.assign\(\{\},\s*p,\s*\{\s*avatar:\s*null\s*\}\)\)/, 'avDel calls syncMyProfile');

  const wall = read('client/wall.ts');
  assert.match(wall, /author_admin:\s*!!isAdmin\(\)/, 'optimistic wallComposer row carries author_admin');
  assert.match(wall, /document\.addEventListener\('mc-my-profile'/, 'collapsed composer card updates on mc-my-profile');
  for (const [fn, endFn] of [['wallDeleteLink', 'wallEditLink'], ['wallEditLink', 'wallCommentLike'], ['wallComposer', 'wallInfiniteList']]) {
    const start = wall.indexOf(`function ${fn}(`);
    const end = wall.indexOf(`function ${endFn}(`, start);
    const slice = wall.slice(start, end);
    assert.match(slice, /\bstampFresh\(\);/, `${fn} calls stampFresh() on success`);
  }

  const chrome = read('app/appchrome.ts');
  assert.match(chrome, /mc-my-prof/, 'appchrome.ts handles mc-my-prof in clearCache/logout/My profile');
  assert.match(chrome, /\$\{nick\}\s*·\s*\$\{asg\}/, 'McSettings My profile subtitle shows nick primary and assigned secondary');
});

test('3. openLightbox uses wallAv + wallWho and desktop CSS clears the close button', () => {
  const composer = read('client/composer.ts');
  const lb = composer.slice(composer.indexOf('function openLightbox('), composer.indexOf('function bind()'));
  assert.match(lb, /wallAv\(head,\s*post\.author_hash,\s*post\.avatar,\s*post\.nick\)/);
  assert.match(lb, /wallWho\(head,\s*post\.author_hash,\s*post\.nick,\s*post\.faith,\s*post\.posts,\s*ldate,\s*post\.author_admin\)/);

  const wall = read('client/wall.ts');
  assert.match(wall, /exports:\s*\{[^}]*\bwallAv\b[^}]*\bwallWho\b/, 'wall.ts exports wallAv and wallWho');

  const css = read('styles/main.css');
  assert.match(css, /@media\s*\(min-width:\s*801px\)\s*\{\s*\.wall-lb-rail\s*>\s*\.comment-head\s*\{\s*padding-right:\s*2\.8rem;/);
});

test('4. McProfile renders faithNote inline in .profile-names and not in .profile-about', () => {
  const prof = read('app/views/profile.ts');
  const renderRead = prof.slice(prof.indexOf('_renderRead('), prof.indexOf('render() {'));
  assert.match(renderRead, /const hasAbout = !!\(p\.bio \|\| p\.signature \|\| hasLinks\);/);
  const namesIdx = renderRead.indexOf('<div class="profile-names">');
  const aboutIdx = renderRead.indexOf('<div class="mc-card profile-about">');
  const namesBlock = renderRead.slice(namesIdx, aboutIdx);
  const aboutBlock = renderRead.slice(aboutIdx);
  assert.ok(namesBlock.includes('profile-faith-note'), 'faithNote is rendered inside .profile-names');
  assert.ok(!aboutBlock.includes('profile-faith-note'), 'faithNote is removed from .profile-about');
});

test('5. mcOnboard and showAgreeBox require a nickname wired into mintIdentity', () => {
  const chrome = read('app/appchrome.ts');
  const onboard = chrome.slice(chrome.indexOf('function mcOnboard('), chrome.indexOf('export function installChrome()'));
  assert.match(onboard, /'Nickname'/);
  assert.doesNotMatch(onboard, /Nickname \(optional\)/);
  assert.doesNotMatch(onboard, /assigned hash/i);
  assert.match(onboard, /nickIn\.required = true;/);
  assert.match(onboard, /nickIn\.value\.trim\(\)/);
  assert.match(onboard, /reservedNickError/);
  assert.match(onboard, /mc-onboard-nick/);
  assert.match(onboard, /kit\.mintIdentity\(chosenFaith,\s*chosenDetail,\s*nickIn\.value\)/);

  const profile = read('client/profile.ts');
  const agree = profile.slice(profile.indexOf('function showAgreeBox()'), profile.indexOf('function showKeyBox()'));
  assert.match(agree, /'Nickname'/);
  assert.doesNotMatch(agree, /Nickname \(optional/);
  assert.doesNotMatch(agree, /assigned hash/i);
  assert.match(agree, /nickIn\.required = true;/);
  assert.match(agree, /nickIn\.value\.trim\(\)/);
  assert.match(agree, /reservedNickError/);
  assert.match(agree, /mintIdentity\(chosenFaith,\s*chosenDetail,\s*nickIn\.value\)/);
});

test('6. Avatar <img> error fallbacks replace broken images with .mc-av-ph placeholders', () => {
  assert.match(read('client/wall.ts'), /av\.addEventListener\('error'[\s\S]*mc-av mc-av-ph/);
  assert.match(read('app/views/post.ts'), /img\.addEventListener\('error'[\s\S]*mc-av mc-av-ph/);
  assert.match(read('client/board.ts'), /pic\.addEventListener\('error'[\s\S]*mc-av mc-av-ph/);
  assert.match(read('app/views/profile.ts'), /@error=\$\{\(\) => \{ this\.badAv = avatarSrc; \}\}>/);
});
