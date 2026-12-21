/* The librarian's text sizes, stamped at import (2026-09-17).
 *
 * What would break silently: the pipeline's size projection drifting from the
 * text it measures (a room nearing its 500 MB wall read as roomy); a room made
 * before the column never gaining it, or gaining it with zeros; the roster or
 * the stats going back to scanning every chunk. So: RUN the ingest door and the
 * two readers against a real SQLite room, once built from the old schema. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { loadWorker, makeEnv, freshDb, freshLibDb, identity, resetCaches, call } from '../_support/worker.ts';
import type { Worker, TestEnv } from '../_support/worker.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = readFileSync(join(root, 'comments-worker', 'src', 'routes', 'merecat.ts'), 'utf8');
const HOST = 'https://merecatholicity-comments.example.workers.dev';
let worker: Worker, ADMIN: { key: string; hash: string };
before(async () => {
  ({ worker } = await loadWorker());
  ADMIN = await identity('librarian-admin');
});
beforeEach(resetCaches);

/* a room as it stood before 2026-09-17: works without text_bytes */
function oldRoom() {
  const db = new DatabaseSync(':memory:');
  const schema = readFileSync(join(root, 'comments-worker', 'schema-librarian.sql'), 'utf8')
    .replace(/updated_at INTEGER,[\s\S]*?text_bytes INTEGER NOT NULL DEFAULT 0\n/, 'updated_at INTEGER\n');
  assert.ok(!/text_bytes/.test(schema.split('CREATE TABLE IF NOT EXISTS chunks')[0].replace(/--.*$/gm, '')), 'the old shape has no column');
  db.exec(schema);
  return db;
}
const scan = (db: DatabaseSync) => Number(db.prepare("SELECT COALESCE(SUM(LENGTH(text) + LENGTH(COALESCE(heading, ''))), 0) AS b FROM chunks").get()!.b);
function seed(db: DatabaseSync, id: string, rows: { heading?: string; text: string }[], stamp = true) {
  db.prepare("INSERT INTO works (id, title, url, tier, kind, hash, chunks) VALUES (?, ?, '', 3, 'text', 'h', ?)").run(id, id, stamp ? rows.length : 0);
  rows.forEach((r, i) => db.prepare('INSERT INTO chunks (cid, work_id, seq, heading, anchor, text) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id + '#' + i, id, i, r.heading ?? null, '', r.text));
}

const envWith = (room: DatabaseSync) => makeEnv({ db: freshDb(), libdb: room, vars: { ADMIN_HASHES: ADMIN.hash } });
const post = (env: TestEnv, path: string, body: unknown) => call(worker, env, 'POST', path, body, { host: HOST, origin: null });

test('a room from before the column gains it, backfilled to exactly what the old scan measured', async () => {
  const room = oldRoom();
  seed(room, 'anf01', [{ heading: 'I > II', text: 'x'.repeat(500) }, { text: 'Ἐν ἀρχῇ ἦν ὁ λόγος' }]);
  seed(room, 'half-done', [{ text: 'an interrupted push' }], false);
  const before = scan(room);
  const env = envWith(room);
  const r = await post(env, '/api/merecat/works', { key: ADMIN.key });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const cols = room.prepare('PRAGMA table_info(works)').all().map((c) => c.name);
  assert.ok(cols.includes('text_bytes'), 'the room gained the column');
  /* the unfinished work (no chunk count stamped) has no size yet, as it has no count */
  assert.equal(Number(room.prepare("SELECT text_bytes FROM works WHERE id = 'half-done'").get()!.text_bytes), 0);
  assert.equal(r.json.text_bytes, before - 'an interrupted push'.length, 'the number the scan gave, less the push that never ended');
  /* a second call reads the column alone: a room that has it is not altered again */
  assert.equal((await post(env, '/api/merecat/works', { key: ADMIN.key })).json.text_bytes, r.json.text_bytes);
});

test('the end of a push stamps the size from the work\'s own chunks; a re-push replaces it, a delete clears it', async () => {
  const room = freshLibDb();
  const env = envWith(room);
  const gone: string[][] = [];
  env.MERECAT_INDEX = { deleteByIds: async (ids: string[]) => { gone.push(ids); } };
  const work = { id: 'tract', title: 'Tract', url: '', tier: 3, kind: 'text' };
  const ingest = async (mode: string, more: object = {}) =>
    assert.equal((await post(env, '/api/merecat/ingest', { key: ADMIN.key, mode, work, ...more })).status, 200);
  const push = async (texts: string[]) => {
    await ingest('begin');
    await ingest('append', { chunks: texts.map((t, i) => ({ cid: 'tract#' + i, seq: i, heading: 'H' + i, anchor: '', text: t })) });
    await ingest('end', { work: { ...work, hash: 'h' + texts.length, chunks: texts.length } });
  };
  await push(['alpha', 'beta gamma']);
  const size = () => Number(room.prepare("SELECT text_bytes FROM works WHERE id = 'tract'").get()!.text_bytes);
  assert.equal(size(), 'alpha'.length + 'H0'.length + 'beta gamma'.length + 'H1'.length);
  assert.equal(size(), scan(room));
  await push(['one']);
  assert.equal(size(), 'one'.length + 'H0'.length, 're-pushed: the old chunks and their size are gone');
  assert.equal((await post(env, '/api/merecat/works', { key: ADMIN.key })).json.text_bytes, scan(room));
  await ingest('delete');
  assert.equal(room.prepare('SELECT COUNT(*) AS n FROM works').get()!.n, 0);
  assert.equal(room.prepare('SELECT COUNT(*) AS n FROM chunks').get()!.n, 0);
  assert.deepEqual(gone, [['tract#0', 'tract#1'], ['tract#0']], 'the vectors leave with their chunks');
});

test('the stats sum the stamped counts; neither reader scans the chunk store', async () => {
  const room = freshLibDb();
  seed(room, 'a', [{ text: '1' }, { text: '2' }]);
  seed(room, 'b', [{ text: '3' }, { text: '4' }, { text: '5' }]);
  const r = await call(worker, envWith(room), 'POST', '/api/merecat/stats', { key: ADMIN.key });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.chunks, 5);
  const readers = src.slice(src.indexOf('async function handleMerecatWorks('), src.indexOf('/* Every dial the librarian has'))
    + src.slice(src.indexOf('async function handleMerecatStats('), src.indexOf('async function handleMerecatStats(') + 1600);
  assert.ok(!/FROM chunks/.test(readers), 'no reader of the roster or the stats touches the chunk store');
});
