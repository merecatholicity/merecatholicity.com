/* Hermetic integration tests for live realtime hub broadcasts and sync frames:
 * 1) Feed wall-post, wall-comment, wall-edit, hold-all re-hold + /approve,
 *    wall-delete, shadowban mute, and social_enabled = '0' gate on feed:global;
 * 2) Community reply deletion emitting moderation + topic-stats, and topic
 *    move destination (public vs adminsonly back room);
 * 3) Group DM 2nd..Nth reader dm-read receipts (/dm/seen and /dm/thread) and
 *    dm-sync multi-device self-sync across send, read, edit, react, save, ttl,
 *    name, redact, and clear. */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadWorker, makeEnv, client, freshDb, identity, establish, publishKey, resetCaches, hubSpy,
} from '../_support/worker.ts';
import { pubidOf, clearIdCaches, displayName } from '../../comments-worker/src/lib.ts';
import type { Worker, Row, TestEnv } from '../_support/worker.ts';
import type { Env } from '../../comments-worker/src/env.ts';

type Id = { key: string; hash: string };

const PEPPER = 'live-realtime-pepper-2026';
const VALID_S3 = 'S3.' + 'A'.repeat(32) + '.' + 'B'.repeat(64);

let worker: Worker;
let ann: Id, bob: Id, cy: Id, adm: Id;

before(async () => {
  ({ worker } = await loadWorker());
  [ann, bob, cy, adm] = await Promise.all(['lr-ann', 'lr-bob', 'lr-cy', 'lr-adm'].map(identity));
});

beforeEach(() => {
  resetCaches();
  clearIdCaches();
});

const pub = (env: TestEnv, h: string) => pubidOf(env as unknown as Env, h);

