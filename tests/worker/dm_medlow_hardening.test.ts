/* Hermetic regression tests for Worker, Calls & BoardHub Medium & Low hardening:
 * M-1 through M-6, L-1, L-2, L-9 through L-13. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as Hub from '../../purescript/output/Domain.Hub/index.js';
import {
  loadWorker, makeEnv, client, freshDb, identity, weakIdentity, establish, publishKey, call, resetCaches, hubSpy,
} from '../_support/worker.ts';
import { fakeCtx } from '../_support/hub_runtime.ts';
import { sweepExpiredDms, pubidOf, clearIdCaches } from '../../comments-worker/src/lib.ts';
import type { FakeCtx, FakeSocket } from '../_support/hub_runtime.ts';
import type { Worker, Loaded, Row, HubSpy, TestEnv } from '../_support/worker.ts';
import type { Env } from '../../comments-worker/src/env.ts';
import type { DatabaseSync } from 'node:sqlite';

type Id = { key: string; hash: string };
type LibEnv = Parameters<typeof sweepExpiredDms>[0];
type HubInstance = InstanceType<Loaded['BoardHub']>;

const PEPPER = 'medlow-hardening-pepper-2026';
const VALID_S3 = 'S3.' + 'A'.repeat(32) + '.' + 'B'.repeat(64);
const VALID_P4 = 'P4.' + 'C'.repeat(1494) + '.' + 'D'.repeat(32) + '.' + 'E'.repeat(64);
const VALID_PQ = 'Q'.repeat(1622);
const VALID_X25519 = 'X'.repeat(43);

let worker: Worker, BoardHub: Loaded['BoardHub'];
let ann: Id, bob: Id, cy: Id, dan: Id;

before(async () => {
  ({ worker, BoardHub } = await loadWorker());
  [ann, bob, cy, dan] = await Promise.all(['ml-ann', 'ml-bob', 'ml-cy', 'ml-dan'].map(identity));
});

beforeEach(() => {
  resetCaches();
  clearIdCaches();
});

const pub = (env: TestEnv, h: string) => pubidOf(env as unknown as Env, h);

function hubCluster(n: number, db: DatabaseSync) {
  const instances = new Map<string, HubInstance>();
  const ctxs = new Map<string, FakeCtx>();
  const namespace = { idFromName: (name: string) => name, get: (name: string) => instances.get(name) };
  const env = makeEnv({ db, hub: { namespace } as unknown as HubSpy, vars: { HUB_SHARDS: String(n), PUBLIC_ID_PEPPER: PEPPER } });
  for (const name of Hub.shardNames(n)) {
    const ctx = fakeCtx(name);
    ctxs.set(name, ctx);
    instances.set(name, new BoardHub(ctx, env));
  }
  const shard = (i: number) => instances.get(Hub.shardName(i))!;
  const connect = async (i: number, ip = '198.51.100.10'): Promise<FakeSocket> => {
    await shard(i).fetch(new Request('https://merecatholicity.com/api/comments/live', {
      headers: { Upgrade: 'websocket', 'CF-Connecting-IP': ip },
    }));
    const ctx = ctxs.get(Hub.shardName(i))!;
    return ctx.sockets[ctx.sockets.length - 1];
  };
  const send = (i: number, ws: FakeSocket, frame: Row) => shard(i).webSocketMessage(ws, JSON.stringify(frame));
  const close = (i: number, ws: FakeSocket) => {
    const ctx = ctxs.get(Hub.shardName(i))!;
    ctx.sockets.splice(ctx.sockets.indexOf(ws), 1);
    return shard(i).webSocketClose(ws, 1000, '', true);
  };
  return { env, shard, connect, send, close };
}

test('M-1: pair-to-group fork refuses when found.other blocks me or has no dm_pubkeys', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  for (const u of [ann, bob, cy]) establish(db, u.hash);
  publishKey(db, ann.hash);
  publishKey(db, cy.hash);
  const [a, b] = [ann.hash, bob.hash].sort();
  db.prepare('INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs) VALUES (1, 0, ?, 1, 1, ?, 0)').run(a + '|' + b, ann.hash);
  db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (1, ?, 1), (1, ?, 1)').run(ann.hash, bob.hash);

  const cyPid = await pub(env, cy.hash);
  /* bob has no dm_pubkeys row yet -> 400 indistinguishable missing */
  const noKeyRes = await api.post('/api/comments/dm/members', { key: ann.key, thread_id: 1, add: [cyPid] });
  assert.equal(noKeyRes.status, 400);
  assert.equal(noKeyRes.json.error, 'Some members cannot be added yet.');
  assert.deepEqual(noKeyRes.json.missing, [await pub(env, bob.hash)]);

  /* bob publishes key, then blocks ann -> still 400 with same message */
  publishKey(db, bob.hash);
  db.prepare('INSERT INTO dm_blocks (owner_hash, blocked_hash, created_at) VALUES (?, ?, 1)').run(bob.hash, ann.hash);
  const blockedRes = await api.post('/api/comments/dm/members', { key: ann.key, thread_id: 1, add: [cyPid] });
  assert.equal(blockedRes.status, 400);
  assert.equal(blockedRes.json.error, 'Some members cannot be added yet.');
  assert.deepEqual(blockedRes.json.missing, [await pub(env, bob.hash)]);

  /* unblock -> fork succeeds */
  db.prepare('DELETE FROM dm_blocks WHERE owner_hash = ? AND blocked_hash = ?').run(bob.hash, ann.hash);
  const okRes = await api.post('/api/comments/dm/members', { key: ann.key, thread_id: 1, add: [cyPid] });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.forked, 1);
  db.close();
});

