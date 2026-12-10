/* PQC hybrid DMs (X-Wing / MLKEM768-X25519 + S3 self-seals, 2026-12):
 * dual-key publishing (/dm/pubkey), pq_pubkey propagation (/dm/roster, /dm/thread,
 * announceDmMembers), enc = 4 enforcement (E4. body + P4./S3. capsules only,
 * edit downgrade refusal), mixed upgraded/dormant rooms (enc = 3 with S3.+P4.+
 * X25519), silent background dm_keys CAS migration (/dm/mykeys?legacy_only +
 * /dm/pubkey reseal), and /profile/rekey pq_pubkey rotation/clearing.
 *
 * Every road runs through default.fetch over real SQLite with real
 * @noble/post-quantum ml_kem768_x25519 + tweetnacl primitives. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';
import * as Dm from '../../purescript/output/Domain.Dm/index.js';
import { ensurePairThread, sha256hex } from '../../comments-worker/src/lib.ts';
import { loadWorker, makeEnv, client, freshDb, identity, establish, publishKey, resetCaches, netSpy, hubSpy } from '../_support/worker.ts';
import type { Worker, Row } from '../_support/worker.ts';
import type { DatabaseSync } from 'node:sqlite';

type Id = { key: string; hash: string };
type WEnv = Parameters<typeof ensurePairThread>[0];

const STRONG = 'a-brand-new-strong-pqc-key-2026!';
let worker: Worker;
let ann: Id, bob: Id, cy: Id;
let net: ReturnType<typeof netSpy>;

before(async () => {
  ({ worker } = await loadWorker());
  [ann, bob, cy] = await Promise.all(['pqc-ann', 'pqc-bob', 'pqc-cy'].map(identity));
  net = netSpy();
});
after(() => net.restore());
beforeEach(() => {
  resetCaches();
  net.calls.length = 0;
});

const b64u = (u8: Uint8Array) => Buffer.from(u8).toString('base64url');
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

function xwingGen() {
  const kp = ml_kem768_x25519.keygen();
  return { publicKey: kp.publicKey, secretKey: kp.secretKey, b64: b64u(kp.publicKey) };
}

function x25519Gen() {
  const kp = nacl.box.keyPair();
  return { publicKey: kp.publicKey, secretKey: kp.secretKey, b64: b64u(kp.publicKey) };
}

function sealS3(contentKey: Uint8Array, symKey: Uint8Array): string {
  const n = nacl.randomBytes(24);
  return 'S3.' + b64u(n) + '.' + b64u(nacl.secretbox(contentKey, n, symKey));
}

function sealP4(contentKey: Uint8Array, pqPub: Uint8Array): string {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(pqPub);
  const n = nacl.randomBytes(24);
  return 'P4.' + b64u(cipherText) + '.' + b64u(n) + '.' + b64u(nacl.secretbox(contentKey, n, sharedSecret));
}

function openP4(sealed: string, pqSec: Uint8Array): Uint8Array | null {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== 'P4') return null;
  const ss = ml_kem768_x25519.decapsulate(unb64u(parts[1]), pqSec);
  return nacl.secretbox.open(unb64u(parts[3]), unb64u(parts[2]), ss);
}

function sealClassical(contentKey: Uint8Array, senderSec: Uint8Array, recipPub: Uint8Array): string {
  const n = nacl.randomBytes(24);
  const box = nacl.box(contentKey, n, recipPub, senderSec);
  const out = new Uint8Array(24 + box.length);
  out.set(n, 0);
  out.set(box, 24);
  return b64u(out);
}

function sealBody(tag: string, plaintext: string, contentKey: Uint8Array): string {
  const n = nacl.randomBytes(24);
  const ct = nacl.secretbox(new TextEncoder().encode(plaintext), n, contentKey);
  return tag + b64u(n) + '.' + b64u(ct);
}

function openBody(tag: string, body: string, contentKey: Uint8Array): string | null {
  if (!body.startsWith(tag)) return null;
  const rest = body.slice(tag.length).split('.');
  if (rest.length !== 2) return null;
  const pt = nacl.secretbox.open(unb64u(rest[1]), unb64u(rest[0]), contentKey);
  return pt ? new TextDecoder().decode(pt) : null;
}

test('/dm/pubkey dual-publishes pubkey + pq_pubkey, rejects malformed pq_pubkey, and preserves pq_pubkey when omitted', async () => {
  const db = freshDb();
  const api = client(worker, makeEnv({ db }));
  const xAnn = x25519Gen();
  const pqAnn = xwingGen();
  assert.equal(pqAnn.b64.length, 1622, 'X-Wing public key is 1,216 bytes = 1,622 base64url chars');

  /* malformed pq_pubkey -> 400 without writing anything */
  let r = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64, pq_pubkey: 'short' });
  assert.equal(r.status, 400);
  r = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64, pq_pubkey: '!' + pqAnn.b64.slice(1) });
  assert.equal(r.status, 400);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row).n, 0);

  /* valid dual publish */
  r = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64, pq_pubkey: pqAnn.b64 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  let row = db.prepare('SELECT pubkey, pq_pubkey FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row;
  assert.equal(row.pubkey, xAnn.b64);
  assert.equal(row.pq_pubkey, pqAnn.b64);

  /* legacy tab omitting pq_pubkey does NOT wipe the stored pq_pubkey */
  r = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64 });
  assert.equal(r.status, 200);
  row = db.prepare('SELECT pubkey, pq_pubkey FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row;
  assert.equal(row.pq_pubkey, pqAnn.b64, 'COALESCE preserves existing pq_pubkey');

  /* null / empty pq_pubkey also preserves existing pq_pubkey */
  r = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64, pq_pubkey: null });
  assert.equal(r.status, 200);
  row = db.prepare('SELECT pq_pubkey FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row;
  assert.equal(row.pq_pubkey, pqAnn.b64);
  db.close();
});

