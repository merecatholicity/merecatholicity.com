/* Security regression tests for the four server-side HIGH findings (2026-12-11):
 *   1. Admin lock enforcement across all admin reads/writes, self-lock guard, and pre-bootstrap roots.
 *   2. Weak-key floor before profile creation on /prefs, /board/unread, /dm/pubkey, and BoardHub;
 *      legacy weak-key restriction to reads, push unregister, and rotation recovery.
 *   3. Merecat LIBDB chat & user_usage ownership transfer, permanent old-hash revocation
 *      across DB/LIBDB/ChatRoom, and retryable 503 recovery when LIBDB fails mid-rekey.
 *   5. Atomic last-admin removal under concurrency and persistent one-time bootstrap marker. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadWorker, makeEnv, freshDb, freshLibDb, identity, weakIdentity,
  establish, publishKey, call, resetCaches,
} from '../_support/worker.ts';
import { fakeCtx } from '../_support/hub_runtime.ts';
import {
  sha256hex, clearIdCaches, isAdminHash, requireAdmin, ensureAdminsSeeded,
  adminRoster, registerMember, merecatDay, ADMINS_BOOTSTRAPPED_KEY,
} from '../../comments-worker/src/lib.ts';
import type { Worker, Loaded, TestEnv, Row } from '../_support/worker.ts';
import type { FakeSocket } from '../_support/hub_runtime.ts';
import type { DatabaseSync } from 'node:sqlite';

type Id = { key: string; hash: string };
type LibEnv = Parameters<typeof isAdminHash>[0];

const STRONG1 = 'Strong-Rotation-Secret-2026-Alpha!';
const STRONG2 = 'Strong-Rotation-Secret-2026-Beta!!';
const VALID_PUB = 'A'.repeat(43);
const VALID_S3 = 'S3.' + 'A'.repeat(32) + '.' + 'B'.repeat(64);

let worker: Worker;
let BoardHub: Loaded['BoardHub'];
let ChatRoom: Loaded['ChatRoom'];
let adm1: Id, adm2: Id, root1: Id, ann: Id, bob: Id, third: Id, weak1: Id, weak2: Id;

before(async () => {
  ({ worker, BoardHub, ChatRoom } = await loadWorker());
  [adm1, adm2, root1, ann, bob, third] = await Promise.all(
    ['sec-adm1', 'sec-adm2', 'sec-root1', 'sec-ann', 'sec-bob', 'sec-third'].map(identity)
  );
  [weak1, weak2] = await Promise.all(['w1', 'w2'].map(weakIdentity));
});

beforeEach(() => {
  resetCaches();
  clearIdCaches();
});

function setupEnv(opts: { db?: DatabaseSync; libdb?: DatabaseSync; vars?: Row } = {}) {
  const db = opts.db || freshDb();
  const libdb = opts.libdb || freshLibDb();
  const env = makeEnv({ db, libdb, vars: opts.vars });
  return { db, libdb, env };
}

/* ================= Finding 1: Admin Lock Enforcement ================= */