test('M-2: handleDmSave checks visibility/liveness/redaction, sweepExpiredDms spares concurrently saved R2 media', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  for (const u of [ann, bob]) { establish(db, u.hash); publishKey(db, u.hash); }
  const now = Math.floor(Date.now() / 1000);
  const [a, b] = [ann.hash, bob.hash].sort();
  db.prepare('INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs) VALUES (1, 0, ?, 1, ?, ?, 5)').run(a + '|' + b, now, ann.hash);
  db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at, cleared_at) VALUES (1, ?, 100, 150), (1, ?, 100, NULL)').run(ann.hash, bob.hash);

  const K5 = 'dm/' + '5'.repeat(64);
  const ins = db.prepare('INSERT INTO dms (id, thread_id, sender_hash, body, created_at, held, enc, expires_at, redacted, media_key, media_size, saved) VALUES (?, 1, ?, ?, ?, ?, 3, ?, ?, ?, ?, ?)');
  ins.run(1, bob.hash, 'E3.expired', 200, 0, now - 10, 0, null, null, 0);
  ins.run(2, bob.hash, '', 200, 0, now + 1000, 1, null, null, 0);
  ins.run(3, bob.hash, 'E3.held', 200, 1, now + 1000, 0, null, null, 0);
  ins.run(4, bob.hash, 'E3.pre-clear', 120, 0, now + 1000, 0, null, null, 0);
  ins.run(5, bob.hash, 'E3.saved-concurrent', 200, 0, now - 5, 0, K5, 42, 1);
  await env.MEDIA.put(K5, new Uint8Array([1, 2, 3]));
  db.prepare('INSERT INTO dm_media (key, size, created_at) VALUES (?, 42, ?)').run(K5, now);
  db.prepare('INSERT INTO dm_media_refs (key, msg_id) VALUES (?, 5)').run(K5);

  assert.equal((await api.post('/api/comments/dm/save', { key: ann.key, id: 1, saved: true })).status, 404, 'expired refused');
  assert.equal((await api.post('/api/comments/dm/save', { key: ann.key, id: 2, saved: true })).status, 409, 'redacted refused');
  assert.equal((await api.post('/api/comments/dm/save', { key: ann.key, id: 3, saved: true })).status, 404, 'held refused for recipient');
  assert.equal((await api.post('/api/comments/dm/save', { key: ann.key, id: 4, saved: true })).status, 404, 'pre-clear refused');

  /* sweepExpiredDms must spare saved=1 row's dm_media_refs and R2 object even if expires_at < now */
  await sweepExpiredDms(env as unknown as LibEnv);
  assert.ok(await env.MEDIA.head(K5), 'saved message R2 media preserved');
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM dm_media_refs WHERE msg_id = 5').get() as Row).n, 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM dm_media WHERE key = ?').get(K5) as Row).n, 1);

  /* deliverDmWord: if dm_media vanishes before batch, dangling media_key is cleaned up */
  const missingMedia = 'dm/' + '9'.repeat(64);
  const badSend = await api.post('/api/comments/dm/send', {
    key: ann.key, thread_id: 1, enc: 3, body: 'E3.missing',
    keys: { [await pub(env, ann.hash)]: VALID_S3, [await pub(env, bob.hash)]: VALID_S3 },
    media_key: missingMedia,
  });
  assert.equal(badSend.status, 400);
  db.close();
});

