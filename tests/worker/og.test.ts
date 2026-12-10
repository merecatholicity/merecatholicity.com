/* Open Graph link unfurl & raster image proxy (2026-12-10):
 * - Public unfurl (POST /api/comments/og) validates URLs via Domain.Og, caches in
 *   og_cache, decodes entities, derives domain from the real URL (never og:url),
 *   screens text & images, and serves anonymous readers from cache while refusing
 *   anonymous cold third-party fetches.
 * - SSRF & redirect defenses block IP literals, localhost, .internal, non-standard
 *   ports, own /api/ paths, and unsafe 302 redirects.
 * - Raster image proxy (GET /api/comments/og/image) serves >=32x32 PNG/JPEG/GIF
 *   with nosniff + sandbox CSP, rejects SVG XSS and 1x1 tracking pixels, rejects
 *   uncached/unsigned URLs, and honors screenImage().
 * - Ephemeral DM unfurl (ephemeral: true) requires a keyed non-blocked member,
 *   writes ZERO rows to og_cache, skips AI screening, and mints a 5-min HMAC-signed
 *   image proxy URL (tampered sig / expired exp -> 403).
 * - Reserved bot nicknames ("System notices", "merecat") are refused on /profile
 *   and /prefs; OPS_BOT refuses DMs and voice calls. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as Ops from '../../purescript/output/Domain.Ops/index.js';
import {
  loadWorker, makeEnv, freshDb, identity, establish, call, netSpy, resetCaches,
} from '../_support/worker.ts';
import { clearIdCaches } from '../../comments-worker/src/lib.ts';
import type { Worker } from '../_support/worker.ts';

const PNG_32 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAAAAABWESUoAAAAEklEQVR4nGNgGAWjYBSMAuwAAAQgAAGGsz1EAAAAAElFTkSuQmCC',
  'base64',
);
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const JPEG_64 = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x40, 0x00, 0x40, 0x03,
  0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
]);

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

let worker: Worker;
let alice: { key: string; hash: string };
let bob: { key: string; hash: string };
let net: ReturnType<typeof netSpy>;
let handler: (url: string, init?: RequestInit) => Response | Promise<Response>;

before(async () => {
  ({ worker } = await loadWorker());
  [alice, bob] = await Promise.all(['og-alice', 'og-bob'].map(identity));
  handler = () => new Response('not mocked', { status: 500 });
  net = netSpy((url, init) => handler(url, init));
});

after(() => net.restore());
beforeEach(() => {
  resetCaches();
  clearIdCaches();
  net.calls.length = 0;
  handler = () => new Response('not mocked', { status: 500 });
});

function seededDb() {
  const db = freshDb();
  establish(db, alice.hash);
  establish(db, bob.hash);
  db.prepare(
    "INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES " +
    "('social_enabled', '1', 1, 'test'), ('calls_enabled', '1', 1, 'test'), " +
    "('media_scan_wall', '0', 1, 'test'), ('media_scan_board', '0', 1, 'test')",
  ).run();
  return db;
}

test('public unfurl caches metadata, decodes entities, ignores spoofed og:url, and limits anonymous cold fetches', async () => {
  const db = seededDb();
  const env = makeEnv({ db });
  const articleUrl = 'https://www.catholic.org/news/article-1?utm=1';
  const imgUrl = 'https://cdn.catholic.org/images/card.png';

  handler = (url) => {
    if (url === articleUrl) {
      return new Response(
        '<!doctype html><html><head>' +
        '<meta content="Faith &amp; Reason &#8212; St. Augustine&#x2019;s View" property="og:title">' +
        '<meta name="description" content="Fallback &quot;description&quot; &hellip;">' +
        '<meta property="og:site_name" content="Catholic Online">' +
        '<meta property="og:url" content="https://spoofed-bank.example/login">' +
        '<meta property="og:image" content="' + imgUrl + '">' +
        '</head><body><p>Body</p></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }
    if (url === imgUrl) {
      return new Response(PNG_32, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return new Response('nope', { status: 404 });
  };

  /* Anonymous cold fetch to a third-party domain is refused (returns no cards, zero fetches) */
  let r = await call(worker, env, 'POST', '/api/comments/og', { urls: [articleUrl] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.cards, []);
  assert.equal(net.calls.length, 0, 'anonymous caller never triggers arbitrary third-party fetches');

  /* Keyed member warms the cache */
  r = await call(worker, env, 'POST', '/api/comments/og', { key: alice.key, urls: [articleUrl] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.cards.length, 1);
  const card = r.json.cards[0];
  assert.equal(card.url, articleUrl);
  assert.equal(card.title, 'Faith & Reason — St. Augustine’s View');
  assert.equal(card.description, 'Fallback "description" …');
  assert.equal(card.site_name, 'Catholic Online');
  assert.equal(card.domain, 'catholic.org', 'domain comes from real URL, never spoofed og:url');
  assert.equal(card.image, '/api/comments/og/image?h=' + sha256(articleUrl));

  /* Subsequent anonymous caller gets the cached card with zero network fetches */
  net.calls.length = 0;
  r = await call(worker, env, 'POST', '/api/comments/og', { urls: [articleUrl] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].title, 'Faith & Reason — St. Augustine’s View');
  assert.equal(net.calls.length, 0, 'cached hit makes zero network calls');

  /* Own-host cold fetch IS allowed even for anonymous callers */
  const ownUrl = 'https://merecatholicity.com/credo.html';
  handler = (url) => {
    if (url === ownUrl) {
      return new Response('<html><head><title>The Credo</title></head><body></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    return new Response('nope', { status: 404 });
  };
  r = await call(worker, env, 'POST', '/api/comments/og', { urls: [ownUrl] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].domain, 'merecatholicity.com');
  assert.equal(r.json.cards[0].image, null);
  db.close();
});

test('SSRF and redirect defenses block unsafe URLs, ports, own /api/ paths, and unsafe 302 redirects', async () => {
  const db = seededDb();
  const env = makeEnv({ db });
  const badUrls = [
    'http://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/admin',
    'https://localhost/test',
    'https://db.internal/metrics',
    'https://example.org:8443/alt-port',
    'https://merecatholicity.com/api/comments/recent',
    'ftp://example.org/file',
  ];

  const rBad = await call(worker, env, 'POST', '/api/comments/og', { key: alice.key, urls: badUrls });
  assert.equal(rBad.status, 200);
  assert.deepEqual(rBad.json.cards, []);
  assert.equal(net.calls.length, 0, 'all SSRF-blocked URLs rejected before fetch');

  /* 302 from public domain to 127.0.0.1 and to own /api/ */
  const redirLoop = 'https://example.org/to-loopback';
  const redirOwn = 'https://example.org/to-own-api';
  handler = (url) => {
    if (url === redirLoop) return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } });
    if (url === redirOwn) return new Response(null, { status: 302, headers: { Location: 'https://merecatholicity.com/api/comments/recent' } });
    return new Response('should never be reached', { status: 200 });
  };

  const rRedir = await call(worker, env, 'POST', '/api/comments/og', {
    key: alice.key,
    urls: [redirLoop, redirOwn],
  });
  assert.equal(rRedir.status, 200);
  assert.deepEqual(rRedir.json.cards, []);
  assert.deepEqual(net.calls.map((c) => c.url), [redirLoop, redirOwn], 'redirect targets never fetched');
  db.close();
});