test('Finding 1: a locked admin loses ALL admin authority across reads, writes, moderation, backup, and back room', async () => {
  const { db, libdb, env } = setupEnv();
  for (const u of [adm1, adm2, third]) establish(db, u.hash);
  db.prepare("INSERT INTO admins (hash, added_by, created_at) VALUES (?, 'seed', 1), (?, 'seed', 1)")
    .run(adm1.hash, adm2.hash);
  const topicId = Number(
    db.prepare("INSERT INTO comments (page, parent_id, title, author_hash, body, status, created_at) VALUES ('board:pub', NULL, 'T', ?, 'body', 'live', 10)")
      .run(third.hash).lastInsertRowid
  );
  db.prepare("INSERT INTO comments (page, parent_id, title, author_hash, body, status, created_at) VALUES ('board:adminsonly', NULL, 'Secret', ?, 'backroom', 'live', 11)")
    .run(adm1.hash);

  // adm1 locks adm2
  const lockRes = await call(worker, env, 'POST', '/api/comments/lock', {
    key: adm1.key, hash: adm2.hash, locked: true,
  });
  assert.equal(lockRes.status, 200, JSON.stringify(lockRes.json));
  assert.equal(lockRes.json.locked, true);

  // Locked adm2 cannot unlock self, lock adm1, grant/revoke admin, read admin data, or moderate
  const forbiddenCalls: [string, Row][] = [
    ['/api/comments/lock', { key: adm2.key, hash: adm2.hash, locked: false }],
    ['/api/comments/lock', { key: adm2.key, hash: adm1.hash, locked: true }],
    ['/api/comments/admin', { key: adm2.key, hash: third.hash, admin: true }],
    ['/api/comments/admin', { key: adm2.key, hash: adm1.hash, admin: false }],
    ['/api/comments/admin/settings', { key: adm2.key }],
    ['/api/comments/admins', { key: adm2.key }],
    ['/api/comments/admin/health', { key: adm2.key }],
    ['/api/comments/board/admin', { key: adm2.key }],
    ['/api/merecat/admin/threads', { key: adm2.key }],
    ['/api/comments/moderate', { key: adm2.key, id: topicId, act: 'lock' }],
    ['/api/comments/profile/clear', { key: adm2.key, hash: third.hash }],
    ['/api/comments/trust', { key: adm2.key, hash: third.hash, trusted: true }],
    ['/api/comments/backup', { key: adm2.key }],
  ];
  for (const [path, body] of forbiddenCalls) {
    const r = await call(worker, env, 'POST', path, body);
    assert.deepEqual([r.status, r.json.error], [403, 'No.'], `${path} must reject locked admin with 403 No.`);
  }

  // adm2 is still a roster member so they cannot be shadowbanned while temporarily locked
  const sbRes = await call(worker, env, 'POST', '/api/comments/shadowban', {
    key: adm1.key, hash: adm2.hash, on: true,
  });
  assert.equal(sbRes.status, 400);

  // adm1 cannot lock themselves while they are the sole remaining active admin
  const selfLock = await call(worker, env, 'POST', '/api/comments/lock', {
    key: adm1.key, hash: adm1.hash, locked: true,
  });
  assert.equal(selfLock.status, 400);
  assert.match(selfLock.json.error, /last admin/i);

  // Unlocking adm2 restores adm2's admin authority
  const unlockRes = await call(worker, env, 'POST', '/api/comments/lock', {
    key: adm1.key, hash: adm2.hash, locked: false,
  });
  assert.equal(unlockRes.status, 200);
  const settingsRes = await call(worker, env, 'POST', '/api/comments/admin/settings', { key: adm2.key });
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.json.ok, true);

  libdb.close();
  db.close();
});

test('Finding 1: a locked pre-bootstrap ADMIN_HASHES root admin also gets 403 No. everywhere', async () => {
  const { db, libdb, env } = setupEnv({ vars: { ADMIN_HASHES: root1.hash } });
  db.prepare('INSERT INTO locks (hash, created_at) VALUES (?, 1)').run(root1.hash);

  for (const [path, body] of [
    ['/api/comments/admin/settings', { key: root1.key }],
    ['/api/comments/admins', { key: root1.key }],
    ['/api/comments/lock', { key: root1.key, hash: root1.hash, locked: false }],
    ['/api/comments/board/admin', { key: root1.key }],
    ['/api/comments/backup', { key: root1.key }],
  ] as [string, Row][]) {
    const r = await call(worker, env, 'POST', path, body);
    assert.deepEqual([r.status, r.json.error], [403, 'No.'], `${path} must reject locked root admin`);
  }
  assert.equal(await isAdminHash(env as unknown as LibEnv, root1.hash), false);
  assert.deepEqual(await adminRoster(env as unknown as LibEnv), []);

  libdb.close();
  db.close();
});

/* ================= Finding 2: Weak-Key Profile Creation & Recovery ================= */

