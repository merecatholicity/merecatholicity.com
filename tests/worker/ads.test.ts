/* Lérins Press native ads & catalogue sync (2026-12-10; routes/ads.ts,
 * Domain.Ads) — RUN against real SQLite via tests/_support/worker.ts.
 *
 * Covers:
 *  1. Cold sync from rss.xml + /schedule/ (+ catalogue JSON enrichment),
 *     strictly filtering out unpublished titles present in catalogue/schedule
 *     but absent from rss.xml, attaching schedule ranks, and persisting in
 *     app_settings.ads_catalog_cache (plus fallback without catalogue JSON and
 *     ads_enabled=0 hiding items).
 *  2. Stale-while-revalidate when ads_refresh_mins elapses, picking up newly
 *     released books from rss.xml automatically.
 *  3. Same-origin cover proxy GET /api/comments/ads/cover (?slug= and
 *     ?kind=card with fallback), 404ing unknown/unreleased/traversal slugs
 *     without making arbitrary upstream requests.
 *  4. Admin-gated POST /api/comments/admin/ads/refresh (refuses non-admins
 *     and weak keys, returns 502 on upstream failure, reports count &
 *     topTierCount).
 *  5. POST /api/comments/admin/settings clamping & persistence for all 18
 *     ads_* keys and omitting ads_catalog_cache from /admin/settings. */
import { test, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadWorker,
  makeEnv,
  freshDb,
  identity,
  weakIdentity,
  call,
  netSpy,
  resetCaches,
} from '../_support/worker.ts';
import type { Worker, Row } from '../_support/worker.ts';
import { resetAdsCache } from '../../comments-worker/src/routes/ads.ts';