test('feed live: wall-post, wall-comment, wall-edit, hold-all + /approve, wall-delete, shadowban, and social_enabled=0', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, vars: { PUBLIC_ID_PEPPER: PEPPER, ADMIN_HASHES: adm.hash } });
  const envHold = makeEnv({ db, hub, vars: { PUBLIC_ID_PEPPER: PEPPER, ADMIN_HASHES: adm.hash, MODERATION_MODE: 'hold-all' } });
  const api = client(worker, env);
  const apiHold = client(worker, envHold);

  for (const u of [ann, bob, adm]) establish(db, u.hash);
  const annPid = await pub(env, ann.hash);
  const bobPid = await pub(env, bob.hash);
  assert.notEqual(annPid, ann.hash);
  assert.notEqual(bobPid, bob.hash);

  /* 1. Live wall-post emits enriched post on feed:global */
  const postRes = await api.post('/api/comments/wall/post', { key: ann.key, body: 'Hello feed world' });
  assert.equal(postRes.status, 200);
  assert.equal(postRes.json.status, 'live');
  const postId = Number(postRes.json.id);
  await postRes.ctx.settle();

  const postFrames = hub.frames('wall-post');
  assert.equal(postFrames.length, 1);
  assert.deepEqual(postFrames[0].scopes, ['feed:global']);
  assert.equal(postFrames[0].id, postId);
  assert.equal(postFrames[0].post.id, postId);
  assert.equal(postFrames[0].post.body, 'Hello feed world');
  assert.equal(postFrames[0].post.author_hash, annPid);
  assert.notEqual(postFrames[0].post.author_hash, ann.hash);
  assert.equal(postFrames[0].post.assigned, displayName(annPid));

  /* 2. Live wall-comment bumps wall_posts.comments to 1 and emits enriched comment */
  const cmtRes = await api.post('/api/comments/wall/comment', { key: bob.key, post: postId, body: 'First feed reply' });
  assert.equal(cmtRes.status, 200);
  assert.equal(cmtRes.json.status, 'live');
  const commentId = Number(cmtRes.json.id);
  await cmtRes.ctx.settle();

  assert.equal((db.prepare('SELECT comments FROM wall_posts WHERE id = ?').get(postId) as Row).comments, 1);
  const cmtFrames = hub.frames('wall-comment');
  assert.equal(cmtFrames.length, 1);
  assert.deepEqual(cmtFrames[0].scopes, ['feed:global']);
  assert.equal(cmtFrames[0].post, postId);
  assert.equal(cmtFrames[0].id, commentId);
  assert.equal(cmtFrames[0].comment.id, commentId);
  assert.equal(cmtFrames[0].comment.post_id, postId);
  assert.equal(cmtFrames[0].comment.body, 'First feed reply');
  assert.equal(cmtFrames[0].comment.author_hash, bobPid);
  assert.notEqual(cmtFrames[0].comment.author_hash, bob.hash);
  assert.equal(cmtFrames[0].comment.assigned, displayName(bobPid));

  /* 3. Live wall-edit on post and comment emits wall-edit, and /wall/post/get returns comment.edited_at */
  hub.events.length = 0;
  const editPostRes = await api.post('/api/comments/wall/edit', { key: ann.key, id: postId, body: 'Edited feed post' });
  assert.equal(editPostRes.status, 200);
  await editPostRes.ctx.settle();

  const editCmtRes = await api.post('/api/comments/wall/edit', { key: bob.key, id: commentId, comment: true, body: 'Edited feed reply' });
  assert.equal(editCmtRes.status, 200);
  await editCmtRes.ctx.settle();

  const editFrames = hub.frames('wall-edit');
  assert.equal(editFrames.length, 2);
  assert.deepEqual(editFrames[0].scopes, ['feed:global']);
  assert.equal(editFrames[0].kind, 'post');
  assert.equal(editFrames[0].id, postId);
  assert.equal(editFrames[0].post, postId);
  assert.equal(editFrames[0].body, 'Edited feed post');
  assert.equal(editFrames[0].edited_at, editPostRes.json.edited_at);
  assert.equal(editFrames[0].og_url, null);

  assert.deepEqual(editFrames[1].scopes, ['feed:global']);
  assert.equal(editFrames[1].kind, 'comment');
  assert.equal(editFrames[1].id, commentId);
  assert.equal(editFrames[1].post, postId);
  assert.equal(editFrames[1].body, 'Edited feed reply');
  assert.equal(editFrames[1].edited_at, editCmtRes.json.edited_at);
  assert.equal(editFrames[1].og_url, null);

  const getRes = await api.post('/api/comments/wall/post/get', { key: ann.key, id: postId });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.json.post.edited_at, editPostRes.json.edited_at);
  assert.equal(getRes.json.comments.length, 1);
  assert.equal(getRes.json.comments[0].edited_at, editCmtRes.json.edited_at);

  /* 4. hold-all holds an untrusted edit on a live comment -> decrements comments + emits wall-delete, then /approve restores both */
  hub.events.length = 0;
  const heldEditRes = await apiHold.post('/api/comments/wall/edit', { key: bob.key, id: commentId, comment: true, body: 'Held comment edit' });
  assert.equal(heldEditRes.status, 200);
  assert.equal(heldEditRes.json.status, 'pending');
  await heldEditRes.ctx.settle();

  assert.equal((db.prepare('SELECT comments FROM wall_posts WHERE id = ?').get(postId) as Row).comments, 0);
  assert.equal(hub.frames('wall-edit').length, 0);
  const holdDel = hub.frames('wall-delete');
  assert.equal(holdDel.length, 1);
  assert.deepEqual(holdDel[0].scopes, ['feed:global']);
  assert.equal(holdDel[0].kind, 'comment');
  assert.equal(holdDel[0].id, commentId);
  assert.equal(holdDel[0].post, postId);

  hub.events.length = 0;
  const appCmtRes = await apiHold.post('/api/comments/approve', { key: adm.key, id: commentId, kind: 'wall-comment' });
  assert.equal(appCmtRes.status, 200);
  assert.equal(appCmtRes.json.approved, true);
  await appCmtRes.ctx.settle();

  assert.equal((db.prepare('SELECT comments FROM wall_posts WHERE id = ?').get(postId) as Row).comments, 1);
  const appCmtFrames = hub.frames('wall-comment');
  assert.equal(appCmtFrames.length, 1);
  assert.deepEqual(appCmtFrames[0].scopes, ['feed:global']);
  assert.equal(appCmtFrames[0].post, postId);
  assert.equal(appCmtFrames[0].id, commentId);
  assert.equal(appCmtFrames[0].comment.body, 'Held comment edit');
  assert.equal(appCmtFrames[0].comment.author_hash, bobPid);
  assert.equal(appCmtFrames[0].comment.edited_at, heldEditRes.json.edited_at);

  /* Also /approve for a held wall-post */
  hub.events.length = 0;
  const heldPostRes = await apiHold.post('/api/comments/wall/post', { key: ann.key, body: 'Held feed post' });
  assert.equal(heldPostRes.status, 200);
  assert.equal(heldPostRes.json.status, 'pending');
  const heldPostId = Number(heldPostRes.json.id);
  await heldPostRes.ctx.settle();
  assert.equal(hub.frames('wall-post').length, 0);

  const appPostRes = await apiHold.post('/api/comments/approve', { key: adm.key, id: heldPostId, kind: 'wall-post' });
  assert.equal(appPostRes.status, 200);
  assert.equal(appPostRes.json.approved, true);
  await appPostRes.ctx.settle();

  const appPostFrames = hub.frames('wall-post');
  assert.equal(appPostFrames.length, 1);
  assert.deepEqual(appPostFrames[0].scopes, ['feed:global']);
  assert.equal(appPostFrames[0].id, heldPostId);
  assert.equal(appPostFrames[0].post.id, heldPostId);
  assert.equal(appPostFrames[0].post.body, 'Held feed post');
  assert.equal(appPostFrames[0].post.author_hash, annPid);
  assert.equal(appPostFrames[0].post.assigned, displayName(annPid));

  /* 5. Deleting a live comment and a live post emits wall-delete */
  hub.events.length = 0;
  const delCmtRes = await api.post('/api/comments/wall/delete', { key: bob.key, id: commentId, kind: 'comment' });
  assert.equal(delCmtRes.status, 200);
  await delCmtRes.ctx.settle();

  const delPostRes = await api.post('/api/comments/wall/delete', { key: ann.key, id: postId });
  assert.equal(delPostRes.status, 200);
  await delPostRes.ctx.settle();

  const delFrames = hub.frames('wall-delete');
  assert.equal(delFrames.length, 2);
  assert.deepEqual(delFrames[0], { v: 1, t: 'wall-delete', scopes: ['feed:global'], kind: 'comment', id: commentId, post: postId });
  assert.deepEqual(delFrames[1], { v: 1, t: 'wall-delete', scopes: ['feed:global'], kind: 'post', id: postId, post: postId });

  /* 6a. Shadowbanned author emits ZERO wall-* frames across post/comment/edit/delete/approve */
  const sbRes = await api.post('/api/comments/shadowban', { key: adm.key, hash: bobPid, on: true });
  assert.equal(sbRes.status, 200);
  assert.equal(sbRes.json.shadowbanned, true);

  hub.events.length = 0;
  const sbPost = await api.post('/api/comments/wall/post', { key: bob.key, body: 'Muted post' });
  assert.equal(sbPost.status, 200);
  await sbPost.ctx.settle();

  const sbCmt = await api.post('/api/comments/wall/comment', { key: bob.key, post: heldPostId, body: 'Muted comment' });
  assert.equal(sbCmt.status, 200);
  await sbCmt.ctx.settle();

  const sbEditPost = await api.post('/api/comments/wall/edit', { key: bob.key, id: sbPost.json.id, body: 'Muted post edit' });
  assert.equal(sbEditPost.status, 200);
  await sbEditPost.ctx.settle();

  const sbEditCmt = await api.post('/api/comments/wall/edit', { key: bob.key, id: sbCmt.json.id, comment: true, body: 'Muted cmt edit' });
  assert.equal(sbEditCmt.status, 200);
  await sbEditCmt.ctx.settle();

  const sbDelCmt = await api.post('/api/comments/wall/delete', { key: bob.key, id: sbCmt.json.id, kind: 'comment' });
  assert.equal(sbDelCmt.status, 200);
  await sbDelCmt.ctx.settle();

  const sbDelPost = await api.post('/api/comments/wall/delete', { key: bob.key, id: sbPost.json.id });
  assert.equal(sbDelPost.status, 200);
  await sbDelPost.ctx.settle();

  const sbPendPost = await apiHold.post('/api/comments/wall/post', { key: bob.key, body: 'Muted held post' });
  assert.equal(sbPendPost.json.status, 'pending');
  await sbPendPost.ctx.settle();
  const sbPendCmt = await apiHold.post('/api/comments/wall/comment', { key: bob.key, post: heldPostId, body: 'Muted held cmt' });
  assert.equal(sbPendCmt.json.status, 'pending');
  await sbPendCmt.ctx.settle();

  const sbAppPost = await api.post('/api/comments/approve', { key: adm.key, id: sbPendPost.json.id, kind: 'wall-post' });
  assert.equal(sbAppPost.status, 200);
  await sbAppPost.ctx.settle();
  const sbAppCmt = await api.post('/api/comments/approve', { key: adm.key, id: sbPendCmt.json.id, kind: 'wall-comment' });
  assert.equal(sbAppCmt.status, 200);
  await sbAppCmt.ctx.settle();

  const wallTypes = new Set(['wall-post', 'wall-comment', 'wall-edit', 'wall-delete']);
  assert.equal(hub.events.filter((e) => wallTypes.has(e.t)).length, 0, 'shadowbanned author emits zero wall-* frames');

  /* 6b. social_enabled = '0' emits ZERO wall-* frames across post/comment/edit/delete/approve */
  const liveCmtForOff = await api.post('/api/comments/wall/comment', { key: ann.key, post: heldPostId, body: 'Pre-off live comment' });
  assert.equal(liveCmtForOff.status, 200);
  const pendPostForOff = await apiHold.post('/api/comments/wall/post', { key: ann.key, body: 'Pre-off pending post' });
  assert.equal(pendPostForOff.json.status, 'pending');
  const pendCmtForOff = await apiHold.post('/api/comments/wall/comment', { key: ann.key, post: heldPostId, body: 'Pre-off pending cmt' });
  assert.equal(pendCmtForOff.json.status, 'pending');

  const offRes = await api.post('/api/comments/admin/settings', { key: adm.key, set: { social_enabled: '0' } });
  assert.equal(offRes.status, 200);
  hub.events.length = 0;

  const offPost = await api.post('/api/comments/wall/post', { key: ann.key, body: 'Social off post' });
  assert.equal(offPost.status, 404);
  await offPost.ctx.settle();

  const offCmt = await api.post('/api/comments/wall/comment', { key: ann.key, post: heldPostId, body: 'Social off cmt' });
  assert.equal(offCmt.status, 404);
  await offCmt.ctx.settle();

  const offEdit = await api.post('/api/comments/wall/edit', { key: ann.key, id: heldPostId, body: 'Social off edit' });
  assert.equal(offEdit.status, 404);
  await offEdit.ctx.settle();

  const offDelCmt = await api.post('/api/comments/wall/delete', { key: ann.key, id: liveCmtForOff.json.id, kind: 'comment' });
  assert.equal(offDelCmt.status, 200);
  await offDelCmt.ctx.settle();

  const offDelPost = await api.post('/api/comments/wall/delete', { key: ann.key, id: heldPostId });
  assert.equal(offDelPost.status, 200);
  await offDelPost.ctx.settle();

  const offAppCmt = await api.post('/api/comments/approve', { key: adm.key, id: pendCmtForOff.json.id, kind: 'wall-comment' });
  assert.equal(offAppCmt.status, 200);
  await offAppCmt.ctx.settle();

  const offAppPost = await api.post('/api/comments/approve', { key: adm.key, id: pendPostForOff.json.id, kind: 'wall-post' });
  assert.equal(offAppPost.status, 200);
  await offAppPost.ctx.settle();

  assert.equal(hub.events.filter((e) => wallTypes.has(e.t)).length, 0, 'social_enabled=0 emits zero wall-* frames');
  db.close();
});