test('Finding 2: brand-new weak key cannot create profiles or dm_pubkeys rows via /prefs, /board/unread, /dm/pubkey, or BoardHub', async () => {
  const { db, libdb, env } = setupEnv();
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('social_enabled', '1', 1, 't')").run();

  const prefsSet = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: weak1.key, set: { receipts: 'off', faith: 'christian' },
  });
  assert.equal(prefsSet.status, 400);
  assert.equal(prefsSet.json.weak_key, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE hash = ?').get(weak1.hash)!.n, 0);

  const unread = await call(worker, env, 'POST', '/api/comments/board/unread', { key: weak1.key });
  assert.equal(unread.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE hash = ?').get(weak1.hash)!.n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM thread_reads WHERE hash = ?').get(weak1.hash)!.n, 0);

  const pub = await call(worker, env, 'POST', '/api/comments/dm/pubkey', {
    key: weak1.key, pubkey: VALID_PUB,
  });
  assert.equal(pub.status, 400);
  assert.equal(pub.json.weak_key, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM dm_pubkeys WHERE hash = ?').get(weak1.hash)!.n, 0);

  // BoardHub auth + disconnect with a weak key never creates a profiles row
  const ctx = fakeCtx('board-0');
  const hub = new BoardHub(ctx, env);
  const r = await hub.fetch(new Request('https://merecatholicity.com/api/comments/live', { headers: { Upgrade: 'websocket' } }));
  assert.ok(r.upgraded);
  const ws: FakeSocket = ctx.sockets[ctx.sockets.length - 1];
  await hub.webSocketMessage(ws, JSON.stringify({ t: 'auth', key: weak1.key, presence: 'auto' }));
  await hub.webSocketClose(ws, 1000, '', true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE hash = ?').get(weak1.hash)!.n, 0);

  libdb.close();
  db.close();
});

test('Finding 2: legacy weak key is refused normal writes, allowed reads/push-unregister/rekey, and strong key writes cleanly after rotation', async () => {
  const { db, libdb, env } = setupEnv();
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('social_enabled', '1', 1, 't'), ('turnstile_skip_established', '1', 1, 't')").run();
  establish(db, weak2.hash);
  establish(db, bob.hash);
  publishKey(db, weak2.hash);
  publishKey(db, bob.hash);
  db.prepare("INSERT INTO comments (id, page, author_hash, title, body, status, created_at) VALUES (1, 'board:pub', ?, 'WeakTopic', 'legacy post', 'live', 5)")
    .run(weak2.hash);
  const pair = [weak2.hash, bob.hash].sort().join('|');
  db.prepare("INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs) VALUES (7, 0, ?, 1, 2, ?, 1)")
    .run(pair, weak2.hash);
  db.prepare("INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (7, ?, 1), (7, ?, 1)")
    .run(weak2.hash, bob.hash);
  db.prepare("INSERT INTO dms (id, thread_id, sender_hash, body, enc, created_at) VALUES (9, 7, ?, 'E3.x', 3, 2)")
    .run(weak2.hash);
  db.prepare("INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (9, ?, 'oldsealed')").run(weak2.hash);
  db.prepare("INSERT INTO push_tokens (hash, platform, token, created_at) VALUES (?, 'web', 'tok-weak-1', 1)").run(weak2.hash);

  // Refused on normal writes even though profiles row already exists
  for (const [path, body] of [
    ['/api/comments/dm/pubkey', { key: weak2.key, pubkey: VALID_PUB }],
    ['/api/comments', { key: weak2.key, page: 'board:pub', title: 'X', body: 'hi' }],
    ['/api/comments/dm/send', { key: weak2.key, to: bob.hash, body: 'E3.y', sealed_to: 's', sealed_self: 's', enc: 3 }],
    ['/api/comments/prefs', { key: weak2.key, set: { receipts: 'off' } }],
  ] as [string, Row][]) {
    const res = await call(worker, env, 'POST', path, body);
    assert.equal(res.status, 400, `${path} should refuse legacy weak key write`);
    assert.equal(res.json.weak_key, true);
  }

  // Allowed to read prefs, read dm/mykeys, unregister push, and rotate
  const prefsRead = await call(worker, env, 'POST', '/api/comments/prefs', { key: weak2.key });
  assert.equal(prefsRead.status, 200);
  assert.equal(prefsRead.json.ok, true);

  const myKeys = await call(worker, env, 'POST', '/api/comments/dm/mykeys', { key: weak2.key });
  assert.equal(myKeys.status, 200);
  assert.equal(myKeys.json.keys.length, 1);

  const unreg = await call(worker, env, 'POST', '/api/comments/push/unregister', {
    key: weak2.key, token: 'tok-weak-1',
  });
  assert.equal(unreg.status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_tokens WHERE hash = ?').get(weak2.hash)!.n, 0);

  // Rotate to strong key
  const rekey = await call(worker, env, 'POST', '/api/comments/profile/rekey', {
    key: weak2.key, newkey: STRONG1, pubkey: VALID_PUB, resealed: { 9: VALID_S3 },
  });
  assert.equal(rekey.status, 200, JSON.stringify(rekey.json));

  // New strong key writes normally
  const prefsAfter = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: STRONG1, set: { receipts: 'off' },
  });
  assert.equal(prefsAfter.status, 200);
  assert.equal(prefsAfter.json.prefs.receipts, 'off');

  const pubAfter = await call(worker, env, 'POST', '/api/comments/dm/pubkey', {
    key: STRONG1, pubkey: 'B'.repeat(43),
  });
  assert.equal(pubAfter.status, 200);

  // Also check push token exclusivity on register: registering same token for bob drops any prior owner
  const reg1 = await call(worker, env, 'POST', '/api/comments/push/register', {
    key: STRONG1, platform: 'web', token: 'shared-endpoint-1',
  });
  assert.equal(reg1.status, 200);
  const reg2 = await call(worker, env, 'POST', '/api/comments/push/register', {
    key: bob.key, platform: 'web', token: 'shared-endpoint-1',
  });
  assert.equal(reg2.status, 200);
  const tokRows = db.prepare("SELECT hash FROM push_tokens WHERE token = 'shared-endpoint-1'").all() as Row[];
  assert.deepEqual(tokRows.map((r) => r.hash), [bob.hash]);

  libdb.close();
  db.close();
});

