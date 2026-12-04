/* merecat's master switch (app_settings `merecat_enabled`, Domain.Merecat,
 * 2026-12-03). The owner's word: "every possible merecat feature should be
 * gated by a slider in the admin settings", then switched off for everyone.
 *
 * What would break silently, each asserted by RUNNING the road:
 * - the switch ships CLOSED: a database that has never had the row reads off,
 *   and /config tells the client so (the tab, the page, the picker, the chip);
 * - one member-facing road left open in a wall of closed ones — a chat list,
 *   a forward, the usage read, an ask, the socket upgrade, the admin's own
 *   summons lever — answered as anything but the plain not-found;
 * - a @merecat in a live forum post still summoning the librarian;
 * - the librarian's profile still served;
 * - the admin's save dropped by the settings allowlist, so the slider reports
 *   success and nothing changes;
 * - the admin's management doors (the dials, the Q&A observation) closed with
 *   the feature, so the owner could not tend what waits. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, freshDb, identity, establish, call, client, resetCaches } from '../_support/worker.ts';
import { MERECAT_BOT } from '../../comments-worker/src/lib.ts';
import type { Worker, Row } from '../_support/worker.ts';

type Id = { key: string; hash: string };
let worker: Worker, adm: Id, bob: Id;
before(async () => {
  ({ worker } = await loadWorker());
  [adm, bob] = await Promise.all(['adm', 'bob'].map(identity));
});
beforeEach(resetCaches);

/* A board with one topic, both identities established, adm on the roster, and
   a CHAT namespace that records every Durable Object the worker reaches for. */
function site({ on }: { on?: boolean } = {}) {
  const db = freshDb();
  for (const who of [adm, bob]) establish(db, who.hash);
  db.prepare('INSERT INTO admins (hash, added_by, created_at) VALUES (?, ?, 1)').run(adm.hash, 'seed');
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('turnstile_skip_established', '1', 1, 'test')").run();
  if (on != null) db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('merecat_enabled', ?, 1, 'test')").run(on ? '1' : '0');
  db.prepare("INSERT INTO profiles (hash, nick, bio, created_at) VALUES (?, 'merecat', 'the librarian', 1) ON CONFLICT(hash) DO UPDATE SET nick = 'merecat'")
    .run(MERECAT_BOT.hash);
  const topic = Number(db.prepare("INSERT INTO comments (page, parent_id, title, author_hash, body, status, created_at) VALUES ('board:pub', NULL, 'A thread', ?, 'the opening post', 'live', 10)")
    .run(adm.hash).lastInsertRowid);
  const rooms: string[] = [];
  const env = makeEnv({ db, vars: { ADMIN_HASHES: adm.hash } });
  env.CHAT = {
    idFromName: (n: string) => n,
    get: (id: string) => ({ fetch: async () => { rooms.push(id); return new Response('{"ok":true}', { status: 200 }); } }),
  };
  return { db, env, topic, rooms };
}

/* Every member-facing road, with a body that would otherwise pass its own checks. */
const ROADS: Array<[string, (k: string) => Row]> = [
  ['/api/merecat/chats', (k) => ({ key: k })],
  ['/api/merecat/chat', (k) => ({ key: k, id: 1 })],
  ['/api/merecat/chat/delete', (k) => ({ key: k, id: 1 })],
  ['/api/merecat/chat/save', (k) => ({ key: k, id: 1, saved: true })],
  ['/api/merecat/forward', (k) => ({ key: k, chat: 1, msg: 1, topic: 1 })],
  ['/api/merecat/usage', (k) => ({ key: k })],
  ['/api/merecat/ask-init', (k) => ({ key: k, q: 'What is the Creed?' })],
  ['/api/merecat/mention', (k) => ({ key: k, id: 1 })],
];

test('the switch ships closed, and the client is told', async () => {
  const { db, env } = site();
  const r = await call(worker, env, 'GET', '/api/comments/config');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.merecat, { enabled: false }, 'no row at all must read as OFF');
  db.close();
});

test('off, every member-facing road answers as a page that never was — admins included', async () => {
  const { db, env } = site({ on: false });
  for (const who of [bob, adm]) {
    for (const [path, body] of ROADS) {
      const r = await call(worker, env, 'POST', path, body(who.key));
      assert.equal(r.status, 404, path + ' ' + r.text);
      assert.deepEqual(r.json, { ok: false, error: 'No such page.' }, path);
    }
  }
  const ws = await call(worker, env, 'GET', '/api/merecat/live?chat=1', undefined, { headers: { Upgrade: 'websocket' } });
  assert.equal(ws.status, 404, 'the socket upgrade too');
  db.close();
});

test('off, a @merecat in a live post summons nobody', async () => {
  const { db, env, topic, rooms } = site({ on: false });
  const r = await call(worker, env, 'POST', '/api/comments', { key: bob.key, topic, body: '@merecat what does Vincent say?' });
  assert.equal(r.status, 200, r.text);
  await r.ctx.settle();
  assert.deepEqual(rooms, [], 'no ChatRoom was reached for a mention');
  db.close();
});

