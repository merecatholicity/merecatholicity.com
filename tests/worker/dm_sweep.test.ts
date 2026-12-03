/* The hourly DM sweep works in bounded slices (2026-12-03). It once did all
 * its work at once: up to 5,000 rows read, an unbounded DELETE, the purges 50
 * keys a round trip, and four whole-table scans of the message ledgers run
 * twice an hour. On a slow database hour it outlived the step's 60 s deadline
 * (`Cron step failed: hourly/sweepExpiredDms`).
 *
 * What would break silently: a sweep that grows with the backlog until the
 * deadline takes it again; a slice cut in half by the budget, leaving a word
 * whose object is gone or an object nothing will ever purge; the media of a
 * swept word kept, or a forward's object taken with its original. So a
 * backlog of 1,250 expired words is RUN through the sweep over the real
 * ledger (tests/_support/worker.ts): every statement the sweep sends is
 * recorded, every R2 delete is snapshotted at the moment it happens. */
import { test, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as Ops from '../../purescript/output/Domain.Ops/index.js';
import { sweepExpiredDms, DM_SWEEP } from '../../comments-worker/src/lib.ts';
import { makeEnv, freshDb, resetCaches } from '../_support/worker.ts';
import type { TestEnv } from '../_support/worker.ts';
import type { DatabaseSync } from 'node:sqlite';

type Env = Parameters<typeof sweepExpiredDms>[0];
beforeEach(resetCaches);

const THREADS = 50, PER = 25, TOTAL = THREADS * PER;   // 1,250 expired words
const LIVE = THREADS + 1;                              // the thread that keeps its words
const K = (n: number) => 'dm/' + n.toString(16).padStart(64, '0');
const SHARED = 5;                                      // word 5's object, forwarded into the live thread

/* Threads 1..50 hold only expired words; every fifth carries its own object,
   every word two sealed keys, every tenth a reaction. Thread 51 holds a live
   forward of word 5's object and a saved word. */
function seeded() {
  const db = freshDb();
  const now = Math.floor(Date.now() / 1000);
  const A = 'a'.repeat(64), B = 'b'.repeat(64);
  db.exec('BEGIN');
  const thread = db.prepare('INSERT INTO dm_threads (id, kind, pair_key, created_at, last_at, last_sender, msgs) VALUES (?, 1, NULL, 1, 1, ?, ?)');
  const member = db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (?, ?, 1)');
  const word = db.prepare('INSERT INTO dms (id, thread_id, sender_hash, body, created_at, enc, media_key, media_size, saved, expires_at) VALUES (?, ?, ?, ?, 100, 3, ?, ?, ?, ?)');
  const media = db.prepare('INSERT INTO dm_media (key, size, created_at) VALUES (?, 10, ?)');
  const ref = db.prepare('INSERT INTO dm_media_refs (key, msg_id) VALUES (?, ?)');
  const sealed = db.prepare("INSERT INTO dm_keys (msg_id, hash, sealed) VALUES (?, ?, 'k')");
  const react = db.prepare("INSERT INTO dm_reactions (msg_id, hash, emoji, created_at) VALUES (?, ?, '👍', 1)");
  for (let t = 1; t <= LIVE; t++) { thread.run(t, A, PER); member.run(t, A); member.run(t, B); }
  for (let id = 1; id <= TOTAL; id++) {
    const key = id % 5 === 0 ? K(id) : null;
    word.run(id, Math.ceil(id / PER), A, 'E3.' + id, key, key ? 10 : null, 0, now - 10 - (TOTAL - id));
    if (key) { media.run(key, now - 3600); ref.run(key, id); }
    sealed.run(id, A); sealed.run(id, B);
    if (id % 10 === 0) react.run(id, B);
  }
  word.run(TOTAL + 1, LIVE, B, 'E3.forward', K(SHARED), 10, 0, now + 86400);
  ref.run(K(SHARED), TOTAL + 1);
  sealed.run(TOTAL + 1, A); sealed.run(TOTAL + 1, B);
  word.run(TOTAL + 2, LIVE, A, 'E3.saved', null, null, 1, null);
  sealed.run(TOTAL + 2, A); sealed.run(TOTAL + 2, B);
  db.exec('COMMIT');
  return db;
}

const count = (db: DatabaseSync, sql: string, ...a: (string | number)[]) => Number(db.prepare(sql).get(...a)!.n);

/* Every statement the sweep sends, with its binds, and every R2 delete call
   (a bulk delete is ONE call). The snapshot is what still named the key
   when its object went. */
function setup() {
  const db = seeded();
  const env = makeEnv({ db, snapshot: (key: string) => count(db, 'SELECT COUNT(*) AS n FROM dms WHERE media_key = ?', key) });
  const sent: { sql: string; binds: unknown[] }[] = [];
  const real = env.DB as { prepare: (sql: string) => any; batch: (s: any[]) => Promise<any[]> };
  /* one entry a statement prepared; a bind fills in its binds */
  const wrap = (rec: { sql: string; binds: unknown[] }, st: any): any => ({ ...st, bind: (...b: unknown[]) => { rec.binds = b; return wrap(rec, st.bind(...b)); } });
  env.DB = { ...real, prepare: (sql: string) => { const rec = { sql, binds: [] as unknown[] }; sent.push(rec); return wrap(rec, real.prepare(sql)); }, batch: real.batch };
  const bulk: number[] = [];
  const media = env.MEDIA as { delete: (k: string | string[]) => Promise<void> };
  const del = media.delete.bind(media);
  media.delete = async (keys) => { bulk.push(Array.isArray(keys) ? keys.length : 1); return del(keys); };
  return { db, env, sent, bulk };
}

/* the ledger is whole: no word points at an object the ledger lost, no
   reference or sealed key or reaction outlives its word, no member its thread */
function whole(db: DatabaseSync) {
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dms m WHERE m.media_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dm_media md WHERE md.key = m.media_key)'), 0, 'no word names a purged object');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dms m WHERE m.media_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dm_media_refs r WHERE r.msg_id = m.id)'), 0, 'every word naming an object holds its reference');
  for (const tbl of ['dm_keys', 'dm_reactions', 'dm_media_refs']) {
    assert.equal(count(db, 'SELECT COUNT(*) AS n FROM ' + tbl + ' x WHERE NOT EXISTS (SELECT 1 FROM dms d WHERE d.id = x.msg_id)'), 0, 'nothing in ' + tbl + ' outlives its word');
  }
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dm_members mb WHERE NOT EXISTS (SELECT 1 FROM dm_threads t WHERE t.id = mb.thread_id)'), 0, 'no member outlives the thread');
}