/* Valid 1x1 PNG & minimal WebP/JPEG signatures that pass sniffImage. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x80, 0x00, 0x80, 0x03,
  0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9,
]);

let worker: Worker;
let member: { key: string; hash: string };
let admin: { key: string; hash: string };
let weakAdm: { key: string; hash: string };
let net: ReturnType<typeof netSpy> | null = null;

before(async () => {
  ({ worker } = await loadWorker());
  [member, admin] = await Promise.all(['ads-member', 'ads-admin'].map(identity));
  weakAdm = await weakIdentity('ads-weak-admin');
});

beforeEach(() => {
  resetCaches();
  resetAdsCache();
});

afterEach(() => {
  if (net) {
    net.restore();
    net = null;
  }
});

function buildRss(items: { slug: string; title: string; author?: string; desc?: string; pubDate?: string; cover?: string }[]) {
  const xmlItems = items.map((it) => `
    <item>
      <title>${it.title}</title>
      <link>https://press.merecatholicity.com/titles/${it.slug}/</link>
      ${it.author ? `<dc:creator>${it.author}</dc:creator>` : ''}
      <description>${it.desc || 'A classic volume.'}</description>
      <pubDate>${it.pubDate || 'Wed, 02 Dec 2026 00:00:00 GMT'}</pubDate>
      <enclosure url="https://press.merecatholicity.com/covers/${it.cover || it.slug}.jpg" type="image/jpeg" />
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>${xmlItems}</channel></rss>`;
}

test('GET /api/comments/ads cold-syncs rss.xml + /schedule/, excludes unpublished titles, and caches in app_settings', async () => {
  const db = freshDb();
  const env = makeEnv({ db });

  const rss = buildRss([
    {
      slug: 'newman-development',
      title: 'An Essay on the Development of Christian Doctrine',
      author: 'John Henry Newman',
      desc: 'Doctrinal development.',
    },
    {
      slug: 'the-federalist',
      title: 'The Federalist Papers',
      author: 'Alexander Hamilton, James Madison &amp; John Jay',
      desc: 'American constitutional essays.',
    },
  ]);

  const scheduleHtml = `<!doctype html><html><body>
    <p>Revised December 9, 2026</p>
    <article class="prose schedule" data-catalogue="/assets/catalogue-1234abcd.json">
      <a href="/titles/newman-development/">Development</a>
      <a href="/titles/coming-soon-unpublished/">Coming Soon</a>
      <a href="/titles/the-federalist/">Federalist</a>
    </article>
  </body></html>`;

  const catalogueJson = JSON.stringify({
    press: {
      collections: {
        'lerins-newman': { name: 'Lérins Newman' },
        'lerins-america': { name: 'Lérins America' },
        'lerins-classics': { name: 'Lérins Classics' },
      },
    },
    titles: [
      {
        slug: 'newman-development',
        title: 'An Essay on the Development of Christian Doctrine',
        author: 'John Henry Newman',
        collection: { slug: 'lerins-newman', no: 6 },
        cover: 'newman-development',
        released: '2026-12-02',
        card: '/cards/newman-development-deadbeef.jpg',
      },
      {
        slug: 'coming-soon-unpublished',
        title: 'Unpublished Coming Soon Book',
        author: 'Future Author',
        collection: { slug: 'lerins-classics', no: 99 },
        cover: 'coming-soon-unpublished',
        released: '',
      },
      {
        slug: 'the-federalist',
        title: 'The Federalist',
        author: 'Hamilton, Madison, Jay',
        collection: { slug: 'lerins-america', no: 1 },
        cover: 'the-federalist',
        released: '2026-12-02',
      },
    ],
    schedule: {
      revised: '2026-12-09',
      weeks: [
        { hardcover: 'newman-development', paper: 'coming-soon-unpublished' },
        { hardcover: 'the-federalist', paper: 'another-unreleased-book' },
      ],
    },
  });

  net = netSpy((url) => {
    if (url === 'https://press.merecatholicity.com/rss.xml') {
      return new Response(rss, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
    }
    if (url === 'https://press.merecatholicity.com/schedule/') {
      return new Response(scheduleHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    if (url === 'https://press.merecatholicity.com/assets/catalogue-1234abcd.json') {
      return new Response(catalogueJson, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error('unexpected url: ' + url);
  });

  const res = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  assert.deepEqual(res.json.settings, {
    enabled: true,
    railOn: true,
    homeOn: true,
    feedOn: true,
    forumIndexOn: true,
    forumCatOn: true,
    topicOn: true,
    searchOn: true,
    libraryIndexOn: true,
    libraryOn: true,
    articlesOn: true,
    journalIndexOn: false,
    journalArticleOn: false,
    feedEvery: 7,
    topicEvery: 8,
    topSchedulePct: 30,
    topWeightPct: 50,
    refreshMins: 60,
  });
  assert.equal(res.json.revised, '2026-12-09');
  assert.equal(res.json.totalScheduled, 4);
  assert.equal(res.json.items.length, 2, 'only the 2 RSS-released titles are included; coming-soon titles are excluded');

  const dev = res.json.items.find((i: Row) => i.slug === 'newman-development');
  const fed = res.json.items.find((i: Row) => i.slug === 'the-federalist');
  assert.equal(dev.scheduleRank, 0);
  assert.equal(dev.collection, 'lerins-newman');
  assert.equal(dev.collectionName, 'Lérins Newman');
  assert.equal(dev.seriesNo, 6);
  assert.equal(dev.hasCard, true);
  assert.equal(fed.scheduleRank, 2);
  assert.equal(fed.collection, 'lerins-america');
  assert.equal(fed.collectionName, 'Lérins America');
  assert.equal(fed.hasCard, false);

  /* Persisted in app_settings.ads_catalog_cache */
  const row = db.prepare("SELECT v, updated_by FROM app_settings WHERE k = 'ads_catalog_cache'").get() as Row;
  assert.ok(row && row.v);
  assert.equal(row.updated_by, 'ads-sync');
  const stored = JSON.parse(row.v);
  assert.equal(stored.items.length, 2);
  assert.equal(stored.items[0].card, '/cards/newman-development-deadbeef.jpg');

  /* Second call within memory TTL hits zero upstream fetches */
  const callsBefore = net.calls.length;
  const cached = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(cached.status, 200);
  assert.equal(net.calls.length, callsBefore);

  /* ads_enabled = '0' returns items: [] while preserving settings */
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('ads_enabled', '0', 1, 'test')").run();
  resetCaches();
  const disabled = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(disabled.status, 200);
  assert.equal(disabled.json.settings.enabled, false);
  assert.deepEqual(disabled.json.items, []);
  db.close();
});