test('community: reply deletion emits moderation + topic-stats; move emits destination or blank for adminsonly', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, vars: { PUBLIC_ID_PEPPER: PEPPER, ADMIN_HASHES: adm.hash } });
  const api = client(worker, env);

  for (const u of [ann, bob, adm]) establish(db, u.hash);
  const annPid = await pub(env, ann.hash);
  const bobPid = await pub(env, bob.hash);

  const tRes = await api.post('/api/comments', { key: ann.key, cat: 'theology', title: 'Live Stats Topic', body: 'Topic head body' });
  assert.equal(tRes.status, 200);
  const topicId = Number(tRes.json.comment.id);
  await tRes.ctx.settle();

  const r1Res = await api.post('/api/comments', { key: bob.key, topic: topicId, body: 'First reply' });
  assert.equal(r1Res.status, 200);
  const firstReplyId = Number(r1Res.json.comment.id);
  await r1Res.ctx.settle();

  const r2Res = await api.post('/api/comments', { key: ann.key, topic: topicId, body: 'Second reply' });
  assert.equal(r2Res.status, 200);
  const secondReplyId = Number(r2Res.json.comment.id);
  await r2Res.ctx.settle();

  /* Delete the latest reply -> emits moderation (topic:<id>) AND topic-stats (cat:theology, board:index) */
  hub.events.length = 0;
  const delRes = await api.post('/api/comments/delete', { key: ann.key, id: secondReplyId });
  assert.equal(delRes.status, 200);
  await delRes.ctx.settle();

  const mods = hub.frames('moderation');
  assert.equal(mods.length, 1);
  assert.equal(mods[0].act, 'delete');
  assert.equal(mods[0].id, secondReplyId);
  assert.equal(mods[0].topic_id, topicId);
  assert.deepEqual(mods[0].scopes, ['topic:' + topicId]);

  const stats = hub.frames('topic-stats');
  assert.equal(stats.length, 1);
  assert.deepEqual(stats[0].scopes, ['cat:theology', 'board:index']);
  assert.equal(stats[0].cat, 'theology');
  assert.equal(stats[0].topic_id, topicId);
  assert.equal(stats[0].retracted, 1);
  assert.equal(stats[0].replies, 1);
  assert.equal(stats[0].last_id, firstReplyId);
  assert.equal(stats[0].author_hash, bobPid);

  /* Move to a public room (history) -> moved { from: 'theology', to: 'history' } + new-topic in history */
  hub.events.length = 0;
  const movePub = await api.post('/api/comments/move', { key: adm.key, id: topicId, cat: 'history' });
  assert.equal(movePub.status, 200);
  await movePub.ctx.settle();

  const movedPub = hub.frames('moved');
  assert.equal(movedPub.length, 1);
  assert.equal(movedPub[0].id, topicId);
  assert.equal(movedPub[0].from, 'theology');
  assert.equal(movedPub[0].to, 'history');
  assert.deepEqual(movedPub[0].scopes, ['topic:' + topicId, 'cat:theology', 'board:index']);

  const newTopics = hub.frames('new-topic');
  assert.equal(newTopics.length, 1);
  assert.equal(newTopics[0].cat, 'history');
  assert.deepEqual(newTopics[0].scopes, ['cat:history', 'board:index']);
  assert.equal(newTopics[0].topic.id, topicId);
  assert.equal(newTopics[0].topic.author_hash, annPid);

  /* Move into the back room (adminsonly) -> moved { from: 'history', to: '' }, NEVER 'adminsonly', NO new-topic */
  hub.events.length = 0;
  const movePriv = await api.post('/api/comments/move', { key: adm.key, id: topicId, cat: 'adminsonly' });
  assert.equal(movePriv.status, 200);
  await movePriv.ctx.settle();

  const movedPriv = hub.frames('moved');
  assert.equal(movedPriv.length, 1);
  assert.equal(movedPriv[0].id, topicId);
  assert.equal(movedPriv[0].from, 'history');
  assert.equal(movedPriv[0].to, '');
  assert.deepEqual(movedPriv[0].scopes, ['topic:' + topicId, 'cat:history', 'board:index']);
  assert.ok(!JSON.stringify(movedPriv[0]).includes('adminsonly'), 'adminsonly must never appear in moved frame');
  assert.equal(hub.frames('new-topic').length, 0);
  db.close();
});