test('/dm/roster, /dm/thread (made & unmade), and announceDmMembers serve pq_pubkey', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const api = client(worker, makeEnv({ db, hub }));
  const pqAnn = xwingGen();
  const pqBob = xwingGen();
  const pqCy = xwingGen();

  establish(db, ann.hash); publishKey(db, ann.hash, 1_700_000_000, pqAnn.b64);
  establish(db, bob.hash); publishKey(db, bob.hash, 1_700_000_000, pqBob.b64);
  establish(db, cy.hash); publishKey(db, cy.hash, 1_700_000_000, null);   // dormant classical member

  /* unmade pair room: /dm/roster + /dm/thread */
  let r = await api.post('/api/comments/dm/roster', { key: ann.key, with: bob.hash });
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.json.members.map((m: Row) => [m.hash, m.pq_pubkey]),
    [[ann.hash, pqAnn.b64], [bob.hash, pqBob.b64]]
  );

  r = await api.post('/api/comments/dm/thread', { key: ann.key, with: cy.hash });
  assert.equal(r.status, 200);
  assert.equal(r.json.other.pq_pubkey, null);
  assert.deepEqual(
    r.json.thread.members.map((m: Row) => [m.hash, m.pq_pubkey]),
    [[ann.hash, pqAnn.b64], [cy.hash, null]]
  );

  r = await api.post('/api/comments/dm/thread', { key: ann.key, with: bob.hash });
  assert.equal(r.status, 200);
  assert.equal(r.json.other.pq_pubkey, pqBob.b64);

  /* group creation + adding a PQC member triggers announceDmMembers with pq_pubkey */
  const grp = await api.post('/api/comments/dm/groups', { key: ann.key, members: [cy.hash], name: 'PQC Room' });
  assert.equal(grp.status, 200);
  const tid = grp.json.thread_id;
  await grp.ctx.settle();
  assert.equal(hub.frames('dm-members')[0].added[0].pq_pubkey, null, 'cy has no pq_pubkey');

  publishKey(db, bob.hash, 1_700_000_000, pqCy.b64);
  const add = await api.post('/api/comments/dm/members', { key: ann.key, thread_id: tid, add: [bob.hash] });
  assert.equal(add.status, 200);
  await add.ctx.settle();
  const addedFrame = hub.frames('dm-members').slice(-1)[0];
  assert.equal(addedFrame.added[0].hash, bob.hash);
  assert.equal(addedFrame.added[0].pq_pubkey, pqCy.b64, 'announceDmMembers carries pq_pubkey');

  /* existing thread & roster carry pq_pubkey */
  const rosterRes = await api.post('/api/comments/dm/roster', { key: ann.key, thread_id: tid });
  assert.equal(rosterRes.status, 200);
  const byHash = Object.fromEntries(rosterRes.json.members.map((m: Row) => [m.hash, m.pq_pubkey]));
  assert.equal(byHash[ann.hash], pqAnn.b64);
  assert.equal(byHash[bob.hash], pqCy.b64);
  assert.equal(byHash[cy.hash], null);

  const threadRes = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: tid });
  assert.equal(threadRes.status, 200);
  const tByHash = Object.fromEntries(threadRes.json.thread.members.map((m: Row) => [m.hash, m.pq_pubkey]));
  assert.equal(tByHash[ann.hash], pqAnn.b64);
  assert.equal(tByHash[bob.hash], pqCy.b64);
  assert.equal(tByHash[cy.hash], null);
  db.close();
});

