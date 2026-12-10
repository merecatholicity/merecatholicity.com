/* OpenGraph link previews, reserved nicknames, and System notices DM UX (2026-12-10).
 *
 * Layer-1 guards:
 *   1. Domain.Og / app/og_kit.ts: first unquoted non-Scripture HTTP/HTTPS URL extraction,
 *      Wikipedia balanced parentheses, SSRF/internal URL rejection, and DM envelope
 *      sanitization (inline raster data: URI allowed, network/SVG thumb dropped).
 *   2. Domain.Profile.reservedNickError: rejects merecat and System notices variants.
 *   3. Surface boundary: Feed, forum topics/replies, page/journal comments, and DMs wire
 *      OG previews; profile bio/sig, merecat AI chat, and journalEntry do not.
 *   4. System notices DM UX: dmLabel omits assigned-hash suffix for System notices, and
 *      dm-thread suppresses presence, calls, and composer writes for isOpsNotice. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as Core from '../../app/core.ts';
import * as OgKit from '../../app/og_kit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

test('1. ogExtractFirstUrl extracts first unquoted non-Scripture URL and skips unsafe/internal targets', () => {
  assert.equal(
    OgKit.ogExtractFirstUrl('Read https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325). Then see https://example.com.'),
    'https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325)',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('See [Nicaea](https://en.wikipedia.org/wiki/First_Council_of_Nicaea) and https://example.org/x'),
    'https://en.wikipedia.org/wiki/First_Council_of_Nicaea',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('> https://quoted.example.com/ignored\nActually read https://real.example.org/post, please!'),
    'https://real.example.org/post',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('Compare https://merecatholicity.com/kjv.html#john-3-16 with https://merecatholicity.com/douay-rheims.html#john-3-16 and https://vatican.va/archive/index.html'),
    'https://vatican.va/archive/index.html',
  );
  assert.equal(
    OgKit.ogExtractFirstUrl('http://127.0.0.1/admin http://localhost:8787/test https://merecatholicity.com/api/comments/recent https://merecatholicity.com/away.html?url=https://x.com https://good.example.net/ok'),
    'https://good.example.net/ok',
  );
  assert.equal(OgKit.ogExtractFirstUrl('> only quoted https://example.com\nPlain reply text'), '');
});

test('2. ogCleanDmEnvelope strips bidi/control chars, pins domain to host, and drops network/SVG thumbs', () => {
  const safeThumb = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
  const cleaned = OgKit.ogCleanDmEnvelope({
    url: 'https://Sub.Example.ORG/article',
    title: 'Hello\u202eWorld\u0007',
    desc: 'Summary\u2066 \nLine',
    site: 'Example\u200eSite',
    domain: 'evil-spoof.com',
    thumb: safeThumb,
  });
  assert.deepEqual(cleaned, {
    url: 'https://sub.example.org/article',
    title: 'HelloWorld',
    desc: 'Summary Line',
    site: 'ExampleSite',
    domain: 'sub.example.org',
    thumb: safeThumb,
  });

  for (const badThumb of [
    'https://tracker.example.com/pixel.png',
    '/api/comments/og/image?url=https://example.com',
    'data:image/svg+xml;base64,PHN2Zy8+',
  ]) {
    const out = OgKit.ogCleanDmEnvelope({
      url: 'https://example.org/p',
      title: 'Title',
      desc: 'Desc',
      site: 'Site',
      thumb: badThumb,
    });
    assert.ok(out, 'valid metadata survives bad thumb');
    assert.equal('thumb' in out, false, `must drop non-inline/SVG thumb: ${badThumb}`);
  }
});

test('3. reservedNickError rejects merecat and System notices variants while allowing normal nicks', () => {
  assert.ok(Core.reservedNickError('merecat').length > 0);
  assert.ok(Core.reservedNickError('Mere Cat').length > 0);
  assert.ok(Core.reservedNickError('System notices').length > 0);
  assert.ok(Core.reservedNickError('systemnotice').length > 0);
  assert.equal(Core.reservedNickError('Thomas Aquinas'), '');
  assert.equal(Core.reservedNickError('Augustine'), '');
});

test('4. OG preview surface boundary: approved surfaces wire previews; excluded surfaces do not', () => {
  const wall = read('client/wall.ts');
  const wallComment = wall.slice(wall.indexOf('function wallCommentNode('), wall.indexOf('function wallPostNode('));
  const wallPost = wall.slice(wall.indexOf('function wallPostNode('), wall.indexOf('function wallComposer('));
  const wallEdit = wall.slice(wall.indexOf('function wallEditLink('), wall.indexOf('function wallCommentLike('));
  assert.match(wallComment, /\battachOg\(/);
  assert.match(wallPost, /\battachOg\(/);
  assert.match(wallEdit, /\battachOg\(/);

  const postView = read('app/views/post.ts');
  const commentNode = postView.slice(postView.indexOf('function commentNode('), postView.indexOf('window.mcViews'));
  assert.match(commentNode, /c\.author_hash !== kit\.MERECAT_BOT_HASH && kit\.attachOg/);

  const topicView = read('app/views/topic.ts');
  assert.match(topicView, /this\.kit\.attachOg/);

  const board = read('client/board.ts');
  const startEdit = board.slice(board.indexOf('function startEdit('), board.indexOf('function renderTrustLine('));
  const journalEntry = board.slice(board.indexOf('function journalEntry('), board.indexOf('function viewJournal('));
  assert.match(startEdit, /\battachOg\(/);
  assert.doesNotMatch(journalEntry, /\battachOg\b|\bogAttach\b/);

  const dmMsg = read('client/dm-message.ts');
  const dmThread = read('client/dm-thread.ts');
  assert.match(dmMsg, /\bdmPaintOg\(/);
  assert.match(dmMsg, /ogCleanDmEnvelope/);
  assert.match(dmThread, /ogFetchDmPreview/);
  assert.match(dmThread, /dm-og-bar/);

  assert.doesNotMatch(read('app/views/profile.ts'), /\battachOg\b|\bogAttach\b/);
  assert.doesNotMatch(read('client/merecat.ts'), /\battachOg\b|\bogAttach\b/);
});

test('5. System notices DM UX: dmLabel omits assigned hash suffix and dm-thread keeps thread read-only without calls/presence', () => {
  const inbox = read('client/dm-inbox.ts');
  const start = inbox.indexOf('function dmLabel(');
  const end = inbox.indexOf('\n  function ', start + 10);
  const fnSrc = inbox.slice(start, end).replace(/: any\b/g, '');
  const factory = new Function('window', 'displayName', fnSrc + '\nreturn dmLabel;');
  const dmLabel = factory(
    { mcCore: { opsBotNick: Core.opsBotNick } },
    (h: string) => `Watchful-Brook ${h.slice(0, 4)}`,
  );

  assert.equal(dmLabel('a8220000', 'System notices'), 'System notices');
  assert.equal(dmLabel('a8220000', 'Alice'), 'Alice (Watchful-Brook a822)');
  assert.equal(dmLabel('a8220000', ''), 'Watchful-Brook a822');

  const thread = read('client/dm-thread.ts');
  assert.match(thread, /isOpsNotice\s*=\s*kind === 0/);
  assert.match(thread, /if \(isOpsNotice\) subs = subs\.filter/);
  assert.match(thread, /if \(isOpsNotice\) return;/);
  assert.match(thread, /Automated system notices \(read-only\)/);
});