test('on, the same post summons the librarian (the gate is the switch, not a broken road)', async () => {
  const { db, env, topic, rooms } = site({ on: true });
  const r = await call(worker, env, 'POST', '/api/comments', { key: bob.key, topic, body: '@merecat what does Vincent say?' });
  assert.equal(r.status, 200, r.text);
  await r.ctx.settle();
  assert.equal(rooms.length, 1);
  assert.match(rooms[0], /^mention:\d+$/);
  db.close();
});

test("the librarian's profile exists only while it is switched on", async () => {
  let { db, env } = site({ on: false });
  let r = await call(worker, env, 'GET', '/api/comments/profile?hash=' + MERECAT_BOT.hash);
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'No such profile.');
  /* a member's profile is untouched by the switch */
  r = await call(worker, env, 'GET', '/api/comments/profile?hash=' + bob.hash);
  assert.equal(r.status, 200);
  db.close();
  resetCaches();
  ({ db, env } = site({ on: true }));
  r = await call(worker, env, 'GET', '/api/comments/profile?hash=' + MERECAT_BOT.hash);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.profile.nick, 'merecat');
  db.close();
});

test('the admin slider saves, normalised, and the roads open', async () => {
  const { db, env } = site();
  const api = client(worker, env);
  let r = await api.post('/api/comments/admin/settings', { key: adm.key, set: { merecat_enabled: 'true' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(db.prepare("SELECT v FROM app_settings WHERE k = 'merecat_enabled'").get()!.v, '1', 'the allowlist kept it, coerced to 1');
  resetCaches();
  r = await api.get('/api/comments/config');
  assert.deepEqual(r.json.merecat, { enabled: true });
  r = await api.post('/api/merecat/chats', { key: bob.key });
  assert.equal(r.status, 200, r.text);
  r = await api.post('/api/comments/admin/settings', { key: adm.key, set: { merecat_enabled: 'nonsense' } });
  assert.equal(db.prepare("SELECT v FROM app_settings WHERE k = 'merecat_enabled'").get()!.v, '0', 'anything but yes is off');
  /* a member cannot flip it */
  r = await api.post('/api/comments/admin/settings', { key: bob.key, set: { merecat_enabled: '1' } });
  assert.equal(db.prepare("SELECT v FROM app_settings WHERE k = 'merecat_enabled'").get()!.v, '0');
  db.close();
});

test("off, the admin's management doors stay open: the dials and the Q&A observation", async () => {
  const { db, env } = site({ on: false });
  for (const path of ['/api/merecat/backends', '/api/merecat/admin/threads']) {
    const r = await call(worker, env, 'POST', path, { key: adm.key });
    assert.equal(r.status, 200, path + ' ' + r.text);
  }
  db.close();
});

/* "There should be no mention of merecat anywhere if its gated" (the owner,
   2026-12-03). What it already wrote stays in D1 but leaves every reader's view
   while the switch is off — its forum replies through the one visibility
   fragment (shadowExcl), its bells through notifHideMerecat — and comes back
   untouched when the switch goes on. */
function withTrail(on: boolean) {
  const s = site({ on });
  const reply = Number(s.db.prepare("INSERT INTO comments (page, parent_id, title, author_hash, body, status, created_at) VALUES ('board:pub', ?, NULL, ?, 'the librarian answers', 'live', 20)")
    .run(s.topic, MERECAT_BOT.hash).lastInsertRowid);
  s.db.prepare("INSERT INTO comments (page, parent_id, title, author_hash, body, status, created_at) VALUES ('board:pub', ?, NULL, ?, 'a member answers', 'live', 30)")
    .run(s.topic, bob.hash);
  const bell = "INSERT INTO notifications (recipient_hash, kind, topic_id, comment_id, actor_hash, created_at) VALUES (?, ?, ?, ?, ?, 40)";
  s.db.prepare(bell).run(adm.hash, 'merecat', 1, 0, null);                    // "merecat answered"
  s.db.prepare(bell).run(adm.hash, 'reply', s.topic, reply, MERECAT_BOT.hash); // its forum reply to adm
  s.db.prepare(bell).run(adm.hash, 'reply', s.topic, reply + 1, bob.hash);     // a member's: always shown
  return s;
}

for (const on of [false, true]) {
  test(`${on ? 'on' : 'off'}, the librarian's past replies and bells are ${on ? 'back, untouched' : 'nowhere'}`, async () => {
    const { db, env, topic } = withTrail(on);
    const api = client(worker, env);
    const t = await api.get('/api/comments/board/topic?id=' + topic);
    assert.equal(t.status, 200, t.text);
    const text = t.text;
    assert.equal(text.includes('the librarian answers'), on, 'its reply in the thread');
    assert.ok(text.includes('a member answers'), "a member's reply is untouched");
    const n = await api.post('/api/comments/notifications', { key: adm.key });
    assert.equal(n.status, 200, n.text);
    assert.equal(n.json.items.length, on ? 3 : 1, 'the bell list');
    assert.equal(n.json.unread_total, on ? 3 : 1, "the list's own count");
    assert.equal(n.json.total, on ? 3 : 1);
    const u = await api.post('/api/comments/notifications/unread', { key: adm.key });
    assert.equal(u.json.unread, on ? 3 : 1, 'the badge adds up with the list');
    db.close();
  });
}