test('/dm/send, /dm/forward, and /dm/edit enforce enc = 4 PQC invariants and refuse downgrades', async () => {
  const db = freshDb();
  const api = client(worker, makeEnv({ db }));
  const xAnn = x25519Gen(), xBob = x25519Gen();
  const pqAnn = xwingGen(), pqBob = xwingGen();
  const symAnn = nacl.randomBytes(32);

  establish(db, ann.hash); publishKey(db, ann.hash, 1_700_000_000, pqAnn.b64, xAnn.b64);
  establish(db, bob.hash); publishKey(db, bob.hash, 1_700_000_000, pqBob.b64, xBob.b64);
  establish(db, cy.hash); publishKey(db, cy.hash, 1_700_000_000, pqBob.b64, xBob.b64);

  const k = nacl.randomBytes(32);
  const s3Ann = sealS3(k, symAnn);
  const p4Bob = sealP4(k, pqBob.publicKey);
  assert.equal(p4Bob.length, 1595, 'P4 capsule is 1,595 chars');
  const e4Body = sealBody(Dm.envPqSealedTag, 'Quantum-safe greeting', k);

  /* refuses non-E4. body on enc = 4 */
  let r = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 4, body: 'E3.wrongtag',
    keys: { [ann.hash]: s3Ann, [bob.hash]: p4Bob },
  });
  assert.equal(r.status, 400);

  /* refuses smuggling classical 96-char X25519 capsule inside enc = 4 */
  const classicCap = sealClassical(k, xAnn.secretKey, xBob.publicKey);
  assert.equal(classicCap.length, 96);
  r = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 4, body: e4Body,
    keys: { [ann.hash]: s3Ann, [bob.hash]: classicCap },
  });
  assert.equal(r.status, 400, 'enc = 4 rejects classical recipient capsule');

  /* refuses stale roster (409) and includes pq_pubkey on returned members */
  r = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 4, body: e4Body,
    keys: { [ann.hash]: s3Ann },
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'roster');
  assert.equal(r.json.members.find((m: Row) => m.hash === bob.hash).pq_pubkey, pqBob.b64);

  /* valid enc = 4 send */
  r = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 4, body: e4Body,
    keys: { [ann.hash]: s3Ann, [bob.hash]: p4Bob },
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const msgId = r.json.id;
  const tid = r.json.thread_id;
  assert.equal((db.prepare('SELECT enc FROM dms WHERE id = ?').get(msgId) as Row).enc, 4);

  /* Ann reads her S3. capsule; Bob reads his P4. capsule and decrypts the E4. body */
  const annThread = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: tid });
  assert.equal(annThread.status, 200);
  assert.equal(annThread.json.messages[0].enc, 4);
  assert.equal(annThread.json.messages[0].sealed, s3Ann);

  const bobThread = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: tid });
  assert.equal(bobThread.status, 200);
  const bobMsg = bobThread.json.messages[0];
  assert.equal(bobMsg.enc, 4);
  assert.equal(bobMsg.sealed, p4Bob);
  const bobOpenedKey = openP4(bobMsg.sealed, pqBob.secretKey);
  assert.ok(bobOpenedKey);
  assert.equal(openBody(Dm.envPqSealedTag, bobMsg.body, bobOpenedKey), 'Quantum-safe greeting');

  /* /dm/forward with enc = 4 into another pair room */
  const fwd = await api.post('/api/comments/dm/forward', {
    key: ann.key,
    items: [{
      with: cy.hash, enc: 4, body: sealBody(Dm.envPqSealedTag, 'Forwarded PQ', k),
      keys: { [ann.hash]: s3Ann, [cy.hash]: sealP4(k, pqBob.publicKey) },
    }],
  });
  assert.equal(fwd.status, 200);
  assert.equal(fwd.json.results[0].status, 200);
  const fwdId = fwd.json.results[0].id;
  assert.equal((db.prepare('SELECT enc FROM dms WHERE id = ?').get(fwdId) as Row).enc, 4);

  /* /dm/edit refuses downgrading enc = 4 to enc = 3 or enc = 0, and refuses non-E4. body */
  for (const bad of [
    { id: msgId, enc: 3, body: 'E3.downgrade' },
    { id: msgId, enc: 0, body: 'plaintext downgrade' },
    { id: msgId, enc: 4, body: 'E3.wrongprefix' },
  ]) {
    const er = await api.post('/api/comments/dm/edit', { key: ann.key, ...bad });
    assert.equal(er.status, 400, JSON.stringify(bad));
  }

  /* /dm/edit succeeds with enc = 4 and E4. body */
  const editedBody = sealBody(Dm.envPqSealedTag, 'Edited quantum-safe greeting', k);
  const okEdit = await api.post('/api/comments/dm/edit', { key: ann.key, id: msgId, enc: 4, body: editedBody });
  assert.equal(okEdit.status, 200);
  const bobAfter = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: tid });
  assert.equal(openBody(Dm.envPqSealedTag, bobAfter.json.messages[0].body, bobOpenedKey), 'Edited quantum-safe greeting');

  /* /dm/edit also refuses downgrading an enc = 3 message (e.g. with a dormant peer) to enc = 0 */
  const dan = await identity('pqc-dan-dormant');
  const xDan = x25519Gen();
  establish(db, dan.hash); publishKey(db, dan.hash, 1_700_000_000, null, xDan.b64);
  const danCap = sealClassical(k, xAnn.secretKey, xDan.publicKey);
  const e3Res = await api.post('/api/comments/dm/send', {
    key: ann.key, with: dan.hash, enc: 3, body: 'E3.classical',
    keys: { [ann.hash]: s3Ann, [dan.hash]: danCap },
  });
  assert.equal(e3Res.status, 200);
  const e3Downgrade = await api.post('/api/comments/dm/edit', { key: ann.key, id: e3Res.json.id, enc: 0, body: 'plain' });
  assert.equal(e3Downgrade.status, 400);

  /* refuses enc = 0 cleartext on a kind = 0 1:1 pair */
  const plainPair = await api.post('/api/comments/dm/send', {
    key: ann.key, with: dan.hash, enc: 0, body: 'cleartext pair message',
  });
  assert.equal(plainPair.status, 400, 'enc = 0 cleartext refused on kind = 0 pair');

  /* refuses enc = 3 with classical capsule to a peer who HAS pq_pubkey -> 409 roster carrying pq_pubkey */
  const downgradePeer = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 3, body: 'E3.downgrade-peer',
    keys: { [ann.hash]: s3Ann, [bob.hash]: classicCap },
  });
  assert.equal(downgradePeer.status, 409, 'classical capsule for PQC peer returns 409 roster');
  assert.equal(downgradePeer.json.error, 'roster');
  assert.equal(downgradePeer.json.members.find((m: Row) => m.hash === bob.hash).pq_pubkey, pqBob.b64);

  /* refuses enc = 3 or classical self-capsule when ALL roster members have pq_pubkey */
  const allPqcEnc3 = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 3, body: 'E3.downgrade-enc',
    keys: { [ann.hash]: s3Ann, [bob.hash]: p4Bob },
  });
  assert.equal(allPqcEnc3.status, 400, 'enc = 3 refused when all roster members have pq_pubkey');

  const allPqcClassicSelf = await api.post('/api/comments/dm/send', {
    key: ann.key, with: bob.hash, enc: 4, body: e4Body,
    keys: { [ann.hash]: classicCap, [bob.hash]: p4Bob },
  });
  assert.equal(allPqcClassicSelf.status, 400, 'classical self-capsule refused when all roster members have pq_pubkey');
  db.close();
});