test('group DM: 2nd reader dm-read receipts via /dm/seen and /dm/thread + dm-sync self-sync across all mutations', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, vars: { PUBLIC_ID_PEPPER: PEPPER } });
  const api = client(worker, env);

  for (const u of [ann, bob, cy]) {
    establish(db, u.hash);
    publishKey(db, u.hash);
  }
  const annPid = await pub(env, ann.hash);
  const bobPid = await pub(env, bob.hash);
  const cyPid = await pub(env, cy.hash);

  /* Create 3-member group {ann, bob, cy} */
  const grpRes = await api.post('/api/comments/dm/groups', { key: ann.key, members: [bobPid, cyPid], name: 'Sync Trio' });
  assert.equal(grpRes.status, 200);
  const threadId = Number(grpRes.json.thread_id);
  await grpRes.ctx.settle();

  const keysMap = { [annPid]: VALID_S3, [bobPid]: VALID_S3, [cyPid]: VALID_S3 };

  /* ann sends sealed enc: 3 message -> dm to bob+cy, dm-sync (kind: 'send') to ann with cloaked sender_hash and keys */
  hub.events.length = 0;
  const send1 = await api.post('/api/comments/dm/send', {
    key: ann.key,
    thread_id: threadId,
    enc: 3,
    body: 'E3.' + 'C'.repeat(40),
    keys: keysMap,
  });
  assert.equal(send1.status, 200);
  const msg1Id = Number(send1.json.id);
  await send1.ctx.settle();

  const dmFrames = hub.frames('dm');
  assert.equal(dmFrames.length, 1);
  assert.deepEqual([...dmFrames[0].scopes].sort(), ['user:' + bob.hash, 'user:' + cy.hash].sort());

  const syncSend = hub.frames('dm-sync').filter((f) => f.kind === 'send');
  assert.equal(syncSend.length, 1);
  assert.deepEqual(syncSend[0].scopes, ['user:' + ann.hash]);
  assert.equal(syncSend[0].thread_id, threadId);
  assert.equal(syncSend[0].from, annPid);
  assert.equal(syncSend[0].message.id, msg1Id);
  assert.equal(syncSend[0].message.sender_hash, annPid);
  assert.notEqual(syncSend[0].message.sender_hash, ann.hash);
  assert.deepEqual(syncSend[0].message.keys, keysMap);

  /* 1st reader (bob) reads via /dm/thread -> stamps opened_at, emits dm-read (bob) and dm-sync (kind: 'read') */
  hub.events.length = 0;
  const bobThread = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: threadId });
  assert.equal(bobThread.status, 200);
  await bobThread.ctx.settle();

  assert.notEqual((db.prepare('SELECT opened_at FROM dms WHERE id = ?').get(msg1Id) as Row).opened_at, null);
  const bobReads = hub.frames('dm-read');
  assert.equal(bobReads.length, 1);
  assert.equal(bobReads[0].reader, bobPid);
  const bobReadSync = hub.frames('dm-sync').filter((f) => f.kind === 'read');
  assert.equal(bobReadSync.length, 1);
  assert.deepEqual(bobReadSync[0].scopes, ['user:' + bob.hash]);
  assert.equal(bobReadSync[0].thread_id, threadId);

  /* 2nd reader (cy) reads via /dm/seen AFTER opened_at was already set -> dm-read STILL fires for cy + dm-sync (read) */
  hub.events.length = 0;
  const cySeen = await api.post('/api/comments/dm/seen', { key: cy.key, thread_id: threadId });
  assert.equal(cySeen.status, 200);
  await cySeen.ctx.settle();

  const cyReads = hub.frames('dm-read');
  assert.equal(cyReads.length, 1);
  assert.equal(cyReads[0].reader, cyPid);
  assert.deepEqual([...cyReads[0].scopes].sort(), ['user:' + ann.hash, 'user:' + bob.hash].sort());
  const cyReadSync = hub.frames('dm-sync').filter((f) => f.kind === 'read');
  assert.equal(cyReadSync.length, 1);
  assert.deepEqual(cyReadSync[0].scopes, ['user:' + cy.hash]);
  assert.equal(cyReadSync[0].thread_id, threadId);

  /* Second message: wind prior read_at back 5s so a same-second message is strictly newer,
     then bob reads via /dm/seen (stamping opened_at) and cy (2nd reader) reads via /dm/thread */
  db.prepare('UPDATE dm_members SET read_at = read_at - 5 WHERE thread_id = ? AND read_at IS NOT NULL').run(threadId);
  const send2 = await api.post('/api/comments/dm/send', {
    key: ann.key,
    thread_id: threadId,
    enc: 3,
    body: 'E3.' + 'D'.repeat(40),
    keys: keysMap,
  });
  assert.equal(send2.status, 200);
  const msg2Id = Number(send2.json.id);
  await send2.ctx.settle();

  hub.events.length = 0;
  const bobSeen2 = await api.post('/api/comments/dm/seen', { key: bob.key, thread_id: threadId });
  assert.equal(bobSeen2.status, 200);
  await bobSeen2.ctx.settle();
  assert.notEqual((db.prepare('SELECT opened_at FROM dms WHERE id = ?').get(msg2Id) as Row).opened_at, null);
  assert.equal(hub.frames('dm-read').length, 1);
  assert.equal(hub.frames('dm-read')[0].reader, bobPid);

  hub.events.length = 0;
  const cyThread2 = await api.post('/api/comments/dm/thread', { key: cy.key, thread_id: threadId });
  assert.equal(cyThread2.status, 200);
  await cyThread2.ctx.settle();
  const cyReads2 = hub.frames('dm-read');
  assert.equal(cyReads2.length, 1);
  assert.equal(cyReads2[0].reader, cyPid);
  const cyReadSync2 = hub.frames('dm-sync').filter((f) => f.kind === 'read');
  assert.equal(cyReadSync2.length, 1);
  assert.deepEqual(cyReadSync2[0].scopes, ['user:' + cy.hash]);

  /* dm-sync self-sync across edit, react, save, ttl, name, redact, and delete (clear) */
  hub.events.length = 0;
  const editRes = await api.post('/api/comments/dm/edit', { key: ann.key, id: msg1Id, enc: 3, body: 'E3.' + 'E'.repeat(40) });
  assert.equal(editRes.status, 200);
  await editRes.ctx.settle();

  const reactRes = await api.post('/api/comments/dm/react', { key: bob.key, id: msg1Id, emoji: '🙏' });
  assert.equal(reactRes.status, 200);
  await reactRes.ctx.settle();

  const saveRes = await api.post('/api/comments/dm/save', { key: cy.key, id: msg1Id, saved: true });
  assert.equal(saveRes.status, 200);
  await saveRes.ctx.settle();

  const ttlRes = await api.post('/api/comments/dm/ttl', { key: ann.key, thread_id: threadId, ttl: 86400 });
  assert.equal(ttlRes.status, 200);
  await ttlRes.ctx.settle();

  const nameRes = await api.post('/api/comments/dm/name', { key: bob.key, thread_id: threadId, name: 'Renamed Trio' });
  assert.equal(nameRes.status, 200);
  await nameRes.ctx.settle();

  const redactRes = await api.post('/api/comments/dm/redact', { key: ann.key, id: msg1Id });
  assert.equal(redactRes.status, 200);
  await redactRes.ctx.settle();

  const clearRes = await api.post('/api/comments/dm/delete', { key: cy.key, thread_id: threadId });
  assert.equal(clearRes.status, 200);
  await clearRes.ctx.settle();

  const syncs = hub.frames('dm-sync');
  const byKind = (k: string) => syncs.filter((f) => f.kind === k);

  assert.equal(byKind('edit').length, 1);
  assert.deepEqual(byKind('edit')[0].scopes, ['user:' + ann.hash]);
  assert.equal(byKind('edit')[0].message.id, msg1Id);

  assert.equal(byKind('react').length, 1);
  assert.deepEqual(byKind('react')[0].scopes, ['user:' + bob.hash]);
  assert.equal(byKind('react')[0].message.emoji, '🙏');
  assert.equal(byKind('react')[0].message.by, bobPid);

  assert.equal(byKind('save').length, 1);
  assert.deepEqual(byKind('save')[0].scopes, ['user:' + cy.hash]);
  assert.equal(byKind('save')[0].message.saved, 1);
  assert.equal(byKind('save')[0].message.by, cyPid);

  assert.equal(byKind('ttl').length, 1);
  assert.deepEqual(byKind('ttl')[0].scopes, ['user:' + ann.hash]);
  assert.equal(byKind('ttl')[0].ttl, 86400);

  assert.equal(byKind('name').length, 1);
  assert.deepEqual(byKind('name')[0].scopes, ['user:' + bob.hash]);
  assert.equal(byKind('name')[0].name, 'Renamed Trio');
  assert.equal(byKind('name')[0].by, bobPid);

  assert.equal(byKind('redact').length, 1);
  assert.deepEqual(byKind('redact')[0].scopes, ['user:' + ann.hash]);
  assert.equal(byKind('redact')[0].message.id, msg1Id);

  assert.equal(byKind('clear').length, 1);
  assert.deepEqual(byKind('clear')[0].scopes, ['user:' + cy.hash]);
  assert.equal(byKind('clear')[0].thread_id, threadId);

  db.close();
});