test('raster image proxy enforces >=32x32 raster formats, rejects SVG/1x1/uncached, and honors AI screening', async () => {
  const db = seededDb();
  const env = makeEnv({ db });

  /* 1. SVG XSS payload rejected */
  const svgPage = 'https://example.org/svg-page';
  const svgImg = 'https://example.org/xss.svg';
  /* 2. 1x1 tracking pixel rejected */
  const pxPage = 'https://example.org/pixel-page';
  const pxImg = 'https://example.org/pixel.png';
  /* 3. Valid JPEG served with security headers */
  const okPage = 'https://example.org/jpeg-page';
  const okImg = 'https://example.org/photo.jpg';

  handler = (url) => {
    if (url === svgPage) return new Response('<head><meta property="og:title" content="SVG Test"><meta property="og:image" content="' + svgImg + '"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === svgImg) return new Response('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
    if (url === pxPage) return new Response('<head><meta property="og:title" content="Pixel Test"><meta property="og:image" content="' + pxImg + '"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === pxImg) return new Response(PNG_1X1, { status: 200, headers: { 'Content-Type': 'image/png' } });
    if (url === okPage) return new Response('<head><meta property="og:title" content="JPEG Test"><meta property="og:image" content="' + okImg + '"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === okImg) return new Response(JPEG_64, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    return new Response('nope', { status: 404 });
  };

  let r = await call(worker, env, 'POST', '/api/comments/og', {
    key: alice.key,
    urls: [svgPage, pxPage, okPage],
  });
  assert.equal(r.status, 200);
  /* maxColdPerCall is 5, so all 3 fetch in one call */
  assert.equal(r.json.cards.length, 3);
  assert.equal(r.json.cards[0].image, null, 'SVG image rejected');
  assert.equal(r.json.cards[1].image, null, '1x1 tracking pixel rejected');
  assert.equal(r.json.cards[2].image, '/api/comments/og/image?h=' + sha256(okPage));

  /* Fetch proxied JPEG */
  const imgResp = await call(worker, env, 'GET', r.json.cards[2].image);
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.res.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(imgResp.res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(imgResp.res.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");

  /* Uncached / unsigned URLs rejected (no open proxy) */
  const uncached = await call(worker, env, 'GET', '/api/comments/og/image?h=' + sha256('https://example.org/never-cached'));
  assert.equal(uncached.status, 404);
  const noSig = await call(worker, env, 'GET', '/api/comments/og/image?u=' + encodeURIComponent(okImg));
  assert.equal(noSig.status, 403);

  /* AI text screen rejection stores negative row (ok = 0) */
  resetCaches();
  const badTitlePage = 'https://example.org/bad-title';
  handler = (url) => {
    if (url === badTitlePage) {
      return new Response('<head><meta property="og:title" content="Flagged headline"></head>', {
        status: 200, headers: { 'Content-Type': 'text/html' },
      });
    }
    return new Response('nope', { status: 404 });
  };
  const envAi = makeEnv({ db, vars: { MODERATION_MODE: 'ai' } });
  envAi.AI = {
    run: async (_model: string, input: { messages?: unknown }) => {
      if (input && input.messages) return { response: 'unsafe\nS1' };
      return { description: 'safe' };
    },
  };
  r = await call(worker, envAi, 'POST', '/api/comments/og', { key: alice.key, urls: [badTitlePage] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards, [], 'flagged og:title returns no card');
  const negRow = db.prepare('SELECT ok FROM og_cache WHERE url_hash = ?').get(sha256(badTitlePage)) as { ok: number } | undefined;
  assert.equal(negRow && negRow.ok, 0, 'negative row cached');

  /* screenImage() rejection blocks image */
  resetCaches();
  db.prepare("UPDATE app_settings SET v = '1' WHERE k = 'media_scan_wall'").run();
  const unsafeImgPage = 'https://example.org/unsafe-img-page';
  const unsafeImg = 'https://example.org/unsafe.png';
  handler = (url) => {
    if (url === unsafeImgPage) return new Response('<head><meta property="og:title" content="Safe Headline"><meta property="og:image" content="' + unsafeImg + '"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === unsafeImg) return new Response(PNG_32, { status: 200, headers: { 'Content-Type': 'image/png' } });
    return new Response('nope', { status: 404 });
  };
  envAi.AI = {
    run: async (_model: string, input: { messages?: unknown; image?: unknown }) => {
      if (input && input.messages) return { response: 'safe' };
      return { description: 'unsafe' };
    },
  };
  r = await call(worker, envAi, 'POST', '/api/comments/og', { key: alice.key, urls: [unsafeImgPage] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].image, null, 'unsafe image rejected by screenImage');
  db.close();
});

test('ephemeral DM unfurl requires keyed member, writes zero og_cache rows, skips AI, and signs 5-min image URL', async () => {
  const db = seededDb();
  const env = makeEnv({ db, vars: { MODERATION_MODE: 'ai', PUBLIC_ID_PEPPER: 'test-pepper-123' } });
  /* env.AI remains untouchable — any AI call would throw */
  const dmUrl = 'https://example.org/private-dm-link';
  const dmImg = 'https://example.org/private-card.png';

  handler = (url) => {
    if (url === dmUrl) {
      return new Response(
        '<head><meta property="og:title" content="Private DM Link"><meta property="og:image" content="' + dmImg + '"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url === dmImg) {
      return new Response(PNG_32, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    return new Response('nope', { status: 404 });
  };

  /* Anonymous caller refused */
  let r = await call(worker, env, 'POST', '/api/comments/og', { urls: [dmUrl], ephemeral: true });
  assert.equal(r.status, 403);

  /* Keyed member succeeds without touching og_cache or AI */
  r = await call(worker, env, 'POST', '/api/comments/og', { key: alice.key, urls: [dmUrl], ephemeral: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.cards.length, 1);
  const imgProxy: string = r.json.cards[0].image;
  assert.match(imgProxy, /^\/api\/comments\/og\/image\?u=.*&exp=\d+&sig=[0-9a-f]{64}$/);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM og_cache').get() as { n: number }).n, 0, 'zero rows written to og_cache');

  /* Signed proxy URL works */
  const imgRes = await call(worker, env, 'GET', imgProxy);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.res.headers.get('Content-Type'), 'image/png');
  assert.equal(imgRes.res.headers.get('Cache-Control'), 'private, max-age=300');

  /* Tampered signature -> 403 */
  const tampered = imgProxy.replace(/sig=[0-9a-f]{64}/, 'sig=' + '0'.repeat(64));
  const rTampered = await call(worker, env, 'GET', tampered);
  assert.equal(rTampered.status, 403);

  /* Expired exp -> 403 */
  const expired = imgProxy.replace(/exp=\d+/, 'exp=1000');
  const rExpired = await call(worker, env, 'GET', expired);
  assert.equal(rExpired.status, 403);
  db.close();
});

test('reserved nicknames (System notices, merecat) are rejected on /profile and /prefs, and OPS_BOT refuses DMs and calls', async () => {
  const db = seededDb();
  const env = makeEnv({ db });
  for (const badNick of ['System notices', 'system notice', '  SYSTEM   NOTICES ', 'merecat', 'Mere Cat']) {
    let r = await call(worker, env, 'POST', '/api/comments/profile', { key: alice.key, nick: badNick });
    assert.equal(r.status, 400, 'profile refuses ' + badNick);
    assert.match(r.json.error, /reserved|librarian/);

    r = await call(worker, env, 'POST', '/api/comments/prefs', { key: bob.key, set: { nick: badNick } });
    assert.equal(r.status, 400, 'prefs refuses ' + badNick);
    assert.match(r.json.error, /reserved|librarian/);
  }

  /* OPS_BOT refuses DM sends and voice calls */
  let r = await call(worker, env, 'POST', '/api/comments/dm/send', {
    key: alice.key, with: Ops.botHash, body: 'hello?', enc: 0,
  });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /automated alert channel/);

  r = await call(worker, env, 'POST', '/api/comments/call/offer', {
    key: alice.key, to: Ops.botHash, call: 'a'.repeat(32), sdp: 'v=0\r\n',
  });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /voice calls/);
  db.close();
});

test('background warmOgForBody warms public board/wall posts and skips board:adminsonly', async () => {
  const db = seededDb();
  const adm = await identity('og-admin');
  establish(db, adm.hash);
  db.prepare("INSERT INTO admins (hash, added_by, created_at) VALUES (?, 'test', 1)").run(adm.hash);
  const env = makeEnv({ db, vars: { ADMIN_HASHES: adm.hash } });

  const pubUrl = 'https://example.org/public-thread-link';
  const backUrl = 'https://example.org/back-room-secret-link';
  handler = (url) => {
    if (url === pubUrl) return new Response('<head><meta property="og:title" content="Public Link"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === backUrl) return new Response('<head><meta property="og:title" content="Secret Link"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    return new Response('nope', { status: 404 });
  };

  /* Back-room post must NOT pre-warm og_cache */
  let r = await call(worker, env, 'POST', '/api/comments', {
    key: adm.key, cat: 'adminsonly', title: 'Internal', body: 'Check ' + backUrl,
  });
  assert.equal(r.status, 200, r.text);
  await r.ctx.settle();
  assert.equal(db.prepare('SELECT 1 FROM og_cache WHERE url_hash = ?').get(sha256(backUrl)), undefined, 'back room never pre-warms og_cache');

  /* Public board topic warms og_cache */
  const boardPubUrl = 'https://example.org/board-thread-link';
  handler = (url) => {
    if (url === boardPubUrl) return new Response('<head><meta property="og:title" content="Board Link"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === pubUrl) return new Response('<head><meta property="og:title" content="Public Link"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    return new Response('nope', { status: 404 });
  };
  r = await call(worker, env, 'POST', '/api/comments', {
    key: alice.key, cat: 'pub', title: 'Board Thread', body: 'See ' + boardPubUrl,
  });
  assert.equal(r.status, 200, r.text);
  await r.ctx.settle();
  const boardRow = db.prepare('SELECT ok, title FROM og_cache WHERE url_hash = ?').get(sha256(boardPubUrl)) as { ok: number; title: string } | undefined;
  assert.equal(boardRow && boardRow.ok, 1);
  assert.equal(boardRow && boardRow.title, 'Board Link');

  /* Public feed post warms og_cache */
  r = await call(worker, env, 'POST', '/api/comments/wall/post', {
    key: alice.key, body: 'Look at ' + pubUrl,
  });
  assert.equal(r.status, 200, r.text);
  await r.ctx.settle();
  const row = db.prepare('SELECT ok, title FROM og_cache WHERE url_hash = ?').get(sha256(pubUrl)) as { ok: number; title: string } | undefined;
  assert.equal(row && row.ok, 1);
  assert.equal(row && row.title, 'Public Link');
  db.close();
});

test('trusted members, admins, and own-host URLs bypass AI text/image screening (except hold-all)', async () => {
  const db = seededDb();
  const adm = await identity('og-bypass-admin');
  const trustedMember = await identity('og-bypass-trusted');
  establish(db, adm.hash);
  establish(db, trustedMember.hash);
  db.prepare('INSERT INTO trusted (hash, created_at) VALUES (?, 1)').run(trustedMember.hash);
  db.prepare("UPDATE app_settings SET v = '1' WHERE k = 'media_scan_wall'").run();

  const flaggedPage = 'https://example.org/flagged-article';
  const flaggedImg = 'https://example.org/flagged-img.jpg';
  const flaggedSitePage = 'https://example.org/flagged-sitename';
  const adminPage = 'https://example.org/admin-article';
  const adminImg = 'https://example.org/admin-img.jpg';
  const ownPage = 'https://press.merecatholicity.com/titles/the-city-of-god/';
  const ownImg = 'https://press.merecatholicity.com/cards/the-city-of-god.jpg';
  const holdAllPage = 'https://example.org/hold-all-article';

  handler = (url) => {
    if (url === flaggedPage) {
      return new Response(
        '<head><meta property="og:title" content="Flagged Title"><meta property="og:image" content="' + flaggedImg + '"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url === flaggedImg || url === adminImg || url === ownImg) {
      return new Response(JPEG_64, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (url === flaggedSitePage) {
      return new Response(
        '<head><meta property="og:title" content="Benign Title"><meta property="og:site_name" content="Unsafe Site"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url === adminPage) {
      return new Response(
        '<head><meta property="og:title" content="Flagged Title"><meta property="og:image" content="' + adminImg + '"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url === ownPage) {
      return new Response(
        '<head><meta property="og:title" content="The City of God"><meta property="og:site_name" content="Lérins Press"><meta property="og:image" content="' + ownImg + '"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url === holdAllPage) {
      return new Response(
        '<head><meta property="og:title" content="Trusted Hold All"></head>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }
    return new Response('nope', { status: 404 });
  };

  let aiTextCalls = 0;
  let aiImgCalls = 0;
  const env = makeEnv({ db, vars: { MODERATION_MODE: 'ai', ADMIN_HASHES: adm.hash } });
  env.AI = {
    run: async (_model: string, input: { messages?: Array<{ content?: string }>; image?: unknown }) => {
      if (input && input.messages) {
        aiTextCalls++;
        const content = String(input.messages[0]?.content || '');
        if (/Flagged|Unsafe Site/.test(content)) return { response: 'unsafe\nS1' };
        return { response: 'safe' };
      }
      aiImgCalls++;
      return { description: 'unsafe' };
    },
  };

  /* 1. Untrusted member is blocked on flagged text & flagged site_name */
  let r = await call(worker, env, 'POST', '/api/comments/og', { key: alice.key, urls: [flaggedPage, flaggedSitePage] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards, [], 'untrusted caller gets no cards for flagged title or flagged site_name');
  const negRow = db.prepare('SELECT ok FROM og_cache WHERE url_hash = ?').get(sha256(flaggedPage)) as { ok: number } | undefined;
  assert.equal(negRow && negRow.ok, 0, 'negative row cached from untrusted fetch');
  assert.equal(aiTextCalls, 2);
  assert.equal(aiImgCalls, 0);

  /* 2. Trusted member bypasses screen & screenImage, overriding earlier ok = 0 row */
  r = await call(worker, env, 'POST', '/api/comments/og', { key: trustedMember.key, urls: [flaggedPage] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].title, 'Flagged Title');
  assert.equal(r.json.cards[0].image, '/api/comments/og/image?h=' + sha256(flaggedPage));
  assert.equal(aiTextCalls, 2, 'trusted member does not invoke AI text screen');
  assert.equal(aiImgCalls, 0, 'trusted member does not invoke AI image screen');

  /* Cached image serves 200 OK even with media_scan_wall = 1 and AI returning unsafe */
  const imgResp = await call(worker, env, 'GET', r.json.cards[0].image);
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.res.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(aiImgCalls, 0, '/og/image does not re-run screenImage on cached row');

  /* 3. Admin bypasses screen & screenImage */
  r = await call(worker, env, 'POST', '/api/comments/og', { key: adm.key, urls: [adminPage] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].image, '/api/comments/og/image?h=' + sha256(adminPage));
  assert.equal(aiTextCalls, 2);
  assert.equal(aiImgCalls, 0);

  /* 4. Own-host URL bypasses screen & screenImage even for anonymous callers */
  r = await call(worker, env, 'POST', '/api/comments/og', { urls: [ownPage] });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].title, 'The City of God');
  assert.equal(r.json.cards[0].image, '/api/comments/og/image?h=' + sha256(ownPage));
  assert.equal(aiTextCalls, 2);
  assert.equal(aiImgCalls, 0);

  /* 5. MODERATION_MODE: 'hold-all' still holds trusted users */
  const envHold = makeEnv({ db, vars: { MODERATION_MODE: 'hold-all', ADMIN_HASHES: adm.hash } });
  r = await call(worker, envHold, 'POST', '/api/comments/og', { key: trustedMember.key, urls: [holdAllPage] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.cards, [], 'hold-all still holds trusted callers');
  db.close();
});

test('PRESS service binding handles press.merecatholicity.com HTML and images with zero outbound net fetches', async () => {
  const db = seededDb();
  const ownPage = 'https://press.merecatholicity.com/titles/the-city-of-god/';
  const ownImg = 'https://press.merecatholicity.com/cards/the-city-of-god.jpg';
  const pressCalls: string[] = [];

  const env = makeEnv({ db });
  env.PRESS = {
    fetch: async (input: RequestInfo | URL) => {
      const reqUrl = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
      pressCalls.push(reqUrl);
      if (reqUrl === ownPage) {
        return new Response(
          '<!doctype html><html><head>' +
          '<meta property="og:title" content="The City of God">' +
          '<meta property="og:site_name" content="Lérins Press">' +
          '<meta property="og:image" content="' + ownImg + '">' +
          '</head><body></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }
      if (reqUrl === ownImg) {
        return new Response(JPEG_64, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      return new Response('not found', { status: 404 });
    },
  };

  const r = await call(worker, env, 'POST', '/api/comments/og', { urls: [ownPage] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.cards.length, 1);
  assert.equal(r.json.cards[0].title, 'The City of God');
  assert.equal(r.json.cards[0].image, '/api/comments/og/image?h=' + sha256(ownPage));
  assert.deepEqual(pressCalls, [ownPage, ownImg], 'HTML and image fetched via env.PRESS');
  assert.equal(net.calls.length, 0, 'zero outbound global fetch calls when env.PRESS handles press.merecatholicity.com');

  const imgResp = await call(worker, env, 'GET', r.json.cards[0].image);
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.res.headers.get('Content-Type'), 'image/jpeg');
  assert.deepEqual(pressCalls, [ownPage, ownImg, ownImg], '/og/image also uses env.PRESS');
  assert.equal(net.calls.length, 0, 'still zero outbound global fetch calls');
  db.close();
});

test('og_url choice (dismiss "", pin URL, reject spoofed, edit clear/preserve) across board, page comments, and wall', async () => {
  const db = seededDb();
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('comments_pages', '/credo.html', 1, 'test')").run();
  const env = makeEnv({ db });
  const u1 = 'https://example.org/link-one';
  const u2 = 'https://example.org/link-two';
  const spoofed = 'https://evil.example/not-in-body';

  handler = (url) => {
    if (url === u1 || url === u2) {
      return new Response('<head><meta property="og:title" content="Link ' + url.slice(-3) + '"></head>', {
        status: 200, headers: { 'Content-Type': 'text/html' },
      });
    }
    return new Response('nope', { status: 404 });
  };

  /* 1. Board topic with og_url: "" suppresses warmOgForBody and persists "" */
  let r = await call(worker, env, 'POST', '/api/comments', {
    key: alice.key, cat: 'pub', title: 'Dismissed topic', body: 'Check ' + u1, og_url: '',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.og_url, '');
  const topicId: number = r.json.comment.id;
  await r.ctx.settle();
  assert.equal(net.calls.length, 0, 'og_url "" skips warmOgForBody');

  /* 2. Board reply with pinned second URL warms ONLY the pinned URL */
  r = await call(worker, env, 'POST', '/api/comments', {
    key: alice.key, topic: topicId, body: 'First ' + u1 + ' and second ' + u2, og_url: u2,
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.og_url, u2);
  const replyId: number = r.json.comment.id;
  await r.ctx.settle();
  assert.deepEqual(net.calls.map((c) => c.url), [u2], 'pinned og_url warms only the pinned URL');

  /* 3. Topic view returns topic.og_url === "" and reply.og_url === u2 */
  let tv = await call(worker, env, 'GET', '/api/comments/board/topic?id=' + topicId);
  assert.equal(tv.status, 200);
  assert.equal(tv.json.topic.og_url, '');
  assert.equal(tv.json.replies[0].og_url, u2);

  /* 4. Editing reply with og_url: "" clears the pinned preview to "" without network calls */
  net.calls.length = 0;
  r = await call(worker, env, 'POST', '/api/comments/edit', {
    key: alice.key, id: replyId, body: 'First ' + u1 + ' and second ' + u2, og_url: '',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.og_url, '');
  await r.ctx.settle();
  assert.equal(net.calls.length, 0);

  /* Editing without og_url preserves prior "" dismissal */
  r = await call(worker, env, 'POST', '/api/comments/edit', {
    key: alice.key, id: replyId, body: 'Edited body still has ' + u1,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.og_url, '');

  /* 5. Page comment rejects spoofed og_url absent from body back to null, and GET /api/comments reads og_url */
  r = await call(worker, env, 'POST', '/api/comments', {
    key: alice.key, page: '/credo.html', body: 'Page comment ' + u1, og_url: spoofed,
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.og_url, null, 'spoofed og_url absent from body resets to null');
  const pageCommentId: number = r.json.comment.id;
  await r.ctx.settle();

  /* Edit page comment to pin u1, then edit body removing u1 (without og_url) -> drops back to null */
  r = await call(worker, env, 'POST', '/api/comments/edit', {
    key: alice.key, id: pageCommentId, body: 'Page comment ' + u1, og_url: u1,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.og_url, u1);
  let pg = await call(worker, env, 'GET', '/api/comments?page=/credo.html');
  assert.equal(pg.status, 200);
  assert.equal(pg.json.comments[0].og_url, u1);

  r = await call(worker, env, 'POST', '/api/comments/edit', {
    key: alice.key, id: pageCommentId, body: 'No links anymore',
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.og_url, null, 'pinned URL removed from edited body resets to null');

  /* 6. Wall post & wall comment: dismiss "", spoofed -> null, pin, edit clear */
  net.calls.length = 0;
  r = await call(worker, env, 'POST', '/api/comments/wall/post', {
    key: alice.key, body: 'Wall dismissed ' + u1, og_url: '',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.og_url, '');
  const wallPostId: number = r.json.id;
  await r.ctx.settle();
  assert.equal(net.calls.length, 0);

  r = await call(worker, env, 'POST', '/api/comments/wall/comment', {
    key: bob.key, post: wallPostId, body: 'Comment pinned ' + u2, og_url: u2,
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.og_url, u2);
  const wallCommentId: number = r.json.id;
  await r.ctx.settle();

  const spoofWall = await call(worker, env, 'POST', '/api/comments/wall/post', {
    key: alice.key, body: 'Wall spoof ' + u1, og_url: spoofed,
  });
  assert.equal(spoofWall.status, 200);
  assert.equal(spoofWall.json.og_url, null);
  await spoofWall.ctx.settle();

  const feedRes = await call(worker, env, 'POST', '/api/comments/wall/feed', { key: alice.key });
  assert.equal(feedRes.status, 200);
  const dismissedPost = feedRes.json.posts.find((p: { id: number }) => p.id === wallPostId);
  assert.equal(dismissedPost.og_url, '');

  const postGetRes = await call(worker, env, 'POST', '/api/comments/wall/post/get', { id: wallPostId, key: alice.key });
  assert.equal(postGetRes.status, 200);
  assert.equal(postGetRes.json.post.og_url, '');
  assert.equal(postGetRes.json.comments[0].og_url, u2);

  /* Wall edit clears pinned comment preview to "" and suppresses warming */
  net.calls.length = 0;
  r = await call(worker, env, 'POST', '/api/comments/wall/edit', {
    key: bob.key, id: wallCommentId, comment: true, body: 'Comment dismissed ' + u2, og_url: '',
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.og_url, '');
  await r.ctx.settle();
  assert.equal(net.calls.length, 0);

  /* Wall edit omitting og_url preserves "" */
  r = await call(worker, env, 'POST', '/api/comments/wall/edit', {
    key: bob.key, id: wallCommentId, comment: true, body: 'Still dismissed ' + u2,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.og_url, '');

  /* Wall edit on post pins u1 and /wall returns og_url */
  r = await call(worker, env, 'POST', '/api/comments/wall/edit', {
    key: alice.key, id: wallPostId, body: 'Now pinned ' + u1, og_url: u1,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.og_url, u1);
  const wallRes = await call(worker, env, 'POST', '/api/comments/wall', { key: bob.key, hash: dismissedPost.author_hash });
  assert.equal(wallRes.status, 200, wallRes.text);
  const pinnedWallPost = wallRes.json.posts.find((p: { id: number }) => p.id === wallPostId);
  assert.equal(pinnedWallPost.og_url, u1);

  /* Back-room topic/reply carry og_url on POST /api/comments/board/admin */
  const adm = await identity('og-choice-admin');
  establish(db, adm.hash);
  db.prepare("INSERT INTO admins (hash, added_by, created_at) VALUES (?, 'test', 1)").run(adm.hash);
  const envAdm = makeEnv({ db, vars: { ADMIN_HASHES: adm.hash } });
  const backTopic = await call(worker, envAdm, 'POST', '/api/comments', {
    key: adm.key, cat: 'adminsonly', title: 'Back OG', body: 'Link ' + u1, og_url: '',
  });
  assert.equal(backTopic.status, 200);
  const backAdminView = await call(worker, envAdm, 'POST', '/api/comments/board/admin', {
    key: adm.key, id: backTopic.json.comment.id,
  });
  assert.equal(backAdminView.status, 200);
  assert.equal(backAdminView.json.topic.og_url, '');
  db.close();
});

test('multi-URL warmOgForBody warms up to 5 links and ephemeral: true unfurls multiple DM links skipping dead first links', async () => {
  const db = seededDb();
  db.prepare('INSERT INTO trusted (hash, created_at) VALUES (?, 1)').run(alice.hash);
  const env = makeEnv({ db, vars: { MODERATION_MODE: 'ai', PUBLIC_ID_PEPPER: 'test-pepper-multi' } });

  /* 1. Multi-URL warmOgForBody warms all candidate URLs up to 5 when og_url is null */
  const urls = [1, 2, 3, 4, 5, 6].map((n) => 'https://example.org/multi-' + n);
  handler = (url) => {
    const idx = urls.indexOf(url);
    if (idx !== -1) {
      return new Response('<head><meta property="og:title" content="Multi Card ' + (idx + 1) + '"></head>', {
        status: 200, headers: { 'Content-Type': 'text/html' },
      });
    }
    return new Response('nope', { status: 404 });
  };
  const postRes = await call(worker, env, 'POST', '/api/comments/wall/post', {
    key: alice.key, body: urls.join(' '),
  });
  assert.equal(postRes.status, 200, postRes.text);
  assert.equal(postRes.json.status, 'live');
  assert.equal(postRes.json.og_url, null);
  await postRes.ctx.settle();

  for (let i = 0; i < 5; i++) {
    const row = db.prepare('SELECT ok, title FROM og_cache WHERE url_hash = ?').get(sha256(urls[i])) as { ok: number; title: string } | undefined;
    assert.equal(row && row.ok, 1, 'URL ' + (i + 1) + ' warmed');
    assert.equal(row && row.title, 'Multi Card ' + (i + 1));
  }
  assert.equal(db.prepare('SELECT 1 FROM og_cache WHERE url_hash = ?').get(sha256(urls[5])), undefined, '6th URL capped by Domain.Og.maxBatch = 5');

  /* 2. Multi-URL ephemeral: true unfurls all valid DM links, skipping broken/non-OG first link, zero og_cache, zero AI */
  const deadFirst = 'https://example.org/no-og-first';
  const richSecond = 'https://example.org/rich-second';
  const richSecondImg = 'https://example.org/rich-second.png';
  const textThird = 'https://example.org/text-third';
  const cacheBefore = (db.prepare('SELECT COUNT(*) AS n FROM og_cache').get() as { n: number }).n;

  handler = (url) => {
    if (url === deadFirst) return new Response('<html><head></head><body>no title</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    if (url === richSecond) {
      return new Response('<head><meta property="og:title" content="Rich Second"><meta property="og:image" content="' + richSecondImg + '"></head>', {
        status: 200, headers: { 'Content-Type': 'text/html' },
      });
    }
    if (url === richSecondImg) return new Response(PNG_32, { status: 200, headers: { 'Content-Type': 'image/png' } });
    if (url === textThird) return new Response('<head><meta property="og:title" content="Text Third"></head>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    return new Response('nope', { status: 404 });
  };

  const dmRes = await call(worker, env, 'POST', '/api/comments/og', {
    key: alice.key,
    urls: [deadFirst, richSecond, textThird],
    ephemeral: true,
  });
  assert.equal(dmRes.status, 200, dmRes.text);
  assert.equal(dmRes.json.cards.length, 2, 'skips non-OG first link and returns both valid cards');
  assert.equal(dmRes.json.cards[0].url, richSecond);
  assert.equal(dmRes.json.cards[0].title, 'Rich Second');
  assert.match(dmRes.json.cards[0].image, /^\/api\/comments\/og\/image\?u=.*&exp=\d+&sig=[0-9a-f]{64}$/);
  assert.equal(dmRes.json.cards[1].url, textThird);
  assert.equal(dmRes.json.cards[1].title, 'Text Third');
  assert.equal(dmRes.json.cards[1].image, null);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM og_cache').get() as { n: number }).n, cacheBefore, 'ephemeral writes zero og_cache rows');
  db.close();
});
