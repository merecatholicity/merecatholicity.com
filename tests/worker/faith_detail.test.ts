/* Progressive Faith Declaration drill-down: config roster, legacy hiding,
 * registration closed-enum sync via /prefs, established member /profile
 * round-trips + cross-tradition normalization + AI screen() on note, and
 * admin governance via /profile/admin and /profile/clear (2026-12-08).
 *
 * What would break silently:
 *  - /config serving retired 'nicene', 'indo-european', or 'seeker', or GET /profile
 *    leaking legacy 'nicene' / 'indo-european' / 'seeker' rows before re-selection;
 *  - POST /prefs accepting unscreened free text in faith_detail.note or
 *    stamping profiles.verified_at;
 *  - POST /profile failing to normalize/strip stale cross-tradition fields,
 *    failing to clear both faith and faith_detail on explicit clear, or
 *    skipping AI screen() on faith_detail.note when nick/bio/signature are empty;
 *  - /profile/admin failing to update/clear faith & faith_detail, or
 *    /profile/clear leaving faith_detail (and its note) behind. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, freshDb, identity, establish, call, resetCaches } from '../_support/worker.ts';
import { serveId, clearIdCaches } from '../../comments-worker/src/lib.ts';
import type { Worker, TestEnv, Row } from '../_support/worker.ts';
import type { DatabaseSync } from 'node:sqlite';

type Id = { key: string; hash: string };
type LibEnv = Parameters<typeof serveId>[0];

const PEPPER = 'test-pepper-2026';

let worker: Worker, adm: Id, alice: Id, bob: Id, carol: Id;
before(async () => {
  ({ worker } = await loadWorker());
  [adm, alice, bob, carol] = await Promise.all(['adm', 'alice', 'bob', 'carol'].map(identity));
});
beforeEach(() => {
  resetCaches();
  clearIdCaches();
});

function setupDb() {
  const db: DatabaseSync = freshDb();
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER } }) as TestEnv & LibEnv;
  return { db, env };
}

test('GET /api/comments/config serves the 9 top-level faiths and excludes retired codes', async () => {
  const { db, env } = setupDb();
  const res = await call(worker, env, 'GET', '/api/comments/config');
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);

  const codes = (res.json.faiths as Row[]).map((f) => f.code);
  assert.deepEqual(codes, [
    'assyrian',
    'oriental-orthodox',
    'eastern-orthodox',
    'catholic',
    'lutheran',
    'anglican',
    'reformed',
    'christian',
    'seeking',
  ]);
  assert.equal(codes.includes('nicene'), false, 'retired nicene must not be served');
  assert.equal(codes.includes('indo-european'), false, 'retired indo-european must not be served');
  assert.equal(codes.includes('seeker'), false, 'retired seeker must not be served');
  for (let i = 0; i < res.json.faiths.length; i++) {
    assert.equal(res.json.faiths[i].order, i);
    assert.equal(typeof res.json.faiths[i].label, 'string');
    assert.ok(res.json.faiths[i].label.length > 0);
  }

  db.close();
});

test('GET /api/comments/profile hides legacy nicene, indo-european, and seeker faith rows as null', async () => {
  const { db, env } = setupDb();
  establish(db, alice.hash);
  establish(db, bob.hash);
  establish(db, carol.hash);
  db.prepare("UPDATE profiles SET faith = 'nicene', faith_detail = NULL WHERE hash = ?").run(alice.hash);
  db.prepare("UPDATE profiles SET faith = 'indo-european', faith_detail = NULL WHERE hash = ?").run(bob.hash);
  db.prepare("UPDATE profiles SET faith = 'seeker', faith_detail = NULL WHERE hash = ?").run(carol.hash);

  const [alicePub, bobPub, carolPub] = await Promise.all([
    serveId(env, alice.hash),
    serveId(env, bob.hash),
    serveId(env, carol.hash),
  ]);
  assert.ok(alicePub && bobPub && carolPub);

  const r1 = await call(worker, env, 'GET', `/api/comments/profile?hash=${alicePub}&fresh=1`);
  assert.equal(r1.status, 200);
  assert.equal(r1.json.profile.faith, null, 'legacy nicene hidden on GET /profile');
  assert.equal(r1.json.profile.faith_detail, null);

  const r2 = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPub}&fresh=1`);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.profile.faith, null, 'legacy indo-european hidden on GET /profile');
  assert.equal(r2.json.profile.faith_detail, null);

  const r3 = await call(worker, env, 'GET', `/api/comments/profile?hash=${carolPub}&fresh=1`);
  assert.equal(r3.status, 200);
  assert.equal(r3.json.profile.faith, null, 'legacy seeker hidden on GET /profile');
  assert.equal(r3.json.profile.faith_detail, null);

  db.close();
});

test('POST /api/comments/prefs syncs closed-enum faith, strips note, and leaves verified_at NULL', async () => {
  const { db, env } = setupDb();
  const freshUser = await identity('unverified-signup');

  const res = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: freshUser.key,
    set: {
      faith: 'anglican',
      faith_detail: {
        tradition: 'anglican',
        catholic: 'yes',
        confessions: [{ code: 'articles39', answer: 'yes' }],
        bcp: '1662',
        note: 'sneaky unverified text',
      },
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);
  assert.equal(res.json.turnstile.spared, false, 'new member via /prefs must not become spared');

  const row = db.prepare('SELECT faith, faith_detail, verified_at FROM profiles WHERE hash = ?').get(freshUser.hash) as Row;
  assert.ok(row, 'profile row created by /prefs');
  assert.equal(row.faith, 'anglican:anglo-catholic');
  assert.equal(row.verified_at, null, 'Turnstile law: /prefs must leave verified_at NULL');

  const detail = JSON.parse(row.faith_detail) as Row;
  assert.equal(detail.tradition, 'anglican');
  assert.equal(detail.catholic, 'yes');
  assert.deepEqual(detail.confessions, [{ code: 'articles39', answer: 'yes' }]);
  assert.equal(detail.bcp, '1662');
  assert.equal(detail.note, '', 'unscreened free text in note must be stripped by /prefs');

  const pub = await serveId(env, freshUser.hash);
  const prof = await call(worker, env, 'GET', `/api/comments/profile?hash=${pub}&fresh=1`);
  assert.equal(prof.status, 200);
  assert.equal(prof.json.profile.faith, 'anglican:anglo-catholic');
  assert.deepEqual(prof.json.profile.faith_detail, {
    tradition: 'anglican',
    branch: '',
    sub: '',
    catholic: 'yes',
    confessions: [{ code: 'articles39', answer: 'yes' }],
    bcp: '1662',
    note: '',
  });

  db.close();
});

test('POST /api/comments/profile round-trips Catholic -> Rome -> Latin Trad + note, strips fields on tradition switch, and clears explicitly', async () => {
  const { db, env } = setupDb();
  establish(db, alice.hash);
  const alicePub = await serveId(env, alice.hash);
  assert.ok(alicePub);

  // 1. Catholic -> Rome -> Traditional Latin Rite + note
  const save1 = await call(worker, env, 'POST', '/api/comments/profile', {
    key: alice.key,
    nick: 'Alice',
    bio: '',
    signature: '',
    faith: 'catholic',
    faith_detail: {
      tradition: 'catholic',
      branch: 'rome',
      sub: 'latin-trad',
      catholic: '',
      confessions: [],
      bcp: '',
      note: 'FSSP parish in Omaha',
    },
  });
  assert.equal(save1.status, 200, JSON.stringify(save1.json));
  assert.equal(save1.json.profile.faith, 'catholic:rome:latin-trad');
  assert.deepEqual(save1.json.profile.faith_detail, {
    tradition: 'catholic',
    branch: 'rome',
    sub: 'latin-trad',
    catholic: '',
    confessions: [],
    bcp: '',
    note: 'FSSP parish in Omaha',
  });

  const get1 = await call(worker, env, 'GET', `/api/comments/profile?hash=${alicePub}&fresh=1`);
  assert.equal(get1.status, 200);
  assert.equal(get1.json.profile.faith, 'catholic:rome:latin-trad');
  assert.deepEqual(get1.json.profile.faith_detail, save1.json.profile.faith_detail);

  // 2. Save Anglican first, then switch to Eastern Orthodox (Antiochian) -> strips bcp and confessions
  const saveAng = await call(worker, env, 'POST', '/api/comments/profile', {
    key: alice.key,
    nick: 'Alice',
    bio: '',
    signature: '',
    faith: 'anglican',
    faith_detail: {
      tradition: 'anglican',
      catholic: 'yes',
      confessions: [{ code: 'articles39', answer: 'yes' }],
      bcp: '1662',
      note: 'Evensong',
    },
  });
  assert.equal(saveAng.status, 200, JSON.stringify(saveAng.json));
  assert.equal(saveAng.json.profile.faith, 'anglican:anglo-catholic');
  assert.equal(saveAng.json.profile.faith_detail.bcp, '1662');

  const saveEo = await call(worker, env, 'POST', '/api/comments/profile', {
    key: alice.key,
    nick: 'Alice',
    bio: '',
    signature: '',
    faith: 'eastern-orthodox',
    faith_detail: {
      tradition: 'eastern-orthodox',
      branch: 'rome',
      sub: 'antiochian',
      catholic: 'yes',
      confessions: [{ code: 'articles39', answer: 'yes' }],
      bcp: '1662',
      note: 'St. George Antiochian',
    },
  });
  assert.equal(saveEo.status, 200, JSON.stringify(saveEo.json));
  assert.equal(saveEo.json.profile.faith, 'eastern-orthodox:antiochian');
  assert.deepEqual(saveEo.json.profile.faith_detail, {
    tradition: 'eastern-orthodox',
    branch: '',
    sub: 'antiochian',
    catholic: '',
    confessions: [],
    bcp: '',
    note: 'St. George Antiochian',
  });

  // 3. Explicit clear (faith: '', faith_detail: null) clears both columns to NULL
  const cleared = await call(worker, env, 'POST', '/api/comments/profile', {
    key: alice.key,
    nick: 'Alice',
    bio: '',
    signature: '',
    faith: '',
    faith_detail: null,
  });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.json));
  assert.equal(cleared.json.profile.faith, null);
  assert.equal(cleared.json.profile.faith_detail, null);

  const row = db.prepare('SELECT faith, faith_detail FROM profiles WHERE hash = ?').get(alice.hash) as Row;
  assert.equal(row.faith, null);
  assert.equal(row.faith_detail, null);

  const getCleared = await call(worker, env, 'GET', `/api/comments/profile?hash=${alicePub}&fresh=1`);
  assert.equal(getCleared.status, 200);
  assert.equal(getCleared.json.profile.faith, null);
  assert.equal(getCleared.json.profile.faith_detail, null);

  db.close();
});

test('POST /api/comments/profile runs AI moderation screen() on faith_detail.note even when nick/bio/signature are empty', async () => {
  const db = freshDb();
  establish(db, carol.hash);
  const aiSeen: string[] = [];
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER, MODERATION_MODE: 'ai' } });
  env.AI = {
    run: async (_model: string, input: { messages: Array<{ role: string; content: string }> }) => {
      const text = input.messages.map((m) => m.content).join('\n');
      aiSeen.push(text);
      return { response: text.includes('flagged-hostile-note') ? 'unsafe\nS10' : 'safe' };
    },
  };

  // Flagged note with empty nick/bio/signature -> 400
  const rejected = await call(worker, env, 'POST', '/api/comments/profile', {
    key: carol.key,
    nick: '',
    bio: '',
    signature: '',
    faith: 'assyrian',
    faith_detail: {
      tradition: 'assyrian',
      note: 'flagged-hostile-note',
    },
  });
  assert.equal(rejected.status, 400, JSON.stringify(rejected.json));
  assert.equal(rejected.json.ok, false);
  assert.equal(rejected.json.error, 'That text was flagged. Please revise it.');
  assert.equal(aiSeen.length, 1);
  assert.ok(aiSeen[0].includes('flagged-hostile-note'), 'screen() received faith_detail.note');

  const afterReject = db.prepare('SELECT faith, faith_detail FROM profiles WHERE hash = ?').get(carol.hash) as Row;
  assert.equal(afterReject.faith, null);
  assert.equal(afterReject.faith_detail, null);

  // Safe note passes screen()
  const accepted = await call(worker, env, 'POST', '/api/comments/profile', {
    key: carol.key,
    nick: '',
    bio: '',
    signature: '',
    faith: 'assyrian',
    faith_detail: {
      tradition: 'assyrian',
      note: 'Mar Gewargis parish',
    },
  });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
  assert.equal(accepted.json.profile.faith, 'assyrian');
  assert.equal(accepted.json.profile.faith_detail.note, 'Mar Gewargis parish');
  assert.equal(aiSeen.length, 2);

  db.close();
});

test('admin governance: /profile/admin updates or clears faith & faith_detail, and /profile/clear clears faith_detail to NULL', async () => {
  const { db, env } = setupDb();
  establish(db, adm.hash);
  establish(db, bob.hash);
  db.prepare('INSERT INTO admins (hash, added_by, created_at) VALUES (?, ?, 1)').run(adm.hash, 'seed');

  const initialDetail = {
    tradition: 'catholic',
    branch: 'rome',
    sub: 'latin',
    catholic: '',
    confessions: [],
    bcp: '',
    note: 'Offensive note to scrub',
  };
  db.prepare("UPDATE profiles SET nick = 'Bob', faith = 'catholic:rome:latin', faith_detail = ? WHERE hash = ?")
    .run(JSON.stringify(initialDetail), bob.hash);

  const bobPub = await serveId(env, bob.hash);
  assert.ok(bobPub);

  // /profile/admin clears the offensive note while keeping tradition/branch/sub
  const scrub = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPub,
    nick: 'Bob',
    bio: '',
    signature: '',
    faith: 'catholic',
    faith_detail: {
      tradition: 'catholic',
      branch: 'rome',
      sub: 'latin',
      note: '',
    },
  });
  assert.equal(scrub.status, 200, JSON.stringify(scrub.json));

  const afterScrub = await call(worker, env, 'GET', `/api/comments/profile?hash=${bobPub}&fresh=1`);
  assert.equal(afterScrub.status, 200);
  assert.equal(afterScrub.json.profile.faith, 'catholic:rome:latin');
  assert.equal(afterScrub.json.profile.faith_detail.note, '');

  // /profile/admin can also clear both faith and faith_detail
  const adminClear = await call(worker, env, 'POST', '/api/comments/profile/admin', {
    key: adm.key,
    hash: bobPub,
    nick: 'Bob',
    bio: '',
    signature: '',
    faith: '',
    faith_detail: null,
  });
  assert.equal(adminClear.status, 200, JSON.stringify(adminClear.json));

  const rowAfterAdminClear = db.prepare('SELECT faith, faith_detail FROM profiles WHERE hash = ?').get(bob.hash) as Row;
  assert.equal(rowAfterAdminClear.faith, null);
  assert.equal(rowAfterAdminClear.faith_detail, null);

  // /profile/clear clears faith_detail to NULL while preserving faith
  db.prepare("UPDATE profiles SET nick = 'Bob', faith = 'anglican:anglo-catholic', faith_detail = ? WHERE hash = ?")
    .run(
      JSON.stringify({
        tradition: 'anglican',
        branch: '',
        sub: '',
        catholic: 'yes',
        confessions: [{ code: 'articles39', answer: 'yes' }],
        bcp: '1662',
        note: 'To be wiped by /profile/clear',
      }),
      bob.hash,
    );

  const profClear = await call(worker, env, 'POST', '/api/comments/profile/clear', {
    key: adm.key,
    hash: bobPub,
  });
  assert.equal(profClear.status, 200, JSON.stringify(profClear.json));

  const rowAfterClear = db.prepare('SELECT nick, faith, faith_detail FROM profiles WHERE hash = ?').get(bob.hash) as Row;
  assert.equal(rowAfterClear.nick, null);
  assert.equal(rowAfterClear.faith, 'anglican:anglo-catholic', '/profile/clear keeps closed-enum faith');
  assert.equal(rowAfterClear.faith_detail, null, '/profile/clear clears faith_detail to NULL');

  db.close();
});

test('POST /api/comments/prefs sets initial signup nick once with AI screening, rejects merecat, and keeps verified_at NULL', async () => {
  const db = freshDb();
  const aiSeen: string[] = [];
  const env = makeEnv({ db, vars: { PUBLIC_ID_PEPPER: PEPPER, MODERATION_MODE: 'ai' } });
  env.AI = {
    run: async (_model: string, input: { messages: Array<{ role: string; content: string }> }) => {
      const text = input.messages.map((m) => m.content).join('\n');
      aiSeen.push(text);
      return { response: text.includes('bad-flagged-nick') ? 'unsafe\nS10' : 'safe' };
    },
  };

  // 1. Flagged nickname is rejected 400 and leaves nick NULL (while saving closed-enum faith)
  const freshUser = await identity('nick-signup-user');
  const flagged = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: freshUser.key,
    set: { faith: 'catholic', nick: 'bad-flagged-nick' },
  });
  assert.equal(flagged.status, 400, JSON.stringify(flagged.json));
  assert.equal(flagged.json.error, 'That text was flagged. Please revise it.');
  assert.equal(aiSeen.length, 1);
  assert.ok(aiSeen[0].includes('bad-flagged-nick'));

  const rowAfterFlag = db.prepare('SELECT nick, faith, verified_at FROM profiles WHERE hash = ?').get(freshUser.hash) as Row;
  assert.equal(rowAfterFlag.nick, null);
  assert.equal(rowAfterFlag.faith, 'catholic');
  assert.equal(rowAfterFlag.verified_at, null);

  // 2. Librarian name 'merecat' is rejected 400
  const libNick = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: freshUser.key,
    set: { nick: 'Mere Cat' },
  });
  assert.equal(libNick.status, 400);
  assert.equal(libNick.json.error, 'That name belongs to the librarian. Pick another.');

  // 3. Valid initial nickname is saved and verified_at remains NULL
  const ok = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: freshUser.key,
    set: { faith: 'catholic', nick: 'Thomas' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.turnstile.spared, false);

  const rowAfterOk = db.prepare('SELECT nick, verified_at FROM profiles WHERE hash = ?').get(freshUser.hash) as Row;
  assert.equal(rowAfterOk.nick, 'Thomas');
  assert.equal(rowAfterOk.verified_at, null, '/prefs must never stamp verified_at');

  // 4. Subsequent /prefs call does NOT overwrite an already-set nick
  const overwrite = await call(worker, env, 'POST', '/api/comments/prefs', {
    key: freshUser.key,
    set: { nick: 'Augustine' },
  });
  assert.equal(overwrite.status, 200);
  const rowAfterOverwrite = db.prepare('SELECT nick FROM profiles WHERE hash = ?').get(freshUser.hash) as Row;
  assert.equal(rowAfterOverwrite.nick, 'Thomas', 'already-set nick is immutable via /prefs');

  db.close();
});