/* ================= Finding 3: Merecat Ownership Transfer & Revocation ================= */

test('Finding 3: rotation transfers Merecat chats & user_usage, revokes old key across DB/LIBDB/ChatRoom, and survives transient LIBDB failure via retryable 503', async () => {
  const { db, libdb, env } = setupEnv();
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('merecat_enabled', '1', 1, 't'), ('turnstile_skip_established', '1', 1, 't')").run();
  establish(db, ann.hash);
  publishKey(db, ann.hash);

  const now = Math.floor(Date.now() / 1000);
  const day = merecatDay();
  const hNew1 = await sha256hex(STRONG1);

  // Seed Merecat chats (including saved chat) and user_usage for ann, plus pre-existing usage on hNew1 to test sum merge
  const chat1 = Number(
    libdb.prepare("INSERT INTO chats (hash, title, created_at, last_at, msgs, saved) VALUES (?, 'Unsaved chat', ?, ?, 2, 0)")
      .run(ann.hash, now - 100, now - 50).lastInsertRowid
  );
  const chat2 = Number(
    libdb.prepare("INSERT INTO chats (hash, title, created_at, last_at, msgs, saved) VALUES (?, 'Saved chat', ?, ?, 2, 1)")
      .run(ann.hash, now - 4000000, now - 4000000).lastInsertRowid
  );
  libdb.prepare("INSERT INTO chat_msgs (chat_id, role, body, created_at) VALUES (?, 'user', 'q1', ?), (?, 'assistant', 'a1', ?)")
    .run(chat1, now - 50, chat1, now - 49);
  libdb.prepare("INSERT INTO chat_msgs (chat_id, role, body, created_at) VALUES (?, 'user', 'q2', ?), (?, 'assistant', 'a2', ?)")
    .run(chat2, now - 4000000, chat2, now - 3999999);
  libdb.prepare('INSERT INTO user_usage (day, hash, q) VALUES (?, ?, 4), (?, ?, 2)').run(day, ann.hash, day, hNew1);

  // Simulate transient LIBDB batch failure on first rotation attempt
  const origBatch = env.LIBDB.batch.bind(env.LIBDB);
  let failOnce = true;
  env.LIBDB.batch = async (stmts: unknown[]) => {
    if (failOnce) {
      failOnce = false;
      throw new Error('simulated transient LIBDB outage');
    }
    return origBatch(stmts);
  };

  const firstTry = await call(worker, env, 'POST', '/api/comments/profile/rekey', {
    key: ann.key, newkey: STRONG1, pubkey: VALID_PUB, resealed: {},
  });
  assert.equal(firstTry.status, 503, JSON.stringify(firstTry.json));
  assert.equal(firstTry.json.retryable, true);

  // Even while 503 / lib_migrated = 0, old key is ALREADY revoked on DB and LIBDB
  const oldPrefs = await call(worker, env, 'POST', '/api/comments/prefs', { key: ann.key });
  assert.deepEqual([oldPrefs.status, oldPrefs.json.blocked], [403, 'rotated']);

  for (const [path, body] of [
    ['/api/merecat/chats', { key: ann.key }],
    ['/api/merecat/chat', { key: ann.key, id: chat1 }],
    ['/api/merecat/chat/delete', { key: ann.key, id: chat1 }],
    ['/api/merecat/chat/save', { key: ann.key, id: chat1, save: 1 }],
    ['/api/merecat/ask-init', { key: ann.key, chat: chat1, q: 'follow up' }],
  ] as [string, Row][]) {
    const r = await call(worker, env, 'POST', path, body);
    assert.deepEqual([r.status, r.json.blocked], [403, 'rotated'], `${path} must refuse rotated old key`);
  }

  // Attacker presenting oldKey with a DIFFERENT newkey gets 403 rotated
  const wrongNew = await call(worker, env, 'POST', '/api/comments/profile/rekey', {
    key: ann.key, newkey: STRONG2, pubkey: VALID_PUB, resealed: {},
  });
  assert.deepEqual([wrongNew.status, wrongNew.json.blocked], [403, 'rotated']);

  // Retired old hash cannot recreate a profile row via registerMember
  await registerMember(env as unknown as LibEnv, ann.hash);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM profiles WHERE hash = ?').get(ann.hash)!.n, 0);

  // Retry with the same (ann.key, STRONG1) completes LIBDB migration and returns 200
  const retry = await call(worker, env, 'POST', '/api/comments/profile/rekey', {
    key: ann.key, newkey: STRONG1, pubkey: VALID_PUB, resealed: {},
  });
  assert.equal(retry.status, 200, JSON.stringify(retry.json));
  assert.equal(retry.json.hash, hNew1);
  assert.equal(db.prepare('SELECT lib_migrated FROM rekey_ledger WHERE old_hash = ?').get(ann.hash)!.lib_migrated, 1);

  // Verify user_usage merged cleanly (4 + 2 = 6) and old row deleted
  assert.equal(libdb.prepare('SELECT q FROM user_usage WHERE day = ? AND hash = ?').get(day, hNew1)!.q, 6);
  assert.equal(libdb.prepare('SELECT COUNT(*) AS n FROM user_usage WHERE hash = ?').get(ann.hash)!.n, 0);

  // New key lists, reads, saves, continues, and deletes the migrated chats
  const listRes = await call(worker, env, 'POST', '/api/merecat/chats', { key: STRONG1 });
  assert.equal(listRes.status, 200);
  assert.deepEqual(listRes.json.chats.map((c: Row) => c.id).sort((a: number, b: number) => a - b), [chat1, chat2]);

  const readRes = await call(worker, env, 'POST', '/api/merecat/chat', { key: STRONG1, id: chat1 });
  assert.equal(readRes.status, 200);
  assert.equal(readRes.json.msgs.length, 2);

  const saveRes = await call(worker, env, 'POST', '/api/merecat/chat/save', { key: STRONG1, id: chat1, save: 1 });
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.json.saved, 1);

  const contRes = await call(worker, env, 'POST', '/api/merecat/ask-init', { key: STRONG1, chat: chat1, q: 'continue' });
  assert.equal(contRes.status, 200);
  assert.equal(contRes.json.chatId, chat1);

  // ChatRoom WebSocket: old key is refused on #auth, new key succeeds on #auth
  const roomCtxOld = fakeCtx('chat:' + chat1);
  const roomOld = new ChatRoom(roomCtxOld, env);
  const rOld = await roomOld.fetch(new Request('https://merecatholicity.com/api/merecat/live?chat=' + chat1, { headers: { Upgrade: 'websocket' } }));
  assert.ok(rOld.upgraded);
  const wsOld: FakeSocket = roomCtxOld.sockets[0];
  await roomOld.webSocketMessage(wsOld, JSON.stringify({ t: 'auth', key: ann.key, chat: chat1 }));
  assert.equal(wsOld.frames('state')[0].phase, 'error');
  assert.deepEqual(wsOld.closed, [1008, 'unauthorized']);

  const roomCtxNew = fakeCtx('chat:' + chat1);
  const roomNew = new ChatRoom(roomCtxNew, env);
  const rNew = await roomNew.fetch(new Request('https://merecatholicity.com/api/merecat/live?chat=' + chat1, { headers: { Upgrade: 'websocket' } }));
  assert.ok(rNew.upgraded);
  const wsNew: FakeSocket = roomCtxNew.sockets[0];
  await roomNew.webSocketMessage(wsNew, JSON.stringify({ t: 'auth', key: STRONG1, chat: chat1 }));
  assert.equal(wsNew.frames('hello').length, 1);
  assert.equal(wsNew.frames('hello')[0].chatId, chat1);

  // If the new key is later locked before #ask, #ask refuses with blocked (and never trusts stale attachment)
  db.prepare('INSERT INTO locks (hash, created_at) VALUES (?, 1)').run(hNew1);
  await roomNew.webSocketMessage(wsNew, JSON.stringify({ t: 'ask', q: 'hello?' }));
  assert.equal(wsNew.frames('state').pop()!.error, 'blocked');
  db.prepare('DELETE FROM locks WHERE hash = ?').run(hNew1);

  const delRes = await call(worker, env, 'POST', '/api/merecat/chat/delete', { key: STRONG1, id: chat2 });
  assert.equal(delRes.status, 200);
  assert.equal(libdb.prepare('SELECT COUNT(*) AS n FROM chats WHERE id = ?').get(chat2)!.n, 0);

  libdb.close();
  db.close();
});

