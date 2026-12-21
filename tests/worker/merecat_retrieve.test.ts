/* What merecat finds, RUN against a real room (2026-12-21).
 *
 * What would break silently: the shelf is one room now, and the vector index
 * still holds vectors of works that left with the other two. Vectorize answers
 * by likeness alone, so those can fill the top of its list and hydrate to
 * nothing: no error, just an answer that never saw the site's own pages. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, freshLibDb } from '../_support/worker.ts';
import { merecatRetrieve, MERECAT_DEFAULTS } from '../../comments-worker/src/lib.ts';
import type { Env } from '../../comments-worker/src/env.ts';

before(async () => { await loadWorker(); });

function room() {
  const db = freshLibDb();
  const add = (id: string, tier: number, kind: string, rows: [string, string][]) => {
    db.prepare("INSERT INTO works (id, title, url, tier, kind, hash, chunks) VALUES (?, ?, ?, ?, ?, 'h', ?)").run(id, id, id + '.html', tier, kind, rows.length);
    rows.forEach(([anchor, text], i) => db.prepare('INSERT INTO chunks (cid, work_id, seq, heading, anchor, text) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id + '#' + i, id, i, '', anchor, text));
  };
  add('credo', 1, 'hand', [['a', 'We confess one baptism.'], ['b', 'The altar and the chalice.']]);
  add('kjv', 2, 'bible', [['genesis-3', 'Now the serpent was more subtil.'], ['genesis-3-15', 'And I will put enmity between thee and the woman.']]);
  return db;
}
function env(matches: string[], asked: number[] = []) {
  const e = makeEnv({ libdb: room() });
  e.AI = { run: async () => ({ data: [[0.1]] }) };
  e.MERECAT_INDEX = { query: async (_v: number[], o: { topK: number }) => { asked.push(o.topK); return { matches: matches.slice(0, o.topK).map((id) => ({ id })) }; } };
  return e as unknown as Env;
}
const cfg = { ...MERECAT_DEFAULTS, persona: '' };

test('vectors of works that left the shelf do not cost the site its seats', async () => {
  const dead = Array.from({ length: 12 }, (_, i) => 'fisheaters-crusades#' + i);
  const got = await merecatRetrieve(env([...dead, 'credo#1']), 'zzz', cfg);
  assert.deepEqual(got.map((c) => [c.cid, c.sem]), [['credo#1', true]]);
});

test('a verse named in the question brings its own text, and a word brings its page', async () => {
  const got = await merecatRetrieve(env([]), 'What does Gen 3:15 say about baptism?', cfg);
  const cids = got.map((c) => c.cid);
  assert.ok(cids.includes('kjv#1'), 'the pack that holds verse 15, not the head of the chapter');
  assert.ok(cids.includes('credo#0'));
});