test('a backlog is swept a run\'s worth at a time, in slices, through the indexes: each run bounded, the media released, the forward\'s object kept', async () => {
  const { db, env, sent, bulk } = setup();
  const runs: number[] = [];
  for (let i = 0; i < 4; i++) {
    sent.length = 0; bulk.length = 0;
    const r = await sweepExpiredDms(env as unknown as Env, { batch: 100, maxExpired: 500 });
    runs.push(r.expired);
    const reads = sent.filter((s) => s.sql.startsWith('SELECT id, media_key FROM dms'));
    assert.ok(reads.every((s) => Number(s.binds[1]) <= 100), 'no slice reads more than its batch');
    assert.ok(reads.length <= 5, 'at most five slices a run: ' + reads.length);
    assert.equal(sent.filter((s) => /NOT IN \(SELECT/.test(s.sql)).length, 0, 'no whole-table anti-join in the hourly');
    assert.ok(sent.length < 100, 'a bounded number of statements a run: ' + sent.length);
    assert.ok(bulk.every((n) => n > 1) || bulk.length === 0, 'R2 deletes go in bulk, never one key a call: ' + bulk.join(','));
    assert.equal(r.more, i < 2, 'run ' + (i + 1) + ' says whether work is left');
    whole(db);
  }
  assert.deepEqual(runs, [500, 500, 250, 0], 'the backlog drains over three runs and the fourth finds nothing');
  assert.deepEqual(db.prepare('SELECT id FROM dms ORDER BY id').all().map((r) => r.id), [TOTAL + 1, TOTAL + 2], 'the live forward and the saved word stand');
  const gone = env.r2.filter((c) => c.op === 'delete' && c.bucket === 'MEDIA');
  assert.equal(gone.length, TOTAL / 5 - 1, 'every swept word\'s object went, the forwarded one excepted');
  assert.ok(!gone.some((c) => c.key === K(SHARED)), 'the forward still names word 5\'s object');
  assert.ok(gone.every((c) => c.at === 1), 'each object went while its word still stood (released before the row)');
  assert.deepEqual(db.prepare('SELECT key FROM dm_media').all().map((r) => r.key), [K(SHARED)], 'one accounting row: the forward\'s object');
  assert.deepEqual(db.prepare('SELECT key, msg_id FROM dm_media_refs').all().map((r) => [r.key, r.msg_id]), [[K(SHARED), TOTAL + 1]]);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dm_keys'), 4, 'the survivors\' sealed keys alone');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dm_reactions'), 0);
  assert.deepEqual(db.prepare('SELECT id FROM dm_threads').all().map((r) => r.id), [LIVE], 'a thread with no surviving word goes, its members with it');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dm_members'), 2);
  db.close();
});

