/* A journal article's own page shows its attachment; the journal's overview
 * never does (owner, 2026-12-09: a post with a picture in the Journal topic
 * showed it in the forum and not at journal.html?a=<id>).
 *
 * What would break silently: the one-article read dropping media_key again
 * (the page would render text alone), or the list gaining it (the overview
 * would fill with pictures). */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, freshDb, identity, establish, call, resetCaches } from '../_support/worker.ts';
import type { Worker } from '../_support/worker.ts';

let worker: Worker;
let ann: { key: string; hash: string };
before(async () => {
  ({ worker } = await loadWorker());
  ann = await identity('ann');
});

test('the article carries its attachment, the overview none', async () => {
  resetCaches();
  const db = freshDb();
  establish(db, ann.hash);
  db.prepare("INSERT INTO app_settings (k,v,updated_at,updated_by) VALUES ('journal_enabled','1',1,'t'),('journal_topic','219',1,'t')").run();
  db.prepare("INSERT INTO comments (id, page, parent_id, title, author_hash, body, status, created_at) VALUES (219, 'board:news', NULL, 'Mere Catholicity Journal', ?, 'The head', 'live', 5)").run(ann.hash);
  db.prepare("INSERT INTO comments (id, page, parent_id, author_hash, body, status, created_at, media_key, media_size) VALUES (242, 'board:news', 219, ?, 'Four new books', 'live', 6, 'board/i/abc123.jpg', 1000)").run(ann.hash);
  db.prepare("INSERT INTO comments (id, page, parent_id, author_hash, body, status, created_at, media_expired) VALUES (243, 'board:news', 219, ?, 'Old picture', 'live', 7, 1)").run(ann.hash);
  const env = makeEnv({ db });

  let r = await call(worker, env, 'GET', '/api/comments/journal?id=242');
  assert.equal(r.status, 200);
  assert.equal(r.json.article.media_key, 'board/i/abc123.jpg', 'the article page gets the attachment');
  assert.equal(r.json.article.media_expired, 0);

  r = await call(worker, env, 'GET', '/api/comments/journal?id=243');
  assert.equal(r.json.article.media_key, null);
  assert.equal(r.json.article.media_expired, 1, 'a swept attachment says so');

  r = await call(worker, env, 'GET', '/api/comments/journal');
  assert.equal(r.status, 200);
  assert.ok(r.json.articles.length >= 2);
  for (const a of r.json.articles) assert.ok(!('media_key' in a) && !('media_expired' in a), 'the overview carries no attachment');
  db.close();
});