test('mixed active + dormant room (enc = 3 / E3.): Ann gets S3., Bob gets P4., dormant Cy gets 96-char X25519', async () => {
  const db = freshDb();
  const api = client(worker, makeEnv({ db }));
  const xAnn = x25519Gen(), xCy = x25519Gen();
  const pqAnn = xwingGen(), pqBob = xwingGen();
  const symAnn = nacl.randomBytes(32);

  establish(db, ann.hash); publishKey(db, ann.hash, 1_700_000_000, pqAnn.b64, xAnn.b64);
  establish(db, bob.hash); publishKey(db, bob.hash, 1_700_000_000, pqBob.b64, x25519Gen().b64);
  establish(db, cy.hash); publishKey(db, cy.hash, 1_700_000_000, null, xCy.b64);

  const grp = await api.post('/api/comments/dm/groups', { key: ann.key, members: [bob.hash, cy.hash], name: 'Mixed Room' });
  assert.equal(grp.status, 200);
  const tid = grp.json.thread_id;

  const k = nacl.randomBytes(32);
  const s3Ann = sealS3(k, symAnn);
  const p4Bob = sealP4(k, pqBob.publicKey);
  const xCyCap = sealClassical(k, xAnn.secretKey, xCy.publicKey);
  const e3Body = sealBody(Dm.envSealedTag, 'Mixed room message', k);

  const send = await api.post('/api/comments/dm/send', {
    key: ann.key, thread_id: tid, enc: 3, body: e3Body,
    keys: { [ann.hash]: s3Ann, [bob.hash]: p4Bob, [cy.hash]: xCyCap },
  });
  assert.equal(send.status, 200, JSON.stringify(send.json));

  const annView = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: tid });
  const bobView = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: tid });
  const cyView = await api.post('/api/comments/dm/thread', { key: cy.key, thread_id: tid });
  assert.equal(annView.json.messages.slice(-1)[0].sealed, s3Ann);
  assert.equal(bobView.json.messages.slice(-1)[0].sealed, p4Bob);
  assert.equal(cyView.json.messages.slice(-1)[0].sealed, xCyCap);
  const bobK = openP4(p4Bob, pqBob.secretKey);
  assert.ok(bobK);
  assert.equal(openBody(Dm.envSealedTag, bobView.json.messages.slice(-1)[0].body, bobK), 'Mixed room message');
  db.close();
});