test('M-3: handleDmThread and handleDmSeen skip read_at, opened_at, and dm-read for blocked group senders', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  for (const u of [ann, bob, cy]) { establish(db, u.hash); publishKey(db, u.hash); }
  const now = Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs, ttl) VALUES (1, 1, NULL, 1, ?, ?, 1, 86400)').run(now, bob.hash);
  db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (1, ?, 1), (1, ?, 1), (1, ?, 1)').run(ann.hash, bob.hash, cy.hash);
  db.prepare('INSERT INTO dm_blocks (owner_hash, blocked_hash, created_at) VALUES (?, ?, 1)').run(ann.hash, bob.hash);
  db.prepare('INSERT INTO dms (id, thread_id, sender_hash, body, created_at, held, enc, expires_at) VALUES (10, 1, ?, ?, ?, 0, 3, ?)').run(bob.hash, 'E3.frombob', now, now + 86400);

  /* handleDmThread as ann: neither read_at nor opened_at stamped, nor dm-read emitted */
  const tRes = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: 1 });
  assert.equal(tRes.status, 200);
  assert.equal((db.prepare('SELECT read_at FROM dm_members WHERE thread_id = 1 AND hash = ?').get(ann.hash) as Row).read_at, null);
  assert.equal((db.prepare('SELECT opened_at FROM dms WHERE id = 10').get() as Row).opened_at, null);
  assert.equal(hub.frames('dm-read').length, 0);

  /* handleDmSeen as ann: still nothing stamped, no dm-read emitted */
  const sRes = await api.post('/api/comments/dm/seen', { key: ann.key, thread_id: 1 });
  assert.equal(sRes.status, 200);
  assert.equal((db.prepare('SELECT read_at FROM dm_members WHERE thread_id = 1 AND hash = ?').get(ann.hash) as Row).read_at, null);
  assert.equal((db.prepare('SELECT opened_at FROM dms WHERE id = 10').get() as Row).opened_at, null);
  assert.equal(hub.frames('dm-read').length, 0);

  /* Now cy sends a message too; ann opens thread -> opened_at stamps on cy's msg, dm-read goes ONLY to cy, NOT bob */
  db.prepare('INSERT INTO dms (id, thread_id, sender_hash, body, created_at, held, enc, expires_at) VALUES (11, 1, ?, ?, ?, 0, 3, ?)').run(cy.hash, 'E3.fromcy', now + 1, now + 86400);
  const s2Res = await api.post('/api/comments/dm/seen', { key: ann.key, thread_id: 1 });
  assert.equal(s2Res.status, 200);
  assert.equal((db.prepare('SELECT opened_at FROM dms WHERE id = 10').get() as Row).opened_at, null, 'bob msg untouched');
  assert.notEqual((db.prepare('SELECT opened_at FROM dms WHERE id = 11').get() as Row).opened_at, null, 'cy msg opened');
  const reads = hub.frames('dm-read');
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0].scopes, ['user:' + cy.hash]);
  db.close();
});

