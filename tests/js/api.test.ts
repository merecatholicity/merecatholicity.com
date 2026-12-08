/* app/api.js — the client SDK: one named function per operation over the LIVE
   Worker. Reads route through the store (cached), writes go direct and INVALIDATE
   the reads they change. These tests assert the wire each call produces (URL /
   method / body / key injection) and the read-cache + write-invalidation
   contract — with no network.
 *
 * Since P1 (2026-09-17) the transport is NOT injected: app/api.ts imports
 * app/transport.ts, which calls the global `fetch` at call time and never
 * captures it (that is what lets the shell's wirecheck wrapper stand). So the
 * harness stubs `globalThis.fetch` — which makes this the stronger test: the
 * real fetchRetry runs, and the module's "never capture fetch" rule is what
 * the stub depends on. Only the identity key is still configured. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../../app/api.ts';
import * as store from '../../app/store.ts';
import { cachedJson, stampFresh } from '../../app/transport.ts';

// Stub the global fetch, fix the identity key, start from a clean store.
function harness(reply?: unknown) {
  const calls: { url: string; init: RequestInit & { method?: string; body?: string } }[] = [];
  globalThis.fetch = ((url: string, init: RequestInit & { method?: string; body?: string }) => {
    calls.push({ url, init: init || {} });
    return Promise.resolve({ json: () => Promise.resolve(reply || { ok: true }) });
  }) as unknown as typeof fetch;
  api.configure({ key: () => 'MYKEY' });
  store.invalidate();
  return { calls, last: () => calls[calls.length - 1] };
}

test('cached GET reads build the documented URLs', async () => {
  const h = harness();
  await api.category('pub', 2);
  assert.equal(h.last().url, '/api/comments/board/cat?cat=pub&p=2');
  await api.boardIndex();
  assert.equal(h.last().url, '/api/comments/board');
  await api.topic(5, '&find=9');
  assert.equal(h.last().url, '/api/comments/board/topic?id=5&find=9');
  await api.search('q=grace&cat=rc');
  assert.equal(h.last().url, '/api/comments/search?q=grace&cat=rc');
  await api.pageComments('/credo.html');
  assert.equal(h.last().url, '/api/comments?page=%2Fcredo.html');
  await api.profile('deadbeef');
  assert.equal(h.last().url, '/api/comments/profile?hash=deadbeef');
});

test('a keyed POST-read carries the identity key in the body', async () => {
  const h = harness();
  await api.backroomCat(3);
  const c = h.last();
  assert.equal(c.url, '/api/comments/board/admin');
  assert.equal(c.init.method, 'POST');
  assert.deepEqual(JSON.parse(c.init.body!), { key: 'MYKEY', p: 3 });
});

test('a write injects the key and posts to the right endpoint', async () => {
  const h = harness();
  await api.post({ page: '', body: 'hi', token: 't' });
  const c = h.last();
  assert.equal(c.url, '/api/comments');
  assert.equal(c.init.method, 'POST');
  const body = JSON.parse(c.init.body!);
  assert.equal(body.key, 'MYKEY');
  assert.equal(body.body, 'hi');
});

test('reads are cached; a full-invalidating write forces the next read to refetch', async () => {
  const h = harness();
  await api.category('pub', 1);
  const afterFirst = h.calls.length;
  await api.category('pub', 1);
  assert.equal(h.calls.length, afterFirst, 'the identical read was served from the store');
  await api.post({ page: '', body: 'x' }); // invalidates '' -> the whole store
  const afterPost = h.calls.length;
  await api.category('pub', 1);
  assert.ok(h.calls.length > afterPost, 'after a post, the read refetched');
});

test('a targeted write invalidates only its prefix (markRead: board, not profile)', async () => {
  const h = harness();
  await api.boardIndex();     // caches /api/comments/board
  await api.profile('h1');    // caches /api/comments/profile?hash=h1
  const base = h.calls.length;
  await api.markRead(5);      // write -> invalidates ['/api/comments/board'] only
  await api.boardIndex();     // board was invalidated -> refetch
  await api.profile('h1');    // profile untouched -> still cached
  assert.equal(h.calls.length, base + 2, 'markRead + one board refetch; profile stayed cached');
});

test('empty invalidate [] preserves cached entries, while full writes stampFresh and bypass browser HTTP cache', async () => {
  const mem = new Map<string, string>();
  const prevLs = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => { mem.set(k, String(v)); },
    removeItem: (k: string) => { mem.delete(k); },
  } as unknown as Storage;
  try {
    const h = harness();
    await api.boardIndex();
    const base = h.calls.length;
    await api.report(9, 'spam');   // invalidate = [] -> must NOT wipe store
    await api.boardIndex();
    assert.equal(h.calls.length, base + 1, 'report sent 1 POST and left boardIndex cached');

    await api.saveProfile({ nick: 'Athanasius' });   // invalidate = [''] -> stampFresh()
    assert.ok(Number(mem.get('mc-posted-at')) > 0, 'saveProfile stamped mc-posted-at');
    await api.boardIndex();
    assert.equal(h.last().init.cache, 'no-store', 'mcApi.get forwards cache:no-store after a write');
    await cachedJson('/api/comments/config', undefined, 300000);
    assert.equal(h.last().init.cache, 'no-store', 'cachedJson merges freshOpts() centrally when init is undefined');
    assert.ok(store.peek(store.keyFor('/api/comments/config')), 'config stays under its canonical empty-body store key');
    stampFresh();
    assert.equal(store.peek(store.keyFor('/api/comments/config')), null);
  } finally {
    globalThis.localStorage = prevLs;
  }
});