test('silent background dm_keys CAS migration: /dm/mykeys legacy_only + /dm/pubkey reseal', async () => {
  const db = freshDb();
  const api = client(worker, makeEnv({ db }));
  const xAnn = x25519Gen(), xBob = x25519Gen();
  const pqAnn = xwingGen();
  const symAnn = nacl.randomBytes(32);

  establish(db, ann.hash); publishKey(db, ann.hash, 1_700_000_000, pqAnn.b64, xAnn.b64);
  establish(db, bob.hash); publishKey(db, bob.hash, 1_700_000_000, null, xBob.b64);

  const pairId = (await ensurePairThread(makeEnv({ db }) as unknown as WEnv, ann.hash, bob.hash, 100, { bump: true, sender: bob.hash })).id;
  const k1 = nacl.randomBytes(32), k2 = nacl.randomBytes(32), k3 = nacl.randomBytes(32);
  const cap1Classic = sealClassical(k1, xBob.secretKey, xAnn.publicKey);
  const cap2P4 = sealP4(k2, pqAnn.publicKey);
  const cap3S3 = sealS3(k3, symAnn);
  const bobCap1 = 'bob-cap-1', bobCap2 = 'bob-cap-2';

  db.prepare("INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc, saved, expires_at) VALUES (1, ?, ?, 'E3.one', 101, 3, 1, 9999999999)").run(pairId, bob.hash);
  db.prepare("INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc, saved, expires_at) VALUES (2, ?, ?, 'E4.two', 102, 4, 0, 8888888888)").run(pairId, bob.hash);
  db.prepare("INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc, saved, expires_at) VALUES (3, ?, ?, 'E4.three', 103, 4, 0, 7777777777)").run(pairId, ann.hash);

  db.prepare('INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (1, ?, ?), (1, ?, ?)').run(ann.hash, cap1Classic, bob.hash, bobCap1);
  db.prepare('INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (2, ?, ?), (2, ?, ?)').run(ann.hash, cap2P4, bob.hash, bobCap2);
  db.prepare('INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (3, ?, ?)').run(ann.hash, cap3S3);
  db.prepare("INSERT INTO dm_reactions (msg_id, hash, emoji, created_at) VALUES (1, ?, '❤️', 105)").run(ann.hash);

  /* legacy_only: true skips S3. rows, supports after_id keyset cursor, and returns classical + P4. rows */
  const leg = await api.post('/api/comments/dm/mykeys', { key: ann.key, legacy_only: true });
  assert.equal(leg.status, 200);
  assert.deepEqual(leg.json.keys.map((x: Row) => x.msg_id), [1, 2]);
  assert.equal(leg.json.keys[0].sealed, cap1Classic);
  assert.equal(leg.json.keys[1].sealed, cap2P4);

  const legAfter1 = await api.post('/api/comments/dm/mykeys', { key: ann.key, legacy_only: true, after_id: 1 });
  assert.equal(legAfter1.status, 200);
  assert.deepEqual(legAfter1.json.keys.map((x: Row) => x.msg_id), [2], 'after_id advances cursor strictly past prior rows');

  /* omitted legacy_only returns all rows (for /profile/rekey) */
  const all = await api.post('/api/comments/dm/mykeys', { key: ann.key });
  assert.equal(all.status, 200);
  assert.deepEqual(all.json.keys.map((x: Row) => x.msg_id).sort(), [1, 2, 3]);

  /* invalid reseal payloads -> 400 BEFORE writing dm_pubkeys */
  const newXAnn = x25519Gen().b64;
  const s3One = sealS3(k1, symAnn);
  const s3Two = sealS3(k2, symAnn);
  for (const badReseal of [
    'not-an-array',
    Array.from({ length: 201 }, () => ({ msg_id: 1, prev: cap1Classic, sealed: s3One })),
    [{ msg_id: 1, prev: cap1Classic, sealed: 'not-s3' }],
    [{ msg_id: 1, prev: cap3S3, sealed: s3One }],
    [{ msg_id: 0, prev: cap1Classic, sealed: s3One }],
  ]) {
    const bad = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: newXAnn, reseal: badReseal });
    assert.equal(bad.status, 400);
    assert.equal((db.prepare('SELECT pubkey FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row).pubkey, xAnn.b64, 'dm_pubkeys untouched on invalid reseal');
  }

  /* empty reseal array is a valid no-op */
  const emptyRes = await api.post('/api/comments/dm/pubkey', { key: ann.key, pubkey: xAnn.b64, pq_pubkey: pqAnn.b64, reseal: [] });
  assert.equal(emptyRes.status, 200);

  /* atomic CAS swap of msg 1 & 2 */
  const okRes = await api.post('/api/comments/dm/pubkey', {
    key: ann.key,
    pubkey: xAnn.b64,
    pq_pubkey: pqAnn.b64,
    reseal: [
      { msg_id: 1, prev: cap1Classic, sealed: s3One },
      { msg_id: 2, prev: cap2P4, sealed: s3Two },
      /* stale prev for msg 1 on Bob's row or already-different prev -> clean no-op */
      { msg_id: 1, prev: 'stale-prev', sealed: sealS3(k1, symAnn) },
    ],
  });
  assert.equal(okRes.status, 200);
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 1 AND hash = ?').get(ann.hash) as Row).sealed, s3One);
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 2 AND hash = ?').get(ann.hash) as Row).sealed, s3Two);
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 1 AND hash = ?').get(bob.hash) as Row).sealed, bobCap1, 'other member untouched');
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 2 AND hash = ?').get(bob.hash) as Row).sealed, bobCap2, 'other member untouched');

  /* dms metadata and reactions untouched */
  const m1 = db.prepare('SELECT id, created_at, saved, expires_at FROM dms WHERE id = 1').get() as Row;
  assert.deepEqual({ ...m1 }, { id: 1, created_at: 101, saved: 1, expires_at: 9999999999 });
  assert.equal((db.prepare('SELECT emoji FROM dm_reactions WHERE msg_id = 1 AND hash = ?').get(ann.hash) as Row).emoji, '❤️');

  /* stale prev CAS does NOT overwrite s3One, and attempting Bob's prev under Ann's key touches nothing */
  const staleRes = await api.post('/api/comments/dm/pubkey', {
    key: ann.key,
    pubkey: xAnn.b64,
    reseal: [
      { msg_id: 1, prev: cap1Classic, sealed: sealS3(k1, symAnn) },
      { msg_id: 1, prev: bobCap1, sealed: sealS3(k1, symAnn) },
    ],
  });
  assert.equal(staleRes.status, 200);
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 1 AND hash = ?').get(ann.hash) as Row).sealed, s3One);
  assert.equal((db.prepare('SELECT sealed FROM dm_keys WHERE msg_id = 1 AND hash = ?').get(bob.hash) as Row).sealed, bobCap1);

  /* legacy_only: true now returns empty */
  const legAfter = await api.post('/api/comments/dm/mykeys', { key: ann.key, legacy_only: true });
  assert.deepEqual(legAfter.json.keys, []);
  db.close();
});

test('/profile/rekey rotates pq_pubkey alongside pubkey and clears pq_pubkey when omitted', async () => {
  const db = freshDb();
  const api = client(worker, makeEnv({ db }));
  const pqOld = xwingGen();
  const pqNew = xwingGen();
  const newPub = x25519Gen().b64;

  establish(db, ann.hash); publishKey(db, ann.hash, 1_700_000_000, pqOld.b64);
  establish(db, bob.hash); publishKey(db, bob.hash, 1_700_000_000, pqOld.b64);
  const pairId = (await ensurePairThread(makeEnv({ db }) as unknown as WEnv, ann.hash, bob.hash, 100, { bump: true, sender: ann.hash })).id;
  db.prepare("INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc) VALUES (9, ?, ?, 'E4.x', 2, 4)").run(pairId, ann.hash);
  db.prepare("INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (9, ?, 'old'), (9, ?, 'bob')").run(ann.hash, bob.hash);

  const validS3_1 = 'S3.' + 'A'.repeat(32) + '.' + 'B'.repeat(64);
  const validS3_2 = 'S3.' + 'C'.repeat(32) + '.' + 'D'.repeat(64);

  /* malformed pq_pubkey -> 400 */
  const bad = await api.post('/api/comments/profile/rekey', {
    key: ann.key, newkey: STRONG, pubkey: newPub, pq_pubkey: 'bad', resealed: { 9: validS3_1 },
  });
  assert.equal(bad.status, 400);

  /* valid rotation with pq_pubkey */
  const hNew = await sha256hex(STRONG);
  const ok = await api.post('/api/comments/profile/rekey', {
    key: ann.key, newkey: STRONG, pubkey: newPub, pq_pubkey: pqNew.b64, resealed: { 9: validS3_1 },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const row = db.prepare('SELECT pubkey, pq_pubkey FROM dm_pubkeys WHERE hash = ?').get(hNew) as Row;
  assert.equal(row.pubkey, newPub);
  assert.equal(row.pq_pubkey, pqNew.b64);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM dm_pubkeys WHERE hash = ?').get(ann.hash) as Row).n, 0);

  /* rotation WITHOUT pq_pubkey clears old pq_pubkey to NULL */
  const STRONG2 = 'a-second-strong-pqc-key-2026!';
  const hNew2 = await sha256hex(STRONG2);
  const clearRes = await api.post('/api/comments/profile/rekey', {
    key: STRONG, newkey: STRONG2, pubkey: newPub, resealed: { 9: validS3_2 },
  });
  assert.equal(clearRes.status, 200, JSON.stringify(clearRes.json));
  const row2 = db.prepare('SELECT pubkey, pq_pubkey FROM dm_pubkeys WHERE hash = ?').get(hNew2) as Row;
  assert.equal(row2.pubkey, newPub);
  assert.equal(row2.pq_pubkey, null, 'omitting pq_pubkey on rekey clears pre-rotation pq_pubkey');
  db.close();
});
