/* Admin profile editing, clearing, and client read-cache invalidation (2026-12-08).
 *
 * What would break silently:
 *  - POST /api/comments/profile/admin overwriting or dropping existing handle/links
 *    when the caller omits them, or failing to resolve a wire pubid when
 *    PUBLIC_ID_PEPPER is set;
 *  - POST /api/comments/profile/clear leaving handle or links behind (or wiping faith);
 *  - client/admin-core.ts calling location.reload() without stampFresh() after a
 *    moderation write, leaving mc-store and the 60 s HTTP cache serving the old card;
 *  - McProfile in app/views/profile.ts latching a one-shot _done flag on its
 *    peekJson seed and discarding changed data from cachedJson revalidation. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadWorker, makeEnv, freshDb, identity, establish, call, resetCaches } from '../_support/worker.ts';
import { serveId, clearIdCaches } from '../../comments-worker/src/lib.ts';
import type { Worker, TestEnv, Row } from '../_support/worker.ts';
import type { DatabaseSync } from 'node:sqlite';

type Id = { key: string; hash: string };
type LibEnv = Parameters<typeof serveId>[0];

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PEPPER = 'test-pepper-2026';

let worker: Worker, adm: Id, bob: Id, cat: Id;
before(async () => {
  ({ worker } = await loadWorker());
  [adm, bob, cat] = await Promise.all(['adm', 'bob', 'cat'].map(identity));
});
beforeEach(() => {
  resetCaches();
  clearIdCaches();
});

function seedProfiles() {
  const db: DatabaseSync = freshDb();
  for (const who of [adm, bob, cat]) establish(db, who.hash);
  db.prepare('INSERT INTO admins (hash, added_by, created_at) VALUES (?, ?, 1)').run(adm.hash, 'seed');
  const initialLinks = JSON.stringify({
    instagram: 'https://www.instagram.com/climbWithUnclePete',
    website: 'https://example.com',
  });
  db.prepare(
    "UPDATE profiles SET nick = 'ClimbWithUnclePete', bio = 'Climber', signature = 'Pax', avatar = '1700000000', faith = 'catholic', handle = 'uncle_pete', links = ? WHERE hash = ?",
  ).run(initialLinks, bob.hash);
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } }) as TestEnv & LibEnv;
  return { db, env };
}

test('admin profile edit resolves pubid, clears avatar, preserves omitted handle/links, and governs links & handles', async () => {
  const { db, env } = seedProfiles();
  await env.AVATARS.put('avatars/' + bob.hash, new Uint8Array([1, 2, 3]));
  const bobPubId = await serveId(env, bob.hash);
  assert.ok(bobPubId, 'serveId produced a pubid');
  assert.notEqual(bobPubId, bob.hash, 'wire id is a pubid, not the raw account hash');

  // Non-admin is refused with 403
  const forbidden = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: cat.key,
    hash: bobPubId,
    nick: 'Hacker',
  });
  assert.equal(forbidden.status, 403);

  // Edit omitting links & handle: updates nick/bio/sig, clears avatar + R2 object, preserves handle & links
  const edit1 = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    bio: 'New bio',
    signature: 'New sig',
    clear_avatar: true,
  });
  assert.equal(edit1.status, 200, JSON.stringify(edit1.json));
  assert.equal(edit1.json.ok, true);
  assert.equal(await env.AVATARS.head('avatars/' + bob.hash), null, 'avatar object deleted from R2');

  const after1 = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPubId}&fresh=1`);
  assert.equal(after1.status, 200);
  assert.equal(after1.json.profile.nick, 'PeteZ');
  assert.equal(after1.json.profile.bio, 'New bio');
  assert.equal(after1.json.profile.signature, 'New sig');
  assert.equal(after1.json.profile.avatar, null);
  assert.equal(after1.json.profile.handle, 'uncle_pete', 'omitted handle stays untouched');
  assert.deepEqual(after1.json.profile.links, {
    instagram: 'https://www.instagram.com/climbWithUnclePete',
    website: 'https://example.com',
  }, 'omitted links stay untouched');

  // Edit passing links with instagram cleared and website kept
  const edit2 = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    bio: 'New bio',
    signature: 'New sig',
    links: { website: 'https://example.com', x: '', facebook: '', instagram: '', tiktok: '' },
  });
  assert.equal(edit2.status, 200, JSON.stringify(edit2.json));
  const after2 = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPubId}&fresh=1`);
  assert.deepEqual(after2.json.profile.links, { website: 'https://example.com' });
  assert.equal(after2.json.profile.handle, 'uncle_pete', 'handle still untouched when omitted');

  // Edit with all-empty links clears profiles.links to null
  const edit3 = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    bio: 'New bio',
    signature: 'New sig',
    links: { website: '', x: '', facebook: '', instagram: '', tiktok: '' },
  });
  assert.equal(edit3.status, 200, JSON.stringify(edit3.json));
  const after3 = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPubId}&fresh=1`);
  assert.equal(after3.json.profile.links, null);
  assert.equal((db.prepare('SELECT links FROM profiles WHERE hash = ?').get(bob.hash) as Row).links, null);

  // Handle governance: update, collision (409), invalid (400), clear ('')
  const hUpdate = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    bio: 'New bio',
    signature: 'New sig',
    handle: 'pete_z',
  });
  assert.equal(hUpdate.status, 200, JSON.stringify(hUpdate.json));
  const afterHandle = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPubId}&fresh=1`);
  assert.equal(afterHandle.json.profile.handle, 'pete_z');

  db.prepare("UPDATE profiles SET handle = 'cat_taken' WHERE hash = ?").run(cat.hash);
  const hTaken = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    handle: 'cat_taken',
  });
  assert.equal(hTaken.status, 409);

  const hBad = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    handle: 'bad handle!',
  });
  assert.equal(hBad.status, 400);

  const hClear = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPubId,
    nick: 'PeteZ',
    handle: '',
  });
  assert.equal(hClear.status, 200, JSON.stringify(hClear.json));
  assert.equal((db.prepare('SELECT handle FROM profiles WHERE hash = ?').get(bob.hash) as Row).handle, null);
  const afterClearHandle = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPubId}&fresh=1`);
  assert.equal(afterClearHandle.json.profile.handle, null);

  db.close();
});

test('POST /api/comments/profile/clear wipes nick, bio, signature, avatar, handle, and links while keeping faith', async () => {
  const { db, env } = seedProfiles();
  await env.AVATARS.put('avatars/' + bob.hash, new Uint8Array([4, 5, 6]));
  const bobPubId = await serveId(env, bob.hash);
  assert.ok(bobPubId);

  const forbidden = await call(worker, env, 'POST', '/api/comments/profile/clear', {
    key: cat.key,
    hash: bobPubId,
  });
  assert.equal(forbidden.status, 403);

  const res = await call(worker, env, 'POST', '/api/comments/profile/clear', {
    key: adm.key,
    hash: bobPubId,
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);
  assert.equal(await env.AVATARS.head('avatars/' + bob.hash), null, 'avatar deleted from R2');

  const row = db.prepare(
    'SELECT nick, bio, signature, avatar, faith, handle, links FROM profiles WHERE hash = ?',
  ).get(bob.hash) as Row;
  assert.equal(row.nick, null);
  assert.equal(row.bio, null);
  assert.equal(row.signature, null);
  assert.equal(row.avatar, null);
  assert.equal(row.handle, null);
  assert.equal(row.links, null);
  assert.equal(row.faith, 'catholic', 'clear preserves faith');

  db.close();
});

function adminFnSlice(src: string, name: string, file = 'client/admin-core.ts'): string {
  const start = src.indexOf(`\n  function ${name}(`);
  assert.ok(start >= 0, `found function ${name} in ${file}`);
  const nextFn = src.indexOf('\n  function ', start + 12);
  return nextFn >= 0 ? src.slice(start, nextFn) : src.slice(start);
}

test('client/admin-core.ts and lazy client/admin.ts call stampFresh() before every moderation write location.reload()', () => {
  const coreSrc = readFileSync(join(root, 'client', 'admin-core.ts'), 'utf8');
  for (const name of ['modLockLine', 'ipbanRequest', 'modDeleteUserLine']) {
    const body = adminFnSlice(coreSrc, name, 'client/admin-core.ts');
    assert.ok(body.includes('location.reload()'), `${name} reloads after write`);
    const reloads = body.split('location.reload()');
    for (let i = 0; i < reloads.length - 1; i++) {
      assert.match(reloads[i], /stampFresh\(\)\s*;?\s*$/, `${name} calls stampFresh() right before location.reload()`);
    }
  }

  const editorBody = adminFnSlice(coreSrc, 'adminProfileEditor', 'client/admin-core.ts');
  assert.match(editorBody, /\bB\.ensure\(['"]admin['"]\)/, 'adminProfileEditor lazy-loads the admin chunk');
  assert.match(editorBody, /\bB\.openAdminProfileForm\s*\(/, 'adminProfileEditor delegates form rendering to openAdminProfileForm');

  const lazySrc = readFileSync(join(root, 'client', 'admin.ts'), 'utf8');
  const formBody = adminFnSlice(lazySrc, 'openAdminProfileForm', 'client/admin.ts');
  const withoutCancel = formBody.replace(/cancel\.addEventListener\([^\n]*location\.reload\(\)[^\n]*\n/, '');
  assert.ok(withoutCancel.includes('location.reload()'), 'openAdminProfileForm save path reloads after write');
  const reloads = withoutCancel.split('location.reload()');
  for (let i = 0; i < reloads.length - 1; i++) {
    assert.match(reloads[i], /stampFresh\(\)\s*;?\s*$/, 'openAdminProfileForm save path calls stampFresh() before location.reload()');
  }
});

test('app/views/profile.ts (McProfile) does not latch _done across peekJson/cachedJson and re-renders via _painted', () => {
  const src = readFileSync(join(root, 'app', 'views', 'profile.ts'), 'utf8');
  const start = src.indexOf('class McProfile extends LitElement');
  const end = src.indexOf("customElements.define('mc-profile'", start);
  assert.ok(start >= 0 && end > start, 'found McProfile class');
  const mcProfile = src.slice(start, end);

  assert.doesNotMatch(mcProfile, /\b_done\b/, 'McProfile must not latch a one-shot _done flag');
  assert.match(mcProfile, /\b_painted\b/, 'McProfile tracks the last painted JSON snapshot in _painted');
  assert.match(mcProfile, /JSON\.stringify\(this\.profile\)/, 'McProfile compares serialized profile snapshots');
  assert.match(mcProfile, /this\._painted\s*=/, 'McProfile records _painted on render');
});