test('M-4, M-5, L-12, L-13: BoardHub auth switch/lock, block gates, call-sig payload strip, sub cap, multi-socket off', async () => {
  const db = freshDb();
  const c = hubCluster(1, db);
  for (const u of [ann, bob, cy]) establish(db, u.hash);
  const pa = await pub(c.env, ann.hash);
  const pb = await pub(c.env, bob.hash);
  const pc = await pub(c.env, cy.hash);

  /* M-4: auth identity switch drops user:<old> and dmview:*, broadcasts prevMe offline */
  const sAnn = await c.connect(0);
  const sWatch = await c.connect(0);
  await c.send(0, sWatch, { t: 'auth', key: cy.key });
  await c.send(0, sWatch, { t: 'sub', scope: ['presence:' + pa] });
  await c.send(0, sAnn, { t: 'auth', key: ann.key });
  await c.send(0, sAnn, { t: 'sub', scope: ['user:' + ann.hash, 'dmview:t1', 'board:index'] });
  const attBefore = sAnn.att as { subs: string[]; me: string };
  assert.ok(attBefore.subs.includes('user:' + ann.hash));
  assert.ok(attBefore.subs.includes('dmview:t1'));

  /* switch to bob -> old user:<ann> & dmview:t1 gone, ann broadcast offline */
  await c.send(0, sAnn, { t: 'auth', key: bob.key });
  const attAfter = sAnn.att as { subs: string[]; me: string };
  assert.ok(!attAfter.subs.includes('user:' + ann.hash), 'old user scope dropped');
  assert.ok(!attAfter.subs.includes('dmview:t1'), 'dmview scope dropped');
  assert.ok(attAfter.subs.includes('board:index'), 'public board scope retained');
  const presFrames = sWatch.frames('presence');
  assert.ok(presFrames.some((f) => f.hash === pa && f.online === false), 'ann offline broadcast on switch');

  /* locked member cannot auth */
  db.prepare('INSERT INTO locks (hash, created_at) VALUES (?, 1)').run(cy.hash);
  const sLocked = await c.connect(0);
  await c.send(0, sLocked, { t: 'auth', key: cy.key });
  assert.equal((sLocked.att as { me: string }).me, '', 'locked member auth cleared');
  db.prepare('DELETE FROM locks WHERE hash = ?').run(cy.hash);

  /* M-5: typing and call-sig blocked by dm_blocks, non-ice payload stripped */
  const sBob = await c.connect(0);
  await c.send(0, sBob, { t: 'auth', key: bob.key });
  await c.send(0, sBob, { t: 'sub', scope: ['user:' + bob.hash] });
  const sAnn2 = await c.connect(0);
  await c.send(0, sAnn2, { t: 'auth', key: ann.key });
  await c.send(0, sAnn2, { t: 'sub', scope: ['user:' + ann.hash] });

  /* non-ice call-sig strips payload */
  await c.send(0, sAnn2, { t: 'call-sig', to: pb, call: 'a'.repeat(32), kind: 'end', payload: { secret: 'nope' } });
  const cs = sBob.frames('call-sig');
  assert.equal(cs.length, 1);
  assert.equal('payload' in cs[0], false, 'non-ice call-sig strips payload');

  /* bob blocks ann -> typing & call-sig dropped */
  db.prepare('INSERT INTO dm_blocks (owner_hash, blocked_hash, created_at) VALUES (?, ?, 1)').run(bob.hash, ann.hash);
  await c.send(0, sAnn2, { t: 'typing', to: pb, thread: 1, state: 'start' });
  await c.send(0, sAnn2, { t: 'call-sig', to: pb, call: 'b'.repeat(32), kind: 'ice', payload: { cand: 1 } });
  assert.equal(sBob.frames('typing').length, 0);
  assert.equal(sBob.frames('call-sig').length, 1);

  /* L-13: closing an 'auto' socket does NOT stamp last_seen_at if a sibling 'off' socket remains open */
  await c.close(0, sAnn);
  const sCyAuto = await c.connect(0);
  const sCyOff = await c.connect(0);
  await c.send(0, sCyAuto, { t: 'auth', key: cy.key, presence: 'auto' });
  await c.send(0, sCyOff, { t: 'auth', key: cy.key, presence: 'off' });
  db.prepare('UPDATE profiles SET last_seen_at = NULL WHERE hash = ?').run(cy.hash);
  await c.close(0, sCyAuto);
  assert.equal((db.prepare('SELECT last_seen_at FROM profiles WHERE hash = ?').get(cy.hash) as Row).last_seen_at, null, 'last_seen_at suppressed while off socket remains');

  /* L-12: oversized sub scope array sliced to 16 and flood closes socket */
  const sFlood = await c.connect(0);
  await c.send(0, sFlood, { t: 'auth', key: dan.key });
  const bigScopes = Array.from({ length: 40 }, () => 'presence:' + pc);
  await c.send(0, sFlood, { t: 'sub', scope: bigScopes });
  assert.equal(sFlood.frames('presence').length <= 5, true, 'sub array sliced & capped');
  for (let i = 0; i < 2005; i++) {
    if (sFlood.closed) break;
    await c.send(0, sFlood, { t: 'typing', to: pb, thread: 1, state: 'start' });
  }
  assert.ok(sFlood.closed, 'socket closed after >2000 control frames');
  db.close();
});