/* ================= Finding 5: Atomic Last-Admin Removal & Bootstrap Marker ================= */

test('Finding 5: atomic last-admin removal under concurrency and persistent bootstrap marker blocking ADMIN_HASHES resurrection', async () => {
  const { db, libdb, env } = setupEnv({ vars: { ADMIN_HASHES: root1.hash } });
  for (const u of [root1, adm1, adm2]) establish(db, u.hash);

  // Pre-bootstrap root1 promotes adm2, then removes root1
  const addAdm2 = await call(worker, env, 'POST', '/api/comments/admin', {
    key: root1.key, hash: adm2.hash, admin: true,
  });
  assert.equal(addAdm2.status, 200);
  assert.equal(
    db.prepare('SELECT v FROM app_settings WHERE k = ?').get(ADMINS_BOOTSTRAPPED_KEY)!.v,
    '1',
    'bootstrap marker persisted in app_settings'
  );

  const dropRoot = await call(worker, env, 'POST', '/api/comments/admin', {
    key: adm2.key, hash: root1.hash, admin: false,
  });
  assert.equal(dropRoot.status, 200);

  // root1 is no longer an admin even though still listed in ADMIN_HASHES
  assert.equal(await isAdminHash(env as unknown as LibEnv, root1.hash), false);
  const rootCheck = await call(worker, env, 'POST', '/api/comments/admin/settings', { key: root1.key });
  assert.deepEqual([rootCheck.status, rootCheck.json.error], [403, 'No.']);

  // adm2 cannot remove themselves while they are the last admin
  const dropLast = await call(worker, env, 'POST', '/api/comments/admin', {
    key: adm2.key, hash: adm2.hash, admin: false,
  });
  assert.equal(dropLast.status, 400);
  assert.match(dropLast.json.error, /last admin/i);

  // Add adm1 so there are two admins, then race concurrent removals of each other
  const addAdm1 = await call(worker, env, 'POST', '/api/comments/admin', {
    key: adm2.key, hash: adm1.hash, admin: true,
  });
  assert.equal(addAdm1.status, 200);

  // Race concurrent removals where both requests authenticate as adm1:
  // one removes adm2, the other removes adm1. The atomic guarded DELETE ensures
  // exactly one succeeds (200). The second is refused as the last admin (400), or, when adm1's
  // own removal landed before its auth check, as no admin at all (403).
  const [resA, resB] = await Promise.all([
    call(worker, env, 'POST', '/api/comments/admin', { key: adm1.key, hash: adm2.hash, admin: false }),
    call(worker, env, 'POST', '/api/comments/admin', { key: adm1.key, hash: adm1.hash, admin: false }),
  ]);
  const [won, lost] = [resA.status, resB.status].sort((a, b) => a - b);
  assert.equal(won, 200);
  assert.ok(lost === 400 || lost === 403, 'concurrent removals must leave exactly one admin: ' + lost);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get()!.n, 1);

  // Also test mutual removal race (adm1 removing adm2 vs adm2 removing adm1):
  // re-seed both first, then run both concurrently; one succeeds (200) and the
  // loser gets either 400 (last admin) or 403 (already removed before its auth check).
  const remaining = db.prepare('SELECT hash FROM admins').get()!.hash as string;
  const missingHash = remaining === adm1.hash ? adm2.hash : adm1.hash;
  const remainingKey = remaining === adm1.hash ? adm1.key : adm2.key;
  const reAdd = await call(worker, env, 'POST', '/api/comments/admin', { key: remainingKey, hash: missingHash, admin: true });
  assert.equal(reAdd.status, 200);
  const [m1, m2] = await Promise.all([
    call(worker, env, 'POST', '/api/comments/admin', { key: adm1.key, hash: adm2.hash, admin: false }),
    call(worker, env, 'POST', '/api/comments/admin', { key: adm2.key, hash: adm1.hash, admin: false }),
  ]);
  assert.equal([m1.status, m2.status].filter((s) => s === 200).length, 1);
  assert.ok([m1.status, m2.status].every((s) => s === 200 || s === 400 || s === 403));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get()!.n, 1);
  const survivorHash = db.prepare('SELECT hash FROM admins').get()!.hash as string;
  // Ensure adm2 is the remaining admin for the next step
  if (survivorHash !== adm2.hash) {
    await call(worker, env, 'POST', '/api/comments/admin', { key: adm1.key, hash: adm2.hash, admin: true });
    await call(worker, env, 'POST', '/api/comments/admin', { key: adm2.key, hash: adm1.hash, admin: false });
  }

  // Even if admins table is forcefully emptied after bootstrap, root1 cannot regain authority
  db.prepare('DELETE FROM admins').run();
  await ensureAdminsSeeded(env as unknown as LibEnv);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admins').get()!.n, 0, 'ensureAdminsSeeded must never re-seed once bootstrapped');
  assert.equal(await isAdminHash(env as unknown as LibEnv, root1.hash), false);
  assert.equal(await requireAdmin(env as unknown as LibEnv, root1.key), false);
  assert.deepEqual(await adminRoster(env as unknown as LibEnv), []);

  // ADMINS_BOOTSTRAPPED_KEY cannot be edited or leaked via /admin/settings
  db.prepare('INSERT INTO admins (hash, added_by, created_at) VALUES (?, ?, 1)').run(adm2.hash, 'test');
  const settings = await call(worker, env, 'POST', '/api/comments/admin/settings', {
    key: adm2.key, set: { [ADMINS_BOOTSTRAPPED_KEY]: '0' },
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.json.settings[ADMINS_BOOTSTRAPPED_KEY], undefined, 'bootstrap marker must not leak in settings');
  assert.equal(db.prepare('SELECT v FROM app_settings WHERE k = ?').get(ADMINS_BOOTSTRAPPED_KEY)!.v, '1');

  libdb.close();
  db.close();
});