test('GET /api/comments/ads degrades gracefully when catalogue JSON fails and refreshes stale cache via SWR', async () => {
  const db = freshDb();
  const env = makeEnv({ db });
  const now = Math.floor(Date.now() / 1000);

  /* Seed an old cached snapshot older than ads_refresh_mins (60m = 3600s) */
  const oldSnap = {
    totalScheduled: 1,
    revised: '2026-12-01',
    fetchedAt: now - 7200,
    items: [
      {
        slug: 'newman-development',
        title: 'An Essay on the Development of Christian Doctrine',
        author: 'John Henry Newman',
        collection: 'lerins-newman',
        collectionName: 'Lérins Newman',
        seriesNo: 6,
        description: 'Old blurb',
        url: 'https://press.merecatholicity.com/titles/newman-development/',
        cover: 'newman-development',
        released: '2026-12-01',
        scheduleRank: 0,
        card: '',
      },
    ],
  };
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('ads_catalog_cache', ?, ?, 'ads-sync')")
    .run(JSON.stringify(oldSnap), now - 7200);

  const updatedRss = buildRss([
    {
      slug: 'newman-development',
      title: 'An Essay on the Development of Christian Doctrine',
      author: 'John Henry Newman',
    },
    {
      slug: 'the-commonitory',
      title: 'The Commonitory',
      author: 'St. Vincent of Lérins',
      desc: 'Lérins Fathers edition.',
    },
  ]);
  const scheduleNoCat = `<!doctype html><html><body>
    <p>Revised December 10, 2026</p>
    <article class="prose schedule" data-catalogue="/assets/catalogue-9999ffff.json">
      <a href="/titles/the-commonitory/">Commonitory</a>
      <a href="/titles/newman-development/">Development</a>
    </article>
  </body></html>`;

  net = netSpy((url) => {
    if (url === 'https://press.merecatholicity.com/rss.xml') {
      return new Response(updatedRss, { status: 200 });
    }
    if (url === 'https://press.merecatholicity.com/schedule/') {
      return new Response(scheduleNoCat, { status: 200 });
    }
    if (url.startsWith('https://press.merecatholicity.com/assets/catalogue-')) {
      return new Response('nope', { status: 500 });
    }
    throw new Error('unexpected url: ' + url);
  });

  /* First request serves cached 1 item immediately and triggers waitUntil SWR */
  const first = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(first.status, 200);
  assert.equal(first.json.items.length, 1);
  await first.ctx.settle();

  /* Subsequent request sees the refreshed 2-item catalogue without manual edits */
  const second = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(second.status, 200);
  assert.equal(second.json.revised, '2026-12-10');
  assert.equal(second.json.items.length, 2);
  const comm = second.json.items.find((i: Row) => i.slug === 'the-commonitory');
  assert.equal(comm.collection, 'lerins-fathers');
  assert.equal(comm.collectionName, 'Lérins Fathers');
  assert.equal(comm.scheduleRank, 0);
  db.close();
});