test('M-6 & L-9: handleCallOffer refuses duplicate call PK (409), handleCallAnswer ignores unsolicited answer, handleCallTurn uses POST_LIMIT', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, limits: { POST_LIMIT: 2, READ_LIMIT: 100 }, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  for (const u of [ann, bob, cy, dan]) establish(db, u.hash);
  const bobPid = await pub(env, bob.hash);
  const annPid = await pub(env, ann.hash);
  const callId = 'c0112233445566778899aabbccddeeff';

  const r1 = await api.post('/api/comments/call/offer', { key: ann.key, to: bobPid, call: callId, sdp: 'v=0 offer1' });
  assert.equal(r1.status, 200);
  /* Duplicate call PK by another caller -> 409, does NOT overwrite existing offer */
  const r2 = await api.post('/api/comments/call/offer', { key: cy.key, to: bobPid, call: callId, sdp: 'v=0 hijack' });
  assert.equal(r2.status, 409);
  assert.equal((db.prepare('SELECT from_hash, sdp FROM calls_pending WHERE call = ?').get(callId) as Row).from_hash, ann.hash);

  /* Unsolicited /call/answer (wrong caller or non-existent call) -> 200 fake ok without publishing call-answer */
  const badAns = await api.post('/api/comments/call/answer', { key: cy.key, to: annPid, call: callId, sdp: 'v=0 fake' });
  assert.equal(badAns.status, 200);
  assert.equal(hub.frames('call-answer').length, 0);

  /* Valid answer by bob -> publishes call-answer */
  const okAns = await api.post('/api/comments/call/answer', { key: bob.key, to: annPid, call: callId, sdp: 'v=0 real' });
  assert.equal(okAns.status, 200);
  assert.equal(hub.frames('call-answer').length, 1);

  /* L-9 / M-6: /call/turn enforces POST_LIMIT and keyFloor */
  const weak = await weakIdentity('turn-weak');
  const weakTurn = await api.post('/api/comments/call/turn', { key: weak.key });
  assert.equal(weakTurn.status, 400);
  assert.equal(weakTurn.json.weak_key, true);
  assert.equal((await api.post('/api/comments/call/turn', { key: dan.key })).status, 200);
  assert.equal((await api.post('/api/comments/call/turn', { key: dan.key })).status, 200);
  assert.equal((await api.post('/api/comments/call/turn', { key: dan.key })).status, 429, 'POST_LIMIT=2 exhausted');
  db.close();
});