test('DM thread cursor pagination: default returns latest 20, before= scrolls up read-only, after= catches up to live end', async () => {
  const db = freshDb();
  const hub = hubSpy();
  const env = makeEnv({ db, hub, vars: { ADMIN_HASHES: 'none', PUBLIC_ID_PEPPER: PEPPER } });
  resetCaches();
  const api = client(worker, env);
  const ann = await identity('dm-cursor-ann-11111111111111111111');
  const bob = await identity('dm-cursor-bob-22222222222222222222');
  const now = Math.floor(Date.now() / 1000);
  const pairKey = [ann.hash, bob.hash].sort().join('|');

  db.prepare('INSERT INTO profiles (hash, nick, created_at, verified_at) VALUES (?1, ?2, ?3, ?3)').run(ann.hash, 'Ann', now);
  db.prepare('INSERT INTO profiles (hash, nick, created_at, verified_at) VALUES (?1, ?2, ?3, ?3)').run(bob.hash, 'Bob', now);
  db.prepare('INSERT INTO dm_pubkeys (hash, pubkey, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)').run(ann.hash, 'A'.repeat(43), now);
  db.prepare('INSERT INTO dm_pubkeys (hash, pubkey, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)').run(bob.hash, 'B'.repeat(43), now);
  db.prepare('INSERT INTO dm_threads (id, kind, pair_key, ttl, created_at, last_at, last_sender) VALUES (10, 0, ?1, 2592000, ?2, ?3, ?4)').run(pairKey, now - 1000, now, ann.hash);
  db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (10, ?1, ?2)').run(ann.hash, now - 1000);
  db.prepare('INSERT INTO dm_members (thread_id, hash, joined_at) VALUES (10, ?1, ?2)').run(bob.hash, now - 1000);

  /* Seed 25 messages from Ann to Bob (DM_PER_PAGE = 20). */
  for (let i = 1; i <= 25; i++) {
    db.prepare(
      'INSERT INTO dms (id, thread_id, sender_hash, body, enc, created_at, expires_at) VALUES (?1, 10, ?2, ?3, 3, ?4, ?5)'
    ).run(i, ann.hash, 'E3.msg-' + i, now - 500 + i, now + 86400);
  }

  /* 1. Default open returns a FULL latest batch of 20 (IDs 6..25), not an orphan 5-msg page. */
  const openRes = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: 10 });
  assert.equal(openRes.status, 200);
  assert.equal(openRes.json.total, 25);
  assert.equal(openRes.json.messages.length, 20);
  assert.equal(openRes.json.messages[0].id, 6);
  assert.equal(openRes.json.messages[19].id, 25);
  assert.ok(openRes.json.page > 1, 'default open signals older history exists via page > 1');

  /* 2. Scrolling up with before=6 fetches IDs 1..5 in ASC order WITHOUT marking Bob read or emitting dm-read. */
  hub.events.length = 0;
  const olderRes = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: 10, before: 6 });
  assert.equal(olderRes.status, 200);
  assert.deepEqual(olderRes.json.messages.map((m: { id: number }) => m.id), [1, 2, 3, 4, 5]);
  assert.equal(olderRes.json.page, 1, 'reached beginning of thread history');
  assert.equal(hub.events.filter((e) => e.t === 'dm-read').length, 0, 'before= scroll-up never fires dm-read');
  const bobMemberBefore = db.prepare('SELECT read_at FROM dm_members WHERE thread_id = 10 AND hash = ?1').get(bob.hash) as { read_at: number | null };
  assert.equal(bobMemberBefore.read_at, null, 'before= scroll-up leaves read_at untouched');

  /* 3. Deep-link find=2 returns page 1 (IDs 1..20), then after=20 fetches IDs 21..25 and marks Bob read. */
  const findRes = await api.post('/api/comments/dm/thread', { key: ann.key, thread_id: 10, find: 2 });
  assert.equal(findRes.status, 200);
  assert.equal(findRes.json.page, 1);
  assert.equal(findRes.json.messages[0].id, 1);
  assert.equal(findRes.json.messages[19].id, 20);

  hub.events.length = 0;
  const afterRes = await api.post('/api/comments/dm/thread', { key: bob.key, thread_id: 10, after: 20 });
  assert.equal(afterRes.status, 200);
  assert.deepEqual(afterRes.json.messages.map((m: { id: number }) => m.id), [21, 22, 23, 24, 25]);
  assert.equal(afterRes.json.page, 2, 'after= reaching live end returns lastPage');
  assert.equal(hub.events.filter((e) => e.t === 'dm-read').length, 1, 'reaching live end emits dm-read');

  db.close();
});