test('GET /api/comments/ads/cover serves released covers & cards and 404s unknown/traversal slugs', async () => {
  const db = freshDb();
  const env = makeEnv({ db });
  const now = Math.floor(Date.now() / 1000);
  const snap = {
    totalScheduled: 2,
    revised: '2026-12-09',
    fetchedAt: now,
    items: [
      {
        slug: 'newman-development',
        title: 'Development',
        author: 'Newman',
        collection: 'lerins-newman',
        collectionName: 'Lérins Newman',
        seriesNo: 6,
        description: 'Desc',
        url: 'https://press.merecatholicity.com/titles/newman-development/',
        cover: 'newman-development',
        released: '2026-12-02',
        scheduleRank: 0,
        card: '/cards/newman-development-abc123.jpg',
      },
      {
        slug: 'the-commonitory',
        title: 'Commonitory',
        author: 'Vincent',
        collection: 'lerins-fathers',
        collectionName: 'Lérins Fathers',
        seriesNo: 1,
        description: 'Desc',
        url: 'https://press.merecatholicity.com/titles/the-commonitory/',
        cover: 'the-commonitory',
        released: '2026-12-02',
        scheduleRank: 1,
        card: '',
      },
    ],
  };
  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('ads_catalog_cache', ?, ?, 'ads-sync')")
    .run(JSON.stringify(snap), now);

  net = netSpy((url) => {
    if (url === 'https://press.merecatholicity.com/covers/newman-development-360.webp') {
      return new Response(PNG, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    if (url === 'https://press.merecatholicity.com/cards/newman-development-abc123.jpg') {
      return new Response(JPEG, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    if (url === 'https://press.merecatholicity.com/covers/the-commonitory-360.webp') {
      return new Response('missing', { status: 404 });
    }
    if (url === 'https://press.merecatholicity.com/covers/the-commonitory.jpg') {
      return new Response(JPEG, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    throw new Error('unexpected url: ' + url);
  });

  /* Invalid & path-traversal slugs must 404 with zero upstream fetches */
  for (const bad of ['', '../etc/passwd', 'newman/../../secret', 'has space', 'coming-soon-unreleased']) {
    const r = await call(worker, env, 'GET', '/api/comments/ads/cover?slug=' + encodeURIComponent(bad));
    assert.equal(r.status, 404, 'bad or unreleased slug must 404: ' + bad);
  }
  assert.equal(net.calls.length, 0, 'no upstream fetch for bad or unreleased slugs');

  /* Released cover */
  const cov = await call(worker, env, 'GET', '/api/comments/ads/cover?slug=newman-development');
  assert.equal(cov.status, 200);
  assert.equal(cov.res.headers.get('Content-Type'), 'image/png');
  assert.equal(cov.res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(cov.res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');

  /* Card variant (?kind=card) */
  const card = await call(worker, env, 'GET', '/api/comments/ads/cover?slug=newman-development&kind=card');
  assert.equal(card.status, 200);
  assert.equal(card.res.headers.get('Content-Type'), 'image/jpeg');

  /* WebP 404 falls back to .jpg cover (and card="" falls back to cover) */
  const fb = await call(worker, env, 'GET', '/api/comments/ads/cover?slug=the-commonitory&kind=card');
  assert.equal(fb.status, 200);
  assert.equal(fb.res.headers.get('Content-Type'), 'image/jpeg');
  db.close();
});

test('POST /api/comments/admin/ads/refresh gates non-admins and weak keys, handles 502, and reports topTierCount', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { ADMIN_HASHES: `${admin.hash},${weakAdm.hash}` } });

  const anon = await call(worker, env, 'POST', '/api/comments/admin/ads/refresh', {});
  assert.equal(anon.status, 403);
  assert.equal(anon.json.error, 'No.');

  const nonAdm = await call(worker, env, 'POST', '/api/comments/admin/ads/refresh', { key: member.key });
  assert.equal(nonAdm.status, 403);
  assert.equal(nonAdm.json.error, 'No.');

  const weak = await call(worker, env, 'POST', '/api/comments/admin/ads/refresh', { key: weakAdm.key });
  assert.equal(weak.status, 400);
  assert.equal(weak.json.weak_key, true);

  /* Upstream failure -> 502 */
  net = netSpy(() => new Response('down', { status: 503 }));
  const fail = await call(worker, env, 'POST', '/api/comments/admin/ads/refresh', { key: admin.key });
  assert.equal(fail.status, 502);
  assert.equal(fail.json.ok, false);
  net.restore();

  /* Live sync success with 4 scheduled books and topSchedulePct = 30 -> ceil(4*30/100) = 2 top-tier slots (ranks 0, 1) */
  const rss = buildRss([
    { slug: 'book-a', title: 'Book A', author: 'Author A' },
    { slug: 'book-b', title: 'Book B', author: 'Author B' },
    { slug: 'book-c', title: 'Book C', author: 'Author C' },
  ]);
  const sched = `<!doctype html><html><body><article class="prose schedule">
    <a href="/titles/book-a/">A</a>
    <a href="/titles/book-b/">B</a>
    <a href="/titles/book-c/">C</a>
    <a href="/titles/book-d-unreleased/">D</a>
  </article></body></html>`;
  net = netSpy((url) => {
    if (url === 'https://press.merecatholicity.com/rss.xml') return new Response(rss, { status: 200 });
    if (url === 'https://press.merecatholicity.com/schedule/') return new Response(sched, { status: 200 });
    throw new Error('unexpected url: ' + url);
  });

  const ok = await call(worker, env, 'POST', '/api/comments/admin/ads/refresh', { key: admin.key });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.count, 3);
  assert.equal(ok.json.totalScheduled, 4);
  assert.equal(ok.json.topTierCount, 2);
  assert.equal(ok.json.items.length, 3);
  db.close();
});

test('POST /api/comments/admin/settings clamps & persists all 18 ads_* keys and omits ads_catalog_cache', async () => {
  const db = freshDb();
  const env = makeEnv({ db, vars: { ADMIN_HASHES: admin.hash } });

  db.prepare("INSERT INTO app_settings (k, v, updated_at, updated_by) VALUES ('ads_catalog_cache', '{\"items\":[]}', 1, 'ads-sync')").run();

  /* Initial defaults before any writes: 11 default-ON switches are '1', 2 Journal opt-in switches are '0'. */
  const init = await call(worker, env, 'POST', '/api/comments/admin/settings', { key: admin.key });
  assert.equal(init.status, 200);
  assert.equal(init.json.settings.ads_rail_on, '1');
  assert.equal(init.json.settings.ads_home_on, '1');
  assert.equal(init.json.settings.ads_forum_cat_on, '1');
  assert.equal(init.json.settings.ads_library_index_on, '1');
  assert.equal(init.json.settings.ads_journal_index_on, '0');
  assert.equal(init.json.settings.ads_journal_article_on, '0');

  const res = await call(worker, env, 'POST', '/api/comments/admin/settings', {
    key: admin.key,
    set: {
      ads_enabled: 'false',
      ads_rail_on: '',              // default-ON polarity: empty keeps '1'
      ads_home_on: '0',             // default-ON polarity: '0' -> '0'
      ads_feed_on: '0',
      ads_forum_index_on: '1',
      ads_forum_cat_on: 'false',    // default-ON polarity: 'false' -> '0'
      ads_topic_on: 'true',
      ads_search_on: '0',
      ads_library_index_on: 'yes',  // default-ON polarity: non-'0'/'false' -> '1'
      ads_library_on: '1',
      ads_articles_on: 'false',
      ads_journal_index_on: '1',    // opt-in polarity: '1' -> '1'
      ads_journal_article_on: '',   // opt-in polarity: empty -> '0'
      ads_feed_every: '1',          // below min 3 -> 3
      ads_topic_every: '999',       // above max 40 -> 40
      ads_top_schedule_pct: '0',    // 0 -> default 30
      ads_top_weight_pct: 'bad',    // NaN -> default 50
      ads_refresh_mins: '99999',    // above max 1440 -> 1440
    },
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
  const s = res.json.settings;
  assert.equal(s.ads_enabled, '0');
  assert.equal(s.ads_rail_on, '1');
  assert.equal(s.ads_home_on, '0');
  assert.equal(s.ads_feed_on, '0');
  assert.equal(s.ads_forum_index_on, '1');
  assert.equal(s.ads_forum_cat_on, '0');
  assert.equal(s.ads_topic_on, '1');
  assert.equal(s.ads_search_on, '0');
  assert.equal(s.ads_library_index_on, '1');
  assert.equal(s.ads_library_on, '1');
  assert.equal(s.ads_articles_on, '0');
  assert.equal(s.ads_journal_index_on, '1');
  assert.equal(s.ads_journal_article_on, '0');
  assert.equal(s.ads_feed_every, '3');
  assert.equal(s.ads_topic_every, '40');
  assert.equal(s.ads_top_schedule_pct, '30');
  assert.equal(s.ads_top_weight_pct, '50');
  assert.equal(s.ads_refresh_mins, '1440');
  assert.equal('ads_catalog_cache' in s, false, 'ads_catalog_cache must never appear in /admin/settings');

  /* Flip polarities to verify both default-ON disable and opt-in enable/disable on every new switch. */
  const flip = await call(worker, env, 'POST', '/api/comments/admin/settings', {
    key: admin.key,
    set: {
      ads_rail_on: 'false',
      ads_home_on: 'true',
      ads_forum_cat_on: '1',
      ads_library_index_on: '0',
      ads_journal_index_on: 'other',
      ads_journal_article_on: 'true',
    },
  });
  assert.equal(flip.status, 200);
  assert.equal(flip.json.settings.ads_rail_on, '0');
  assert.equal(flip.json.settings.ads_home_on, '1');
  assert.equal(flip.json.settings.ads_forum_cat_on, '1');
  assert.equal(flip.json.settings.ads_library_index_on, '0');
  assert.equal(flip.json.settings.ads_journal_index_on, '0');
  assert.equal(flip.json.settings.ads_journal_article_on, '1');
  db.close();
});

test('PRESS service binding handles /api/comments/ads and /api/comments/ads/cover (including 308 redirect) with zero global fetches', async () => {
  const db = freshDb();
  const env = makeEnv({ db });
  const pressCalls: string[] = [];

  const rss = buildRss([
    {
      slug: 'the-city-of-god',
      title: 'The City of God',
      author: 'St. Augustine',
      desc: 'Two cities.',
    },
  ]);
  const scheduleHtml = `<!doctype html><html><body>
    <p>Revised December 10, 2026</p>
    <article class="prose schedule">
      <a href="/titles/the-city-of-god/">The City of God</a>
    </article>
  </body></html>`;

  net = netSpy(() => {
    throw new Error('global fetch must not be called when env.PRESS is bound');
  });

  env.PRESS = {
    fetch: async (input: RequestInfo | URL) => {
      const reqUrl = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
      pressCalls.push(reqUrl);
      if (reqUrl === 'https://press.merecatholicity.com/rss.xml') {
        return new Response(rss, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
      }
      if (reqUrl === 'https://press.merecatholicity.com/schedule/') {
        return new Response(null, { status: 308, headers: { Location: '/schedule/index.html' } });
      }
      if (reqUrl === 'https://press.merecatholicity.com/schedule/index.html') {
        return new Response(scheduleHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (reqUrl === 'https://press.merecatholicity.com/covers/the-city-of-god-360.webp') {
        return new Response(null, { status: 308, headers: { Location: 'https://press.merecatholicity.com/covers/the-city-of-god.jpg' } });
      }
      if (reqUrl === 'https://press.merecatholicity.com/covers/the-city-of-god.jpg') {
        return new Response(JPEG, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      }
      return new Response('not found', { status: 404 });
    },
  };

  const adsRes = await call(worker, env, 'GET', '/api/comments/ads');
  assert.equal(adsRes.status, 200, adsRes.text);
  assert.equal(adsRes.json.items.length, 1);
  assert.equal(adsRes.json.items[0].slug, 'the-city-of-god');
  assert.equal(net.calls.length, 0, 'zero global fetch calls for /api/comments/ads');
  assert.ok(pressCalls.includes('https://press.merecatholicity.com/rss.xml'));
  assert.ok(pressCalls.includes('https://press.merecatholicity.com/schedule/'));
  assert.ok(pressCalls.includes('https://press.merecatholicity.com/schedule/index.html'));

  const coverRes = await call(worker, env, 'GET', '/api/comments/ads/cover?slug=the-city-of-god');
  assert.equal(coverRes.status, 200);
  assert.equal(coverRes.res.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(net.calls.length, 0, 'zero global fetch calls for /api/comments/ads/cover');
  assert.ok(pressCalls.includes('https://press.merecatholicity.com/covers/the-city-of-god-360.webp'));
  assert.ok(pressCalls.includes('https://press.merecatholicity.com/covers/the-city-of-god.jpg'));
  db.close();
});