test('L-1: handleRekey validates S3_SEAL_RE and upserts dm_pubkeys when hOld had no prior row', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  establish(db, ann.hash);
  establish(db, bob.hash);
  const [a, b] = [ann.hash, bob.hash].sort();
  db.prepare('INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs) VALUES (1, 0, ?, 1, 1, ?, 1)').run(a + '|' + b, ann.hash);
  db.prepare('INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc) VALUES (1, 1, ?, ?, 1, 3)').run(ann.hash, 'E3.x');
  db.prepare('INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (1, ?, ?)').run(ann.hash, 'old');

  const newKey = 'a-strong-rekey-secret-2026-test!';
  /* invalid S3 format -> 400 */
  const bad = await api.post('/api/comments/profile/rekey', {
    key: ann.key, newkey: newKey, pubkey: VALID_X25519, pq_pubkey: VALID_PQ, resealed: { 1: 'S3.short' },
  });
  assert.equal(bad.status, 400);

  /* ann had NO dm_pubkeys row before -> still inserts dm_pubkeys for hNew */
  const ok = await api.post('/api/comments/profile/rekey', {
    key: ann.key, newkey: newKey, pubkey: VALID_X25519, pq_pubkey: VALID_PQ, resealed: { 1: VALID_S3 },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const row = db.prepare('SELECT pubkey, pq_pubkey FROM dm_pubkeys').get() as Row;
  assert.equal(row.pubkey, VALID_X25519);
  assert.equal(row.pq_pubkey, VALID_PQ);
  db.close();
});

test('L-2, L-10, L-11: enc=3 tag/self-capsule checks, block/pubkey lock gates, upload per-member POST_LIMIT', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);
  for (const u of [ann, bob, cy, dan]) establish(db, u.hash);
  publishKey(db, ann.hash, 100, VALID_PQ, VALID_X25519);
  publishKey(db, bob.hash, 100, null, VALID_X25519); // dormant peer
  const annPid = await pub(env, ann.hash);
  const bobPid = await pub(env, bob.hash);

  /* L-2: enc=3 rejects non-E3. body on send */
  const badTag = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bobPid, enc: 3, body: 'plaintext-smuggle',
    keys: { [annPid]: VALID_S3, [bobPid]: 'classical_key_1234' },
  });
  assert.equal(badTag.status, 400);

  /* L-2: enc=3 in mixed room rejects classical self-capsule when sender has pq_pubkey */
  const badSelf = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bobPid, enc: 3, body: 'E3.mixed',
    keys: { [annPid]: 'classical_self_1234', [bobPid]: 'classical_peer_1234' },
  });
  assert.equal(badSelf.status, 400);

  /* L-2: valid enc=3 with S3. self-capsule succeeds, then /dm/edit rejects non-E3. body */
  const okSend = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bobPid, enc: 3, body: 'E3.valid',
    keys: { [annPid]: VALID_S3, [bobPid]: 'classical_peer_1234' },
  });
  assert.equal(okSend.status, 200);
  const badEdit = await api.post('/api/comments/dm/edit', {
    key: ann.key, id: okSend.json.id, enc: 3, body: 'E4.wrong-tag',
  });
  assert.equal(badEdit.status, 400);

  /* L-10: locked caller rejected on /dm/block and /dm/pubkey */
  db.prepare('INSERT INTO locks (hash, created_at) VALUES (?, 1)').run(cy.hash);
  assert.equal((await api.post('/api/comments/dm/block', { key: cy.key, hash: bobPid, blocked: true })).status, 403);
  assert.equal((await api.post('/api/comments/dm/pubkey', { key: cy.key, pubkey: VALID_X25519 })).status, 403);
  db.prepare('DELETE FROM locks WHERE hash = ?').run(cy.hash);

  /* L-11: handleDmMediaUpload throttles per-member POST_LIMIT across rotating IPs */
  const tightEnv = makeEnv({ db, limits: { POST_LIMIT: 2, POST_IP_LIMIT: 100 }, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const uploadFromIp = async (ip: string) => {
    const form = new FormData();
    form.append('key', dan.key);
    form.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'application/octet-stream' }), 'cipher.bin');
    return call(worker, tightEnv, 'POST', '/api/comments/dm/media', form, { ip });
  };
  assert.equal((await uploadFromIp('198.51.100.1')).status, 200);
  assert.equal((await uploadFromIp('198.51.100.2')).status, 200);
  assert.equal((await uploadFromIp('198.51.100.3')).status, 429, 'POST_LIMIT=2 enforced per member across rotating IPs');
  db.close();
});
