/* Lérins Press titles in the form of their Amazon listing (owner, 2026-11-28): the points first, a
 * list, then short paragraphs, with a work's title in <i> as the listing sets it.
 *
 * What would break silently: any tag but <i> in the words reaching the page as markup (the words
 * are ours, but a stray <a> or <script> from a listing must stay text); the points drawn below the
 * paragraphs or not at all; the <i> tags leaking into the structured data a search engine reads. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nothing, type TemplateResult } from 'lit';
import { page, plainText, prose, jsonLd, setOf } from '../../press/src/views.ts';
import { isStudyEdition, saleLink, type Catalogue, type Press, type Schedule, type Title } from '../../press/src/types.ts';
import { applyRelease, normalizeAmazonUrl, validateCatalogue } from '../../press/src/validate.ts';

const isTemplate = (v: unknown): v is TemplateResult => typeof v === 'object' && v !== null && 'strings' in v;
const flat = (v: unknown): string => v === nothing || v == null || v === false ? ''
  : Array.isArray(v) ? v.map(flat).join('')
  : typeof v === 'object' && '_$litDirective$' in v && 'values' in v ? flat((v as { values: unknown[] }).values.at(-1))
  : typeof v === 'object' && '_$litDirective$' in v && 'values' in v ? flat((v as { values: unknown[] }).values.at(-1))
  : isTemplate(v) ? v.strings.reduce((out, s, i) => out + s + (i < v.values.length ? flat(v.values[i]) : ''), '')
  : typeof v === 'function' ? '' : String(v);

test('prose sets <i> as italic and leaves every other tag as text', () => {
  const parts = prose('In <i>Heretics</i>, <b>bold</b> and <script>x</script>.');
  const italic = parts.filter(isTemplate);
  assert.equal(italic.length, 1);
  assert.deepEqual(italic[0]!.strings, ['<i>', '</i>']);
  assert.deepEqual(italic[0]!.values, ['Heretics']);
  // the rest are plain strings, which lit renders as text, never markup
  assert.ok(parts.filter(p => !isTemplate(p)).every(p => typeof p === 'string'));
  assert.ok(parts.includes(', <b>bold</b> and <script>x</script>.'));
  assert.equal(plainText('In <i>Heretics</i> and <i>Orthodoxy</i>'), 'In Heretics and Orthodoxy');
});

const book: Title = { slug: 'h', title: 'Heretics', author: 'G. K. Chesterton', format: 'Paperback', listed: '2026-11-01',
  cover: 'h', lead: ['Two books.'], points: ['A new introduction', 'Explanatory notes on <i>Heretics</i>'],
  description: ['In <i>Heretics</i> he took on his day.', 'This book is No. 1 of Lérins Chesterton.'] };
const cat = { press: { collections: [], originals: { slug: 'miscellaneous', name: 'M', short: 'M', tagline: '', accent: '', about: [], parts: [] },
  recommended: [], featured: [], social: [], about: [''], name: 'P', tagline: '', url: 'https://example.org',
  parent: { name: '', url: 'https://example.org' }, motto: { latin: '', english: '', source: '' }, affiliate: { tag: '', thanks: [] } },
  titles: [book] } as unknown as Catalogue;

test('the title page draws the points as a list above the paragraphs, in the description', () => {
  const h = flat(page({ kind: 'title', title: book }, cat)).replace(/\s+/g, ' ');
  assert.match(h, /<div class="book-desc"><ul class="book-points"><li>A new introduction<\/li><li>Explanatory notes on <i>Heretics<\/i><\/li><\/ul><p>In <i>Heretics<\/i> he took on his day.<\/p><p>This book is No. 1/);
  const noPoints = flat(page({ kind: 'title', title: { ...book, points: undefined } }, cat));
  assert.ok(!noPoints.includes('book-points'));
});

test('a workbook\'s paperback button says Buy Workbook, on its own page and in the carousel (owner, 2026-12-20)', () => {
  const amazon = 'https://www.amazon.com/dp/B0HWZFWM5B';
  const draw = (t: Title, kind: 'title' | 'home') => flat(page(kind === 'title' ? { kind, title: t } : { kind },
    { ...cat, titles: [t], press: { ...cat.press, featured: [t.slug] } })).replace(/\s+/g, ' ');
  for (const kind of ['title', 'home'] as const) {
    const w = draw({ ...book, amazon, workbook: true }, kind);
    assert.ok(w.includes('Buy Workbook') && !w.includes('Paperback on Amazon'), kind);
    const p = draw({ ...book, amazon }, kind);
    assert.ok(p.includes('Paperback on Amazon') && !p.includes('Buy Workbook'), kind);
  }
});

const mainOf = (h: string): string => h.match(/<main\b[^>]*>[\s\S]*?<\/main>/)?.[0] ?? h;

test('a deferred title marked tbd shows TBD instead of Coming soon and cannot also be on sale (owner, 2026-12-21)', () => {
  const tbdBook: Title = { ...book, tbd: true };
  const tbdCat = { ...cat, titles: [tbdBook] } as unknown as Catalogue;
  const titleHtml = mainOf(flat(page({ kind: 'title', title: tbdBook }, tbdCat)).replace(/\s+/g, ' '));
  assert.match(titleHtml, /class="?soon tbd"?>TBD</);
  assert.ok(!titleHtml.includes('Coming soon'));
  const homeHtml = mainOf(flat(page({ kind: 'home' }, tbdCat)).replace(/\s+/g, ' '));
  assert.match(homeHtml, /class="?soon soon-small tbd"?>TBD</);
  assert.ok(!homeHtml.includes('Coming soon'));
  const badCat = { ...cat, titles: [{ ...book, tbd: true, amazon: 'https://www.amazon.com/dp/B0HWZFWM5B', released: '2026-12-21' }] } as unknown as Catalogue;
  assert.throws(() => validateCatalogue(badCat), /cannot be marked "tbd"/);
});

test('the structured data carries the description without its tags', () => {
  const d = JSON.stringify(jsonLd({ kind: 'title', title: book }, cat));
  assert.ok(d.includes('In Heretics he took on his day.'));
  assert.ok(!d.includes('<i>'));
});

test('standalone titles omit the multi-volume picker and BookSeries schema', () => {
  assert.deepEqual(setOf(book, cat), []);
  const h = flat(page({ kind: 'title', title: book }, cat));
  assert.ok(!h.includes('book-set'));
  assert.ok(!h.includes('book-series-set'));
  const ld = jsonLd({ kind: 'title', title: book }, cat) as { '@graph': Record<string, unknown>[] };
  const bookLd = ld['@graph'][1];
  assert.equal(bookLd.isPartOf, undefined);
  assert.equal(bookLd.position, undefined);
});

test('multi-volume set links every volume above the description and emits BookSeries JSON-LD', () => {
  const setRef = (no: number, volume: string, note = `Hook for ${volume}`) => ({
    slug: 'parochial-sermons',
    name: 'Parochial and Plain Sermons',
    no,
    volume,
    note,
  });
  const v2: Title = {
    ...book,
    slug: 'sermons-2',
    title: 'Parochial and Plain Sermons, Volume II',
    subtitle: 'Festivals of the Church',
    cover: 'sermons-2',
    amazon: 'https://amazon.example/dp/2',
    released: '2026-11-15',
    collection: { slug: 'lerins-newman', no: 2, part: 'sermons' },
    set: setRef(2, 'Volume 2', 'Festivals & Saints'),
  };
  const v3: Title = {
    ...book,
    slug: 'sermons-3',
    title: 'Parochial and Plain Sermons, Volume III',
    cover: 'sermons-3',
    collection: { slug: 'lerins-newman', no: 3, part: 'sermons' },
    set: setRef(3, 'Volume 3'),
  };
  const v1: Title = {
    ...book,
    slug: 'sermons-1',
    title: 'Parochial and Plain Sermons, Volume I',
    subtitle: 'Holiness Necessary for Future Blessedness',
    cover: 'sermons-1',
    collection: { slug: 'lerins-newman', no: 1, part: 'sermons' },
    set: setRef(1, 'Volume 1'),
  };
  const setCat = {
    ...cat,
    press: {
      ...cat.press,
      collections: [{
        slug: 'lerins-newman',
        name: 'Lérins Newman',
        short: 'Newman',
        tagline: '',
        accent: '',
        about: [],
        parts: [{ slug: 'sermons', name: 'Sermons' }],
      }],
    },
    // intentionally out of order to verify sorting by set.no
    titles: [v3, v1, v2],
  } as unknown as Catalogue;

  assert.deepEqual(setOf(v1, setCat).map(v => v.slug), ['sermons-1', 'sermons-2', 'sermons-3']);

  const h = flat(page({ kind: 'title', title: v1 }, setCat)).replace(/\s+/g, ' ');
  assert.match(h, /<p class="book-series"><a href="?\/collections\/newman\/"?>Lérins Newman · No\. 1<\/a><span> · Sermons<\/span><span> · <a class="book-series-set" href="#complete-set">Volume 1 of 3<\/a><\/span><\/p>/);

  const setIdx = h.indexOf('<section class="book-set" aria-labelledby="complete-set">');
  const descIdx = h.indexOf('<div class="book-desc">');
  assert.ok(setIdx > -1 && descIdx > setIdx, 'book-set must appear above book-desc');

  assert.ok(h.includes('<h2 class="book-set-title" id="complete-set">Complete 3-Volume Set · Parochial and Plain Sermons</h2>'));
  assert.ok(h.includes('<p class="book-set-status">Volume 1 of 3 · <span class="book-set-avail">1 available now</span></p>'));
  assert.match(h, /<ol class="?book-set-list"?>/);

  // Every volume has its link and lazy cover in 1..3 order
  const itemMatches = [...h.matchAll(/<a class="book-set-item" href="\/titles\/([^"]+)\/"/g)].map(m => m[1]);
  assert.deepEqual(itemMatches, ['sermons-1', 'sermons-2', 'sermons-3']);
  assert.match(h, /<a class="book-set-item" href="\/titles\/sermons-1\/" aria-current="?page"?>.*?<picture class="cover">.*?\/covers\/sermons-1-360\.webp.*?loading="?lazy"?.*?Volume 1 <span class="book-set-tag">· This volume<\/span>/);
  assert.match(h, /<a class="book-set-item" href="\/titles\/sermons-2\/"[^>]*>.*?\/covers\/sermons-2-360\.webp.*?loading="?lazy"?.*?Volume 2 <span class="book-set-live">· Available<\/span>.*?(?:Festivals &amp; Saints|Festivals & Saints)/);

  // Standalone collection-less multi-volume set still renders .book-series-set kicker
  const noColCat = { ...setCat, titles: [{ ...v1, collection: undefined }, { ...v2, collection: undefined }, { ...v3, collection: undefined }] } as unknown as Catalogue;
  const hNoCol = flat(page({ kind: 'title', title: noColCat.titles[0]! }, noColCat));
  assert.ok(hNoCol.includes('<p class="book-series"><a class="book-series-set" href="#complete-set">Parochial and Plain Sermons · Volume 1 of 3</a></p>'));

  // All volumes available header message
  const allOutCat = { ...setCat, titles: [v1, v2, v3].map(v => ({ ...v, amazon: 'https://amazon.example/dp/x' })) } as unknown as Catalogue;
  const hAllOut = flat(page({ kind: 'title', title: allOutCat.titles[0]! }, allOutCat));
  assert.ok(hAllOut.includes('<span class="book-set-avail">All 3 volumes available</span>'));

  // Schema.org BookSeries JSON-LD
  const ld = jsonLd({ kind: 'title', title: v2 }, setCat) as { '@graph': Record<string, unknown>[] };
  const bookLd = ld['@graph'][1] as {
    position: number;
    isPartOf: { '@type': string; name: string; numberOfItems: number; hasPart: Array<{ '@type': string; position: number; name: string; url: string }> };
  };
  assert.equal(bookLd.position, 2);
  assert.equal(bookLd.isPartOf['@type'], 'BookSeries');
  assert.equal(bookLd.isPartOf.name, 'Parochial and Plain Sermons');
  assert.equal(bookLd.isPartOf.numberOfItems, 3);
  assert.deepEqual(bookLd.isPartOf.hasPart, [
    { '@type': 'Book', position: 1, name: 'Parochial and Plain Sermons, Volume I', url: 'https://example.org/titles/sermons-1/' },
    { '@type': 'Book', position: 2, name: 'Parochial and Plain Sermons, Volume II', url: 'https://example.org/titles/sermons-2/' },
    { '@type': 'Book', position: 3, name: 'Parochial and Plain Sermons, Volume III', url: 'https://example.org/titles/sermons-3/' },
  ]);
});

test('5+ volume sets use the compact bookshelf grid and shorten Volume N to Vol. N only', () => {
  const vols: Title[] = [1, 2, 3, 4, 5, 6].map(n => ({
    ...book,
    slug: `big-set-${n}`,
    title: `Collected Works, ${n === 6 ? 'Book 1' : `Volume ${n}`}`,
    cover: `big-${n}`,
    set: {
      slug: 'collected-works',
      name: 'Collected Works',
      no: n,
      volume: n === 6 ? 'Book 1' : `Volume ${n}`,
      note: `Volume ${n} hook`,
    },
  }));
  const bigCat = { ...cat, titles: vols } as unknown as Catalogue;
  const h = flat(page({ kind: 'title', title: vols[0]! }, bigCat)).replace(/\s+/g, ' ');
  assert.match(h, /<ol class="?book-set-list book-set-many"?>/);
  assert.ok(h.includes('<span class="book-set-vol">Vol. 1 <span class="book-set-tag">· This volume</span></span>'));
  assert.ok(h.includes('<span class="book-set-vol">Vol. 2</span>'));
  assert.ok(h.includes('<span class="book-set-vol">Book 1</span>'));
  assert.ok(!h.includes('>Volume 2<'));
});

test('live Press catalogue validates, has all 5 cover files, and renders #complete-set for all set titles', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../../press');
  const press = JSON.parse(readFileSync(join(root, 'content/press.json'), 'utf8')) as Press;
  const titles = JSON.parse(readFileSync(join(root, 'content/titles.json'), 'utf8')) as Title[];
  const schedule = JSON.parse(readFileSync(join(root, 'content/schedule.json'), 'utf8')) as Schedule;
  const liveCat: Catalogue = { press, titles, schedule };

  validateCatalogue(liveCat);

  const setTitles = titles.filter(t => t.set);
  assert.ok(setTitles.length >= 115, `expected at least 115 set titles, got ${setTitles.length}`);

  const bySet = new Map<string, Title[]>();
  for (const t of setTitles) {
    for (const suffix of ['.webp', '-480.webp', '-360.webp', '-wash.webp', '.jpg']) {
      statSync(join(root, 'content/covers', `${t.cover}${suffix}`));
    }
    const list = bySet.get(t.set!.slug) ?? [];
    list.push(t);
    bySet.set(t.set!.slug, list);
  }
  assert.ok(bySet.size >= 27, `expected at least 27 sets, got ${bySet.size}`);

  for (const t of setTitles) {
    const vols = bySet.get(t.set!.slug)!.slice().sort((a, b) => a.set!.no - b.set!.no);
    const h = flat(page({ kind: 'title', title: t }, liveCat)).replace(/\s+/g, ' ');
    assert.ok(h.includes('id="complete-set"'), `${t.slug}: missing id="complete-set"`);
    for (const v of vols) {
      assert.ok(h.includes(`href="/titles/${v.slug}/"`), `${t.slug}: missing link to ${v.slug}`);
      assert.ok(h.includes(`/covers/${v.cover}-360.webp`), `${t.slug}: missing -360.webp for ${v.slug}`);
    }
    const liveSiblings = vols.filter(v => v.slug !== t.slug && !!saleLink(v)).length;
    const availBadges = [...h.matchAll(/class="book-set-live">· Available</g)].length;
    assert.equal(availBadges, liveSiblings, `${t.slug}: · Available badge count mismatch`);
    const totalAvail = vols.filter(v => !!saleLink(v)).length;
    if (totalAvail === vols.length) {
      assert.ok(h.includes(`All ${vols.length} volumes available`), `${t.slug}: expected All ${vols.length} volumes available`);
    } else if (totalAvail > 0) {
      assert.ok(h.includes(`${totalAvail} available now`), `${t.slug}: expected ${totalAvail} available now`);
    }
  }

  // Every prepared or released single-volume title on the schedule must render the Look inside stripe.
  const readySlugs = new Set<string>();
  for (const w of schedule.weeks) {
    for (const it of [...w.hardcover, ...w.paper]) {
      if ((it.prepared || it.out) && !it.volume) readySlugs.add(it.slug);
    }
  }
  const bySlug = new Map(titles.map(t => [t.slug, t]));
  assert.ok(readySlugs.size >= 30, `expected at least 30 prepared/out titles, got ${readySlugs.size}`);
  for (const slug of readySlugs) {
    const t = bySlug.get(slug)!;
    const h = flat(page({ kind: 'title', title: t }, liveCat)).replace(/\s+/g, ' ');
    assert.ok(h.includes('class="look-inside"'), `${slug}: prepared/out title page is missing Look inside stripe`);
  }
});

function makeValidCatalogue(): Catalogue {
  const mkTitle = (slug: string, extra: Partial<Title> = {}): Title => ({
    slug,
    title: `Title ${slug}`,
    author: 'Author',
    format: 'Paperback',
    listed: '2026-11-10',
    cover: slug,
    lead: ['Lead line.'],
    description: ['Description paragraph.'],
    collection: { slug: 'lerins-newman', no: 1, part: 'sermons' },
    ...extra,
  });
  return {
    press: {
      name: 'Lérins Press',
      tagline: 'Tagline',
      url: 'https://example.org',
      parent: { name: 'Parent', url: 'https://example.org' },
      motto: { latin: 'L', english: 'E', source: 'S' },
      about: ['About'],
      social: [],
      featured: [],
      originals: { slug: 'miscellaneous', name: 'Originals', short: 'Originals', tagline: '', accent: '', about: [], parts: [] },
      recommended: [],
      affiliate: { tag: 'tag-20', thanks: [] },
      collections: [{
        slug: 'lerins-newman',
        name: 'Lérins Newman',
        short: 'Newman',
        tagline: 'T',
        accent: '#000',
        about: ['A'],
        parts: [{ slug: 'sermons', name: 'Sermons' }],
      }],
    },
    titles: [
      mkTitle('v1', {
        title: 'Work, Volume I',
        collection: { slug: 'lerins-newman', no: 1.1, part: 'sermons' },
        set: { slug: 'work-set', name: 'The Work', no: 1, volume: 'Volume 1', note: 'First volume' },
      }),
      mkTitle('v2', {
        title: 'Work, Volume II',
        collection: { slug: 'lerins-newman', no: 1.2, part: 'sermons' },
        set: { slug: 'work-set', name: 'The Work', no: 2, volume: 'Volume 2', note: 'Second volume' },
      }),
    ],
    schedule: {
      revised: '2026-12-01',
      weeks: [{
        week: '2026-12-07',
        hardcover: [{ slug: 'v1' }],
        paper: [{ slug: 'v2' }],
      }],
    },
  };
}

function withMedia(c: Catalogue): Catalogue {
  for (const t of c.titles) {
    t.backCover = `${t.slug}-back`;
    t.gallery = [{ src: `aplus/${t.slug}/01-spread-01.webp`, alt: 'Interior spread' }];
  }
  return c;
}

test('validateCatalogue rejects unlinked multi-volume books, bad set metadata, and schedule drift', () => {
  const valid = makeValidCatalogue();
  validateCatalogue(valid);

  // Fractional collection.no without set
  {
    const c = structuredClone(valid);
    c.titles = [
      { ...c.titles[0]!, slug: 'frac-solo', title: 'Single Work', collection: { slug: 'lerins-newman', no: 4.1, part: 'sermons' }, set: undefined },
    ];
    c.press.featured = [];
    c.schedule = undefined;
    assert.throws(() => validateCatalogue(c), /fractional collection number 4\.1 requires "set"/);
  }

  // Two titles sharing integer collection slot without matching set.slug
  {
    const c = structuredClone(valid);
    c.titles[0]!.collection!.no = 4.1;
    c.titles[1]!.collection!.no = 5;
    c.titles.push(
      { ...c.titles[0]!, slug: 'o1', title: 'Other, Volume I', collection: { slug: 'lerins-newman', no: 4.2, part: 'sermons' }, set: { slug: 'other-set', name: 'Other', no: 1, volume: 'Volume 1', note: 'Other 1' } },
      { ...c.titles[0]!, slug: 'o2', title: 'Other, Volume II', collection: { slug: 'lerins-newman', no: 6, part: 'sermons' }, set: { slug: 'other-set', name: 'Other', no: 2, volume: 'Volume 2', note: 'Other 2' } },
    );
    assert.throws(() => validateCatalogue(c), /sharing collection slot lerins-newman#4 must declare the same "set"/);

    const c2 = structuredClone(valid);
    c2.titles = [
      { ...c2.titles[0]!, slug: 'u1', title: 'First Book', collection: { slug: 'lerins-newman', no: 4, part: 'sermons' }, set: undefined },
      { ...c2.titles[1]!, slug: 'u2', title: 'Second Book', collection: { slug: 'lerins-newman', no: 4, part: 'sermons' }, set: undefined },
    ];
    c2.press.featured = [];
    c2.schedule = undefined;
    assert.throws(() => validateCatalogue(c2), /sharing collection slot lerins-newman#4 must declare the same "set"/);
  }

  // Single ", Volume 1" title without set
  {
    const c = structuredClone(valid);
    c.titles = [
      { ...c.titles[0]!, slug: 'solo-vol', title: 'Great History, Volume 1', collection: { slug: 'lerins-newman', no: 5, part: 'sermons' }, set: undefined },
    ];
    c.press.featured = [];
    c.schedule = undefined;
    assert.throws(() => validateCatalogue(c), /solo-vol: volume marker in title .* requires "set"/);
  }

  // Prose "This book is Volume 1 of ..." without set
  {
    const c = structuredClone(valid);
    c.titles = [
      {
        ...c.titles[0]!,
        slug: 'prose-vol',
        title: 'Early Letters',
        collection: { slug: 'lerins-newman', no: 5, part: 'sermons' },
        description: ['This book is Volume 1 of Letters.'],
        set: undefined,
      },
    ];
    c.press.featured = [];
    c.schedule = undefined;
    assert.throws(() => validateCatalogue(c), /prose-vol: volume marker in prose requires "set"/);
  }

  // Unlinked Book 1 / Book 2 siblings without set
  {
    const c = structuredClone(valid);
    c.titles = [
      { ...c.titles[0]!, slug: 'b1', title: 'Confessions, Book 1', collection: { slug: 'lerins-newman', no: 1, part: 'sermons' }, set: undefined },
      { ...c.titles[1]!, slug: 'b2', title: 'Confessions, Book 2', collection: { slug: 'lerins-newman', no: 2, part: 'sermons' }, set: undefined },
    ];
    c.press.featured = [];
    c.schedule = undefined;
    assert.throws(() => validateCatalogue(c), /b1, b2: multi-volume titles must declare "set"/);
  }

  // Duplicate bare title without set
  {
    const c = structuredClone(valid);
    c.titles = [
      { ...c.titles[0]!, slug: 'd1', title: 'Same Title', subtitle: 'First Part', collection: { slug: 'lerins-newman', no: 1, part: 'sermons' }, set: undefined },
      { ...c.titles[1]!, slug: 'd2', title: 'Same Title', subtitle: 'Second Part', collection: { slug: 'lerins-newman', no: 2, part: 'sermons' }, set: undefined },
    ];
    c.press.featured = [];
    c.schedule = undefined;
    assert.throws(() => validateCatalogue(c), /d1, d2: duplicate title "Same Title" without "set"/);
  }

  // Empty or duplicate set.note
  {
    const c = structuredClone(valid);
    c.titles[0]!.set!.note = '   ';
    assert.throws(() => validateCatalogue(c), /set\.note must be a non-empty single-line string/);

    const c2 = structuredClone(valid);
    c2.titles[1]!.set!.note = 'First volume';
    assert.throws(() => validateCatalogue(c2), /set\.note must be distinct/);
  }

  // Non-contiguous set.no and mismatched set.name
  {
    const c = structuredClone(valid);
    c.titles[1]!.set!.no = 3;
    assert.throws(() => validateCatalogue(c), /set\.no must be 1\.\.2/);

    const c2 = structuredClone(valid);
    c2.titles[1]!.set!.name = 'Different Name';
    assert.throws(() => validateCatalogue(c2), /share the exact same set\.name/);
  }

  // Non-increasing collection.no within a set
  {
    const c = structuredClone(valid);
    c.titles[0]!.collection!.no = 2.2;
    c.titles[1]!.collection!.no = 2.1;
    assert.throws(() => validateCatalogue(c), /collection\.no must strictly increase/);
  }

  // Unsplit schedule placeholder marked out or with live link
  {
    const c = structuredClone(valid);
    c.titles[0]!.hardcover = 'https://www.amazon.com/dp/B0HVGNHTXN';
    c.titles[0]!.released = '2026-12-08';
    c.schedule!.weeks[0]!.hardcover = [{ slug: 'v1', volume: 'Volume 1', out: true }];
    assert.throws(() => validateCatalogue(c), /split multi-volume title into separate volume listings with "set"/);
  }

  // Schedule out: true without Amazon link in titles.json
  {
    const c = structuredClone(valid);
    c.schedule!.weeks[0]!.hardcover = [{ slug: 'v1', out: true }];
    assert.throws(() => validateCatalogue(c), /marked out without a hardcover Amazon link/);
  }

  // Released and still in Amazon's review (owner, 2026-12-28): `awaiting` stands for the link to come
  {
    const c = withMedia(structuredClone(valid));
    c.schedule!.weeks[0]!.hardcover = [{ slug: 'v1', out: true, awaiting: true }];
    validateCatalogue(c);
    assert.match(flat(page({ kind: 'schedule' }, c)).replace(/\s+/g, ' '), /Work, Volume I<\/a> <span class="sched-done">✓ Released/);
    applyRelease(c, { slug: 'v1', hardcover: 'B0HVGNHTX1', date: '2026-12-11' });
    assert.equal(c.schedule!.weeks[0]!.hardcover[0]!.awaiting, undefined);
    c.schedule!.weeks[0]!.hardcover[0]!.awaiting = true;
    assert.throws(() => validateCatalogue(c), /is marked awaiting/);
    c.schedule!.weeks[0]!.paper = [{ slug: 'v2', awaiting: true }];
    c.schedule!.weeks[0]!.hardcover = [];
    assert.throws(() => validateCatalogue(c), /is marked awaiting/);
  }

  // Schedule prepared: true without backCover or without a -spread- gallery image
  {
    const c = structuredClone(valid);
    c.schedule!.weeks[0]!.hardcover = [{ slug: 'v1', prepared: true }];
    assert.throws(() => validateCatalogue(c), /marked prepared without a backCover/);
    c.titles[0]!.backCover = 'v1-back';
    assert.throws(() => validateCatalogue(c), /marked prepared without an interior spread/);
    // A gallery with only non-spread filenames (no "-spread-") is also refused
    c.titles[0]!.gallery = [{ src: 'aplus/v1/01-custom-page.webp', alt: 'Interior sample without spread marker' }];
    assert.throws(() => validateCatalogue(c), /marked prepared without an interior spread/);
    c.titles[0]!.gallery = [{ src: 'aplus/v1/01-spread-custom-page.webp', alt: 'Interior spread' }];
    validateCatalogue(c);
  }
});

test('Lérins Newman never rides the home carousel: release skips it, validation refuses it', () => {
  const c = withMedia(makeValidCatalogue()); // its shelf is Lérins Newman
  c.press.featured = [];
  applyRelease(c, { slug: 'v1', hardcover: 'B0HVGNHTX1', date: '2026-12-16' });
  assert.deepEqual(c.press.featured, []);
  c.press.featured = ['v1'];
  assert.throws(() => validateCatalogue(c), /Newman title/);
});

test('Featured (the home page) shows press.json home only, every shelf at least one, a See all door, no Coming soon', () => {
  const c = withMedia(makeValidCatalogue()); // v1 and v2 on one shelf, neither on sale
  c.press.featured = [];
  c.press.home = ['v1'];
  validateCatalogue(c);
  const html = flat(page({ kind: 'home' }, c)).replace(/\s+/g, ' ');
  assert.match(html, /href="\/titles\/v1\/"/);
  assert.doesNotMatch(html, /href="\/titles\/v2\/"/);
  assert.match(html, /class="shelf-all"><a href="?\/collections\/newman\/"?>See all 2 Newman books<\/a>/);
  assert.doesNotMatch(mainOf(html), /Coming soon/);
  assert.match(html, />Featured<\/a>/);
  c.press.home = ['nope'];
  assert.throws(() => validateCatalogue(c), /home: unknown title/);
  c.press.home = [];
  assert.throws(() => validateCatalogue(c), /every collection shows at least one/);
  c.press.home = ['v1'];
  applyRelease(c, { slug: 'v2', paper: 'B0HVGNHTX2', date: '2026-12-16' });
  assert.deepEqual(c.press.home, ['v1', 'v2']);
});

test('normalizeAmazonUrl and applyRelease synchronize titles, featured, schedule, and set UI', () => {
  assert.equal(normalizeAmazonUrl(' B0HVGNHTXN '), 'https://www.amazon.com/dp/B0HVGNHTXN');
  assert.equal(normalizeAmazonUrl('https://www.amazon.com/dp/B0HVGNHTXN'), 'https://www.amazon.com/dp/B0HVGNHTXN');
  assert.throws(() => normalizeAmazonUrl('not-an-asin'), /invalid Amazon ASIN/);
  assert.throws(() => normalizeAmazonUrl('https://www.amazon.com/gp/product/B0HVGNHTXN'), /invalid Amazon ASIN/);

  const c = withMedia(makeValidCatalogue());
  c.press.featured = [];

  // Built but not yet out: a grey "✓ Prepared" (owner, 2026-12-16); out and prepared together is refused
  c.schedule!.weeks[0]!.hardcover[0]!.prepared = true;
  validateCatalogue(c);
  const prepHtml = flat(page({ kind: 'schedule' }, c)).replace(/\s+/g, ' ');
  assert.match(prepHtml, /<li class="?sched-prepared"?><a href="\/titles\/v1\/">Work, Volume I<\/a> <span class="sched-prep">✓ Prepared<\/span><\/li>/);
  {
    const both = structuredClone(c);
    both.schedule!.weeks[0]!.hardcover[0]!.out = true;
    assert.throws(() => validateCatalogue(both), /both out and prepared/);
  }

  // Release Volume 1 hardcover (a Newman title: it stays off the carousel)
  applyRelease(c, { slug: 'v1', hardcover: 'B0HVGNHTX1', date: '2026-12-11' });
  assert.equal(c.titles[0]!.hardcover, 'https://www.amazon.com/dp/B0HVGNHTX1');
  assert.equal(c.titles[0]!.released, '2026-12-11');
  assert.deepEqual(c.press.featured, []);
  assert.equal(c.schedule!.weeks[0]!.hardcover[0]!.out, true);
  assert.equal(c.schedule!.weeks[0]!.hardcover[0]!.prepared, undefined);
  assert.equal(c.schedule!.revised, '2026-12-11');

  // Schedule page marks Volume 1 Released
  const schedHtml = flat(page({ kind: 'schedule' }, c)).replace(/\s+/g, ' ');
  assert.match(schedHtml, /<li class="?sched-out"?><a href="\/titles\/v1\/">Work, Volume I<\/a> <span class="sched-done">✓ Released<\/span><\/li>/);

  // Volume 2's showcase automatically shows 1 available now and · Available on Volume 1
  const v2Html = flat(page({ kind: 'title', title: c.titles[1]! }, c)).replace(/\s+/g, ' ');
  assert.ok(v2Html.includes('<span class="book-set-avail">1 available now</span>'));
  assert.match(v2Html, /href="\/titles\/v1\/"[^>]*>.*?Volume 1 <span class="book-set-live">· Available<\/span>/);

  // Adding a second format to v1 without --date preserves existing v1.released
  applyRelease(c, { slug: 'v1', kindle: 'B0HVGNHTX2', feature: false });
  assert.equal(c.titles[0]!.released, '2026-12-11');
  assert.equal(c.titles[0]!.kindle, 'https://www.amazon.com/dp/B0HVGNHTX2');

  // Release Volume 2 Kindle-only -> lights up paper lane on schedulePage and flips set to All 2 volumes available
  applyRelease(c, { slug: 'v2', kindle: 'B0HVGNHTX3', date: '2026-12-12' });
  assert.equal(c.schedule!.weeks[0]!.paper[0]!.out, true);
  assert.equal(c.schedule!.revised, '2026-12-12');
  const schedHtml2 = flat(page({ kind: 'schedule' }, c)).replace(/\s+/g, ' ');
  assert.match(schedHtml2, /<li class="?sched-out"?><a href="\/titles\/v2\/">Work, Volume II<\/a> <span class="sched-done">✓ Released<\/span><\/li>/);
  const v1Html2 = flat(page({ kind: 'title', title: c.titles[0]! }, c)).replace(/\s+/g, ' ');
  assert.ok(v1Html2.includes('<span class="book-set-avail">All 2 volumes available</span>'));

  // A release goes to the head of the carousel, unless the list is locked; it joins the Featured view either way
  for (const locked of [false, true]) {
    const k = withMedia(makeValidCatalogue());
    const t = k.titles.find(x => x.slug === 'v1')!;
    delete t.collection;
    k.press.featured = ['v2'];
    k.press.featuredLocked = locked;
    k.press.home = ['v2'];
    k.titles.find(x => x.slug === 'v2')!.collection = undefined;
    applyRelease(k, { slug: 'v1', hardcover: 'B0HVGNHTX1', date: '2026-12-11' });
    assert.deepEqual(k.press.featured, locked ? ['v2'] : ['v1', 'v2']);
    assert.deepEqual(k.press.home, ['v2', 'v1']);
  }

  // Releasing an unsplit schedule.json volume placeholder throws immediately
  const unsplit = makeValidCatalogue();
  unsplit.schedule!.weeks[0]!.hardcover = [{ slug: 'v1', volume: 'Volume 1' }];
  assert.throws(() => applyRelease(unsplit, { slug: 'v1', hardcover: 'B0HVGNHTX9', date: '2026-12-12' }),
    /split multi-volume title into separate volume listings with "set"/);
});

test('authorities field validates cleanly and renders collapsible Selected Works Cited bibliography', () => {
  const c = makeValidCatalogue();
  c.titles[0]!.authorities = [
    {
      field: 'Primary, Patristic and Historical Editions',
      scholars: ['R. H. Charles, ed. <i>The Apocrypha and Pseudepigrapha of the Old Testament</i>, Vol. I: <i>Apocrypha</i>. Oxford: Clarendon Press, 1913.'],
    },
    {
      field: 'Modern Scholarship',
      scholars: ['Bruce M. Metzger. <i>An Introduction to the Apocrypha</i>. New York: Oxford University Press, 1957.'],
    },
  ];
  validateCatalogue(c);

  const htmlWith = flat(page({ kind: 'title', title: c.titles[0]! }, c)).replace(/\s+/g, ' ');
  assert.ok(htmlWith.includes('<details class="book-authorities">'));
  assert.ok(htmlWith.includes('<summary>Selected Works Cited</summary>'));
  assert.ok(htmlWith.includes('<h3>Primary, Patristic and Historical Editions</h3>'));
  assert.ok(htmlWith.includes('<li>R. H. Charles, ed. <i>The Apocrypha and Pseudepigrapha of the Old Testament</i>, Vol. I: <i>Apocrypha</i>. Oxford: Clarendon Press, 1913.</li>'));
  assert.ok(htmlWith.includes('<h3>Modern Scholarship</h3>'));
  assert.ok(htmlWith.includes('<li>Bruce M. Metzger. <i>An Introduction to the Apocrypha</i>. New York: Oxford University Press, 1957.</li>'));
  assert.ok(htmlWith.includes('Citation implies no endorsement or affiliation.'));

  const htmlWithout = flat(page({ kind: 'title', title: c.titles[1]! }, c)).replace(/\s+/g, ' ');
  assert.ok(!htmlWithout.includes('book-authorities'));

  const badEmpty = makeValidCatalogue();
  badEmpty.titles[0]!.authorities = [];
  assert.throws(() => validateCatalogue(badEmpty), /authorities must be a non-empty list/);

  const badScholars = makeValidCatalogue();
  badScholars.titles[0]!.authorities = [{ field: 'Canon', scholars: [] }];
  assert.throws(() => validateCatalogue(badScholars), /needs a non-empty list of scholar names/);
});

test('title pages never display expected publication weeks or estimate disclaimers from the schedule', () => {
  const c = makeValidCatalogue();
  for (const t of c.titles) {
    const h = flat(page({ kind: 'title', title: t }, c)).replace(/\s+/g, ' ');
    assert.ok(!h.includes('book-expected'), `${t.slug}: unexpected book-expected element`);
    assert.ok(!h.includes('expected the week of'), `${t.slug}: unexpected expected-week copy`);
    assert.ok(!h.includes('Every date is an estimate'), `${t.slug}: unexpected estimate disclaimer`);
  }
  const schedHtml = flat(page({ kind: 'schedule' }, c)).replace(/\s+/g, ' ');
  assert.ok(schedHtml.includes('Every date here is our best estimate.'));
});

test('backCover switcher, cover zoom button, and publisher gallery validate and render cleanly', () => {
  const c = makeValidCatalogue();
  // Without backCover or gallery: front cover still has zoom button + quiet hint
  const plainHtml = flat(page({ kind: 'title', title: c.titles[0]! }, c)).replace(/\s+/g, ' ');
  assert.match(plainHtml, /<button type="button" class="cover-zoom" data-zoom-src="\/covers\/v1\.webp"/);
  assert.ok(plainHtml.includes('<p class="cover-hint">Click cover to zoom</p>'));
  assert.ok(!plainHtml.includes('cover-switcher'));
  assert.ok(!plainHtml.includes('cover-zoom-back'));
  assert.ok(!plainHtml.includes('book-gallery'));

  // With backCover, backCoverSize, gallery, and authorities
  c.titles[0]!.backCover = 'v1-back';
  c.titles[0]!.backCoverSize = [1000, 1500];
  c.titles[0]!.gallery = [
    { src: 'aplus/v1/01-hero.webp', alt: 'Hero edition showcase', width: 1464, height: 600 },
    { src: 'aplus/v1/02-spread-01.webp', alt: 'Interior spread', width: 1464, height: 600 },
  ];
  c.titles[0]!.authorities = [{ field: 'Theology', scholars: ['John Henry Newman'] }];
  validateCatalogue(c);

  const richHtml = flat(page({ kind: 'title', title: c.titles[0]! }, c)).replace(/\s+/g, ' ');
  assert.ok(!richHtml.includes('cover-hint'));
  assert.ok(richHtml.includes('<div class="cover-stage">'));
  assert.match(richHtml, /<div class="cover-track" tabindex="?0"? role="region" aria-label="Book images">/);
  assert.match(richHtml, /<button type="button" class="cover-zoom cover-slide" data-cover-panel="front" data-cover-label="Front cover" data-zoom-src="\/covers\/v1\.webp"/);
  assert.match(richHtml, /<button type="button" class="cover-zoom cover-slide cover-zoom-back" data-cover-panel="back" data-cover-label="Back cover" data-zoom-src="\/covers\/v1-back\.webp"/);
  // the carousel holds every picture, the back's then each plate's (owner, 2026-12-16)
  assert.match(richHtml, /<button type="button" class="cover-zoom cover-slide cover-plate" data-cover-panel="?plate"? data-cover-label="?From the publisher"? data-zoom-src="\/aplus\/v1\/01-hero\.webp"/);
  assert.match(richHtml, /<button type="button" class="cover-zoom cover-slide cover-plate" data-cover-panel="?spread"? data-cover-label="?Inside the book"? data-zoom-src="\/aplus\/v1\/02-spread-01\.webp"/);
  assert.match(richHtml, /<button type="button" class="look-inside" data-cover-look="?3"? aria-label="?Look inside[^>]*>Look inside<\/button>/, 'the ribbon opens the first spread, slide 3');
  assert.match(richHtml, /\/covers\/v1-back-360\.webp 360w, \/covers\/v1-back-480\.webp 480w, \/covers\/v1-back\.webp 1000w/);
  assert.match(richHtml, /<img src="\/covers\/v1-back\.jpg" width="?1000"? height="?1500"?[^>]*loading="?lazy"?/);
  assert.ok(richHtml.includes('<button type="button" class="cover-arrow cover-prev" data-cover-step="-1" aria-label="Previous image">‹</button>'), 'the arrows cycle: none is disabled');
  assert.ok(richHtml.includes('<button type="button" class="cover-arrow cover-next" data-cover-step="1" aria-label="Next image">›</button>'));
  assert.ok(richHtml.includes('<div class="cover-switcher" role="group" aria-label="Book images">'));
  assert.match(richHtml, /<div class="cover-dots">(?:<button type="button" class="cover-dotbtn" data-cover-go="?\d"? aria-label="?[^"]+"? aria-pressed="?(?:true|false)"?><\/button>\s*){4}<\/div>/, 'a dot for each of the four pictures');
  assert.ok(richHtml.includes('<span class="cover-count" aria-live="polite">1 / 4</span>'));
  assert.ok(richHtml.includes('<p class="cover-label" aria-hidden="true">Front cover</p>'));
  assert.match(richHtml, /<button type="button" class="cover-zoom-btn" data-cover-zoom="active" aria-label="Zoom the image shown">/);

  // A front and a back alone keep their two pills, and with no spread there is nothing to look inside.
  const pair = makeValidCatalogue();
  pair.titles[0]!.backCover = 'v1-back';
  pair.titles[0]!.backCoverSize = [1000, 1500];
  const pairHtml = flat(page({ kind: 'title', title: pair.titles[0]! }, pair)).replace(/\s+/g, ' ');
  assert.match(pairHtml, /<button type="button" class="cover-pill" data-cover-go="0" aria-pressed="true"><span class="cover-dot" aria-hidden="true"><\/span><span>Front<\/span><\/button>/);
  assert.match(pairHtml, /<button type="button" class="cover-pill" data-cover-go="1" aria-pressed="false"><span class="cover-dot" aria-hidden="true"><\/span><span>Back<\/span><\/button>/);
  assert.ok(pairHtml.includes('<span class="cover-count" aria-live="polite">1 / 2</span>'));
  assert.ok(!pairHtml.includes('class="cover-dots"') && !pairHtml.includes('class="cover-label"') && !pairHtml.includes('look-inside'));

  const descIdx = richHtml.indexOf('<div class="book-desc">');
  const galIdx = richHtml.indexOf('<section class="book-gallery" aria-labelledby="gallery-head">');
  const authIdx = richHtml.indexOf('<details class="book-authorities">');
  assert.ok(descIdx > -1 && galIdx > descIdx && authIdx > galIdx, 'book-gallery must sit below book-desc and above book-authorities');
  assert.ok(richHtml.includes('<h2 id="gallery-head">From the publisher</h2>'));
  assert.match(richHtml, /<button type="button" class="gallery-item" data-zoom-src="\/aplus\/v1\/01-hero\.webp" (?:data-zoom-hd=\S* )?data-zoom-alt="?Hero edition showcase"? data-zoom-caption="?Hero edition showcase"?(?: data-zoom-head=\S*)?(?: data-zoom-dek=\S*)?(?: data-zoom-body=\S*)?><img src="\/aplus\/v1\/01-hero\.webp" alt="?Hero edition showcase"? width="?1464"? height="?600"? loading="lazy" decoding="async"><\/button>/);

  // Validation rejections
  const badBack = makeValidCatalogue();
  badBack.titles[0]!.backCover = 'Bad_Cover';
  assert.throws(() => validateCatalogue(badBack), /backCover "Bad_Cover" must be lowercase kebab-case/);

  const emptyGallery = makeValidCatalogue();
  emptyGallery.titles[0]!.gallery = [];
  assert.throws(() => validateCatalogue(emptyGallery), /gallery must be a non-empty list/);

  const badPrefix = makeValidCatalogue();
  badPrefix.titles[0]!.gallery = [{ src: 'covers/v1.webp', alt: 'Wrong prefix' }];
  assert.throws(() => validateCatalogue(badPrefix), /must be a relative path under aplus\//);

  const badTraversal = makeValidCatalogue();
  badTraversal.titles[0]!.gallery = [{ src: 'aplus/../secret.webp', alt: 'Traversal' }];
  assert.throws(() => validateCatalogue(badTraversal), /must be a relative path under aplus\//);

  const badAlt = makeValidCatalogue();
  badAlt.titles[0]!.gallery = [{ src: 'aplus/v1/01-hero.webp', alt: '   ' }];
  assert.throws(() => validateCatalogue(badAlt), /needs a single-line alt/);
});

test('study edition badge renders on built and planned study editions and links to /about/#two-editions', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../../press');
  const titles = JSON.parse(readFileSync(join(root, 'content/titles.json'), 'utf8')) as Title[];
  const bySlug = new Map(titles.map(t => [t.slug, t]));

  for (const slug of [
    'books-of-enoch', 'beowulf-heroic-poems', 'the-founding-documents', 'god-shall-enlarge-japheth',
    'philosophers-an-appeal-to-heaven', 'natural-law-ancient-foundations', 'the-commonitory',
    'the-iliad', 'meditations', 'calvin-institutes', 'hamlet-othello-king-lear-macbeth',
  ]) {
    assert.equal(isStudyEdition(bySlug.get(slug)!), true, `${slug} should be a study edition`);
  }
  for (const slug of [
    'phantastes-and-lilith', 'journals-of-lewis-and-clark', 'don-quixote',
    'newman-oxford-sermons', 'the-pilgrims-progress', 'heretics-and-orthodoxy',
  ]) {
    assert.equal(isStudyEdition(bySlug.get(slug)!), false, `${slug} should not be a study edition`);
  }

  const studyTitle: Title = { ...book, slug: 'books-of-enoch', collection: { slug: 'lerins-hidden-books', no: 1, part: 'ot' } };
  const studyHtml = flat(page({ kind: 'title', title: studyTitle }, { ...cat, titles: [studyTitle] })).replace(/\s+/g, ' ');
  assert.match(studyHtml, /<a class="study-badge" href="\/about\/#two-editions">.*?Annotated Study Edition/);

  const readingHtml = flat(page({ kind: 'title', title: book }, cat)).replace(/\s+/g, ' ');
  assert.doesNotMatch(readingHtml, /class="study-badge"/);

  // Study edition collection heads on the home page also carry the clickable Study Edition Series badge
  const homeStudyCat: Catalogue = {
    ...cat,
    press: {
      ...cat.press,
      collections: [{ slug: 'lerins-hidden-books', name: 'Lérins Hidden Books', short: 'Hidden Books', tagline: '', accent: '', about: [], parts: [] }],
    },
    titles: [studyTitle],
  };
  const homeStudyHtml = flat(page({ kind: 'home' }, homeStudyCat)).replace(/\s+/g, ' ');
  assert.match(homeStudyHtml, /<p class="shelf-tier"><a class="study-badge" href="\/about\/#two-editions">.*?Annotated Study Edition Series/);
});

test("the About page ends on Baxter's sentence, word for word, his book and the sites to see", () => {
  const cat = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../press/content/press.json'), 'utf8')) as Press;
  assert.equal(cat.aboutEnd?.quote, '“I am a CHRISTIAN, a MEER CHRISTIAN, of no other Religion,” he wrote.');
  const titles = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../press/content/titles.json'), 'utf8')) as Title[];
  assert.ok(titles.some(t => t.slug === cat.aboutEnd?.title), 'the book it leads to is in the catalogue');
  assert.deepEqual(cat.aboutEnd?.seeAlso.flatMap(l => l.sites),
    ['MereCatholicity.com', 'MeerChristian.com', 'Meer.faith', 'MeerAI.app', 'MeerWord.app']);
});
