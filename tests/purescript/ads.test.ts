/* PureScript unit tests for Domain.Ads — clamps, bucket classification,
   politics/religious/classics fallback chains, top-30%-of-schedule = 50%
   impression weighting, direct released-work preference, unpublished-work
   fallback, and admin back-room exclusion. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Ads from '../../purescript/output/Domain.Ads/index.js';
import * as Maybe from '../../purescript/output/Data.Maybe/index.js';

function fromMaybe<T>(m: unknown): T | null {
  return m instanceof Maybe.Just ? (m as { value0: T }).value0 : null;
}

function mkItem(overrides: Partial<{
  slug: string;
  title: string;
  author: string;
  collection: string;
  collectionName: string;
  seriesNo: number;
  description: string;
  url: string;
  cover: string;
  released: string;
  scheduleRank: number;
}>) {
  const slug = overrides.slug || 'newman-development';
  return {
    slug,
    title: overrides.title || 'An Essay on the Development of Christian Doctrine',
    author: overrides.author ?? 'John Henry Newman',
    collection: overrides.collection ?? 'lerins-newman',
    collectionName: overrides.collectionName ?? 'Lérins Newman',
    seriesNo: overrides.seriesNo ?? 1,
    description: overrides.description ?? 'Christian doctrine and patristic theology.',
    url: overrides.url ?? `https://press.merecatholicity.com/titles/${slug}/`,
    cover: overrides.cover ?? slug,
    released: overrides.released ?? '2026-12-01',
    scheduleRank: overrides.scheduleRank ?? 4,
  };
}

test('clamps hold frequency, schedule window, weight share, and refresh interval within safe bounds', () => {
  assert.equal(Ads.clampFeedEvery(1), 3);
  assert.equal(Ads.clampFeedEvery(7), 7);
  assert.equal(Ads.clampFeedEvery(99), 30);

  assert.equal(Ads.clampTopicEvery(2), 4);
  assert.equal(Ads.clampTopicEvery(8), 8);
  assert.equal(Ads.clampTopicEvery(100), 40);

  assert.equal(Ads.clampTopSchedulePct(0), 5);
  assert.equal(Ads.clampTopSchedulePct(30), 30);
  assert.equal(Ads.clampTopSchedulePct(150), 100);

  assert.equal(Ads.clampTopWeightPct(1), 10);
  assert.equal(Ads.clampTopWeightPct(50), 50);
  assert.equal(Ads.clampTopWeightPct(99), 95);

  assert.equal(Ads.clampRefreshMins(1), 10);
  assert.equal(Ads.clampRefreshMins(60), 60);
  assert.equal(Ads.clampRefreshMins(5000), 1440);

  assert.equal(Ads.switchFrom('1'), true);
  assert.equal(Ads.switchFrom(''), true);
  assert.equal(Ads.switchFrom('0'), false);
  assert.equal(Ads.switchFrom('false'), false);

  assert.equal(Ads.optInSwitchFrom('1'), true);
  assert.equal(Ads.optInSwitchFrom('true'), true);
  assert.equal(Ads.optInSwitchFrom('TRUE'), true);
  assert.equal(Ads.optInSwitchFrom(''), false);
  assert.equal(Ads.optInSwitchFrom('0'), false);
  assert.equal(Ads.optInSwitchFrom('false'), false);
});

test('defaults, surfaceEnabled, and journal context classification respect per-surface and opt-in polarities', () => {
  const defaultOnKeys = [
    'enabled',
    'railOn',
    'homeOn',
    'feedOn',
    'forumIndexOn',
    'forumCatOn',
    'topicOn',
    'searchOn',
    'libraryIndexOn',
    'libraryOn',
    'articlesOn',
  ] as const;
  for (const k of defaultOnKeys) {
    assert.equal(Ads.defaults[k], true, `expected Ads.defaults.${k} === true`);
  }
  assert.equal(Ads.defaults.journalIndexOn, false);
  assert.equal(Ads.defaults.journalArticleOn, false);

  const surfaces: Array<[string, keyof typeof Ads.defaults]> = [
    ['rail', 'railOn'],
    ['home', 'homeOn'],
    ['feed', 'feedOn'],
    ['forum_index', 'forumIndexOn'],
    ['forum_cat', 'forumCatOn'],
    ['topic', 'topicOn'],
    ['search', 'searchOn'],
    ['library_index', 'libraryIndexOn'],
    ['library', 'libraryOn'],
    ['articles', 'articlesOn'],
    ['journal_index', 'journalIndexOn'],
    ['journal_article', 'journalArticleOn'],
  ];

  const allOn = { ...Ads.defaults, journalIndexOn: true, journalArticleOn: true };
  for (const [surf, key] of surfaces) {
    assert.equal(Ads.surfaceEnabled(allOn)(surf), true, `expected ${surf} enabled when ${key} is true`);
    assert.equal(
      Ads.surfaceEnabled({ ...allOn, [key]: false })(surf),
      false,
      `expected ${surf} disabled when ${key} is false`,
    );
    assert.equal(
      Ads.surfaceEnabled({ ...allOn, enabled: false })(surf),
      false,
      `expected ${surf} disabled when master enabled is false`,
    );
  }
  assert.equal(Ads.surfaceEnabled(allOn)('unknown_surface'), false);
  assert.equal(Ads.surfaceEnabled(allOn)(''), false);
  assert.equal(Ads.surfaceEnabled(Ads.defaults)('journal_index'), false);
  assert.equal(Ads.surfaceEnabled(Ads.defaults)('journal_article'), false);
});

test('collections map cleanly to politics, classics, and religious buckets with exact fallback chains', () => {
  assert.equal(Ads.bucketForCollection('lerins-america'), 'politics');
  assert.equal(Ads.bucketForCollection('lerins-classics'), 'classics');
  assert.equal(Ads.bucketForCollection('lerins-chesterton'), 'classics');
  assert.equal(Ads.bucketForCollection('lerins-macdonald'), 'classics');
  assert.equal(Ads.bucketForCollection('lerins-schoolhouse'), 'classics');
  assert.equal(Ads.bucketForCollection('lerins-hidden-books'), 'classics');
  assert.equal(Ads.bucketForCollection('lerins-newman'), 'religious');
  assert.equal(Ads.bucketForCollection('lerins-fathers'), 'religious');
  assert.equal(Ads.bucketForCollection('lerins-devotions'), 'religious');
  assert.equal(Ads.bucketForCollection('lerins-reformation'), 'religious');
  assert.equal(Ads.bucketForCollection('miscellaneous'), 'religious');

  assert.deepEqual(Ads.fallbackChain('politics'), ['politics', 'classics', 'religious']);
  assert.deepEqual(Ads.fallbackChain('religious'), ['religious', 'classics', 'politics']);
  assert.deepEqual(Ads.fallbackChain('classics'), ['classics', 'religious', 'politics']);
});

test('politics discussion picks American title when released, otherwise falls back to Classics then Religious', () => {
  const religious = mkItem({ slug: 'the-commonitory', title: 'The Commonitory', author: 'Vincent of Lérins', collection: 'lerins-fathers', scheduleRank: 1 });
  const classic = mkItem({ slug: 'heretics-and-orthodoxy', title: 'Heretics and Orthodoxy', author: 'G. K. Chesterton', collection: 'lerins-chesterton', scheduleRank: 5 });
  const american = mkItem({ slug: 'the-federalist-papers', title: 'The Federalist Papers', author: 'Hamilton, Madison, Jay', collection: 'lerins-america', scheduleRank: 20 });

  const polCtx = {
    surface: 'feed',
    page: 'feed.html',
    shelf: '',
    cat: '',
    text: 'Congress, the Senate, and the American Constitution in this presidential election',
  };
  assert.equal(Ads.classifyContext(polCtx), 'politics');

  // 1. With an American title released, politics picks the American title.
  const pick1 = fromMaybe<{ item: { slug: string }; bucket: string }>(
    Ads.pickAd(Ads.defaults)(244)([religious, classic, american])([])(42)(polCtx),
  );
  assert.ok(pick1);
  assert.equal(pick1.bucket, 'politics');
  assert.equal(pick1.item.slug, 'the-federalist-papers');

  // 2. With no American title released yet (today's catalogue), politics falls back to Classics.
  const pick2 = fromMaybe<{ item: { slug: string }; bucket: string }>(
    Ads.pickAd(Ads.defaults)(244)([religious, classic])([])(42)(polCtx),
  );
  assert.ok(pick2);
  assert.equal(pick2.bucket, 'classics');
  assert.equal(pick2.item.slug, 'heretics-and-orthodoxy');

  // 3. With neither American nor Classics released, politics falls back to Religious.
  const pick3 = fromMaybe<{ item: { slug: string }; bucket: string }>(
    Ads.pickAd(Ads.defaults)(244)([religious])([])(42)(polCtx),
  );
  assert.ok(pick3);
  assert.equal(pick3.bucket, 'religious');
  assert.equal(pick3.item.slug, 'the-commonitory');
});

test('first 30% of the release schedule receives 50% of total selection weight across tiers', () => {
  // 100 total scheduled books => top 30% is ranks 0..29.
  const topA = mkItem({ slug: 'newman-apologia', title: 'Apologia', scheduleRank: 2 });
  const topB = mkItem({ slug: 'newman-idea', title: 'Idea', scheduleRank: 15 });
  const laterA = mkItem({ slug: 'newman-parochial1', title: 'Sermons 1', scheduleRank: 40 });
  const laterB = mkItem({ slug: 'newman-parochial2', title: 'Sermons 2', scheduleRank: 55 });
  const laterC = mkItem({ slug: 'newman-parochial3', title: 'Sermons 3', scheduleRank: 75 });
  const laterD = mkItem({ slug: 'newman-parochial4', title: 'Sermons 4', scheduleRank: 90 });

  const ctx = { surface: 'articles', page: 'credo.html', shelf: '', cat: '', text: 'Catholic doctrine' };
  const weighted = Ads.weightPool(Ads.defaults)(100)(ctx)([topA, topB, laterA, laterB, laterC, laterD]) as Array<{
    item: { slug: string };
    weight: number;
    topTier: boolean;
  }>;

  const topSum = weighted.filter((w) => w.topTier).reduce((s, w) => s + w.weight, 0);
  const restSum = weighted.filter((w) => !w.topTier).reduce((s, w) => s + w.weight, 0);
  assert.ok(Math.abs(topSum - 50) < 1e-6, `expected top 30% tier sum = 50, got ${topSum}`);
  assert.ok(Math.abs(restSum - 50) < 1e-6, `expected remaining 70% tier sum = 50, got ${restSum}`);

  // Customizing the admin knobs (e.g. top 20% gets 65% weight) adjusts proportionally.
  const custom = { ...Ads.defaults, topSchedulePct: 20, topWeightPct: 65 };
  const weightedCustom = Ads.weightPool(custom)(100)(ctx)([topA, topB, laterA, laterB, laterC, laterD]) as Array<{
    weight: number;
    topTier: boolean;
  }>;
  const customTopSum = weightedCustom.filter((w) => w.topTier).reduce((s, w) => s + w.weight, 0);
  assert.ok(Math.abs(customTopSum - 65) < 1e-6, `expected custom top tier sum = 65, got ${customTopSum}`);
});

test('Library work prefers its own released edition and never advertises an unpublished work', () => {
  const confessions = mkItem({
    slug: 'the-confessions-of-st-augustine',
    title: 'The Confessions of St. Augustine',
    author: 'St. Augustine',
    collection: 'lerins-devotions',
    scheduleRank: 3,
  });
  const imitation = mkItem({
    slug: 'the-imitation-of-christ',
    title: 'The Imitation of Christ',
    author: 'Thomas à Kempis',
    collection: 'lerins-devotions',
    scheduleRank: 4,
  });

  // confessions.html maps to the-confessions-of-st-augustine, which IS in the released list.
  const ownPick = fromMaybe<{ item: { slug: string }; ownWork: boolean }>(
    Ads.pickAd(Ads.defaults)(244)([imitation, confessions])([])(7)({
      surface: 'library',
      page: 'confessions.html',
      shelf: 'fathers',
      cat: '',
      text: 'The Confessions of St. Augustine',
    }),
  );
  assert.ok(ownPick);
  assert.equal(ownPick.ownWork, true);
  assert.equal(ownPick.item.slug, 'the-confessions-of-st-augustine');

  // cityofgod.html maps to the-city-of-god, which is NOT in the released list:
  // it falls back to released books (with Augustine author affinity!), never emitting the-city-of-god.
  const fallbackPick = fromMaybe<{ item: { slug: string }; ownWork: boolean }>(
    Ads.pickAd(Ads.defaults)(244)([imitation, confessions])([])(7)({
      surface: 'library',
      page: 'cityofgod.html',
      shelf: 'fathers',
      cat: '',
      text: 'The City of God',
    }),
  );
  assert.ok(fallbackPick);
  assert.equal(fallbackPick.ownWork, false);
  assert.notEqual(fallbackPick.item.slug, 'the-city-of-god');
});

test('admin back room and disabled surface switches never emit ads', () => {
  const item = mkItem({});
  assert.equal(
    fromMaybe(Ads.pickAd(Ads.defaults)(244)([item])([])(1)({
      surface: 'topic',
      page: 'community.html',
      shelf: '',
      cat: 'adminsonly',
      text: 'Theology',
    })),
    null,
  );
  assert.equal(
    fromMaybe(Ads.pickAd({ ...Ads.defaults, feedOn: false })(244)([item])([])(1)({
      surface: 'feed',
      page: 'feed.html',
      shelf: '',
      cat: '',
      text: 'Theology',
    })),
    null,
  );
  assert.equal(
    fromMaybe(Ads.pickAd({ ...Ads.defaults, enabled: false })(244)([item])([])(1)({
      surface: 'library',
      page: 'confessions.html',
      shelf: 'fathers',
      cat: '',
      text: 'Augustine',
    })),
    null,
  );
});

test('journal_index and journal_article classify like articles and opt in only when enabled', () => {
  const religious = mkItem({ slug: 'the-commonitory', title: 'The Commonitory', author: 'Vincent of Lérins', collection: 'lerins-fathers', scheduleRank: 1 });
  const american = mkItem({ slug: 'the-federalist-papers', title: 'The Federalist Papers', author: 'Hamilton, Madison, Jay', collection: 'lerins-america', scheduleRank: 2 });

  const jIndexRel = { surface: 'journal_index', page: 'journal.html', shelf: '', cat: '', text: 'Weekly reflection' };
  const jArticleRel = { surface: 'journal_article', page: 'journal.html?a=5', shelf: '', cat: '', text: 'Patristic commentary' };
  const jArticlePol = {
    surface: 'journal_article',
    page: 'journal.html?a=6',
    shelf: '',
    cat: '',
    text: 'Congress, Senate, and American Constitution in the presidential election',
  };

  assert.equal(Ads.classifyContext(jIndexRel), 'religious');
  assert.equal(Ads.classifyContext(jArticleRel), 'religious');
  assert.equal(Ads.classifyContext(jArticlePol), 'politics');

  // Defaults keep both Journal surfaces off (Nothing).
  assert.equal(fromMaybe(Ads.pickAd(Ads.defaults)(244)([religious, american])([])(7)(jIndexRel)), null);
  assert.equal(fromMaybe(Ads.pickAd(Ads.defaults)(244)([religious, american])([])(7)(jArticleRel)), null);

  // Enabling each individually emits an appropriate book for that surface alone.
  const idxPick = fromMaybe<{ item: { slug: string }; bucket: string }>(
    Ads.pickAd({ ...Ads.defaults, journalIndexOn: true })(244)([religious, american])([])(7)(jIndexRel),
  );
  assert.ok(idxPick);
  assert.equal(idxPick.bucket, 'religious');
  assert.equal(idxPick.item.slug, 'the-commonitory');
  assert.equal(
    fromMaybe(Ads.pickAd({ ...Ads.defaults, journalIndexOn: true })(244)([religious, american])([])(7)(jArticleRel)),
    null,
  );

  const artPick = fromMaybe<{ item: { slug: string }; bucket: string }>(
    Ads.pickAd({ ...Ads.defaults, journalArticleOn: true })(244)([religious, american])([])(7)(jArticlePol),
  );
  assert.ok(artPick);
  assert.equal(artPick.bucket, 'politics');
  assert.equal(artPick.item.slug, 'the-federalist-papers');
});