test('the time budget: the sweep stops between two slices, never inside one, and leaves the rest whole for the next hour', async () => {
  const { db, env } = setup();
  /* every round trip of a batch costs fifteen seconds of a slow hour */
  let clock = Date.now();
  const start = clock;
  const now = mock.method(Date, 'now', () => clock);
  const real = (env.DB as { batch: (s: unknown[]) => Promise<unknown[]> }).batch;
  (env.DB as { batch: unknown }).batch = async (s: unknown[]) => { clock += 15_000; return real(s); };
  try {
    const r = await sweepExpiredDms(env as unknown as Env);
    assert.equal(r.more, true, 'it says work is left');
    assert.ok(r.expired > 0 && r.expired < TOTAL, 'some slices, not the backlog: ' + r.expired);
    assert.equal(r.expired % DM_SWEEP.batch, 0, 'whole slices only');
    assert.ok(clock - start < Ops.stepDeadlineSecs * 1000, 'inside the step\'s deadline');
    whole(db);
  } finally { now.mock.restore(); }
  const left = count(db, 'SELECT COUNT(*) AS n FROM dms WHERE expires_at IS NOT NULL');
  const r = await sweepExpiredDms(env as unknown as Env);
  assert.equal(r.expired, left - 1, 'the next hour takes up where it stopped (the live forward stays)');
  whole(db);
  db.close();
});

test('the object passes are bounded too, and say so: an orphan backlog past a run\'s share drains run by run, with `more` until it is gone', async () => {
  const db = freshDb();
  const old = Math.floor(Date.now() / 1000) - 3600;
  for (let i = 1; i <= 5; i++) db.prepare('INSERT INTO dm_media (key, size, created_at) VALUES (?, 10, ?)').run(K(i), old + i);
  const env = makeEnv({ db });
  const runs: [number, boolean][] = [];
  for (let i = 0; i < 3; i++) {
    const r = await sweepExpiredDms(env as unknown as Env, { maxObjects: 2 });
    runs.push([r.orphans, r.more]);
  }
  assert.deepEqual(runs, [[2, true], [2, true], [1, false]], 'two, two, then the last one with nothing left');
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM dm_media'), 0, 'every orphan purged');
  assert.equal(env.r2.filter((c) => c.op === 'delete' && c.bucket === 'MEDIA').length, 5, 'and every object with it');
  db.close();
});
