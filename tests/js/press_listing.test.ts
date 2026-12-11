/* Lérins Press titles in the form of their Amazon listing (owner, 2026-11-28): the points first, a
 * list, then short paragraphs, with a work's title in <i> as the listing sets it.
 *
 * What would break silently: any tag but <i> in the words reaching the page as markup (the words
 * are ours, but a stray <a> or <script> from a listing must stay text); the points drawn below the
 * paragraphs or not at all; the <i> tags leaking into the structured data a search engine reads. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nothing, type TemplateResult } from 'lit';
import { page, plainText, prose, jsonLd, setOf } from '../../press/src/views.ts';
import type { Catalogue, Title } from '../../press/src/types.ts';

const isTemplate = (v: unknown): v is TemplateResult => typeof v === 'object' && v !== null && 'strings' in v;
const flat = (v: unknown): string => v === nothing || v == null || v === false ? ''
  : Array.isArray(v) ? v.map(flat).join('')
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
  recommended: [], featured: [], social: [], about: [''], privacy: [], terms: [], name: 'P', tagline: '', url: 'https://example.org',
  parent: { name: '', url: 'https://example.org' }, motto: { latin: '', english: '', source: '' }, affiliate: { tag: '', thanks: [] } },
  titles: [book] } as unknown as Catalogue;

test('the title page draws the points as a list above the paragraphs, in the description', () => {
  const h = flat(page({ kind: 'title', title: book }, cat)).replace(/\s+/g, ' ');
  assert.match(h, /<div class="book-desc"><ul class="book-points"><li>A new introduction<\/li><li>Explanatory notes on <i>Heretics<\/i><\/li><\/ul><p>In <i>Heretics<\/i> he took on his day.<\/p><p>This book is No. 1/);
  const noPoints = flat(page({ kind: 'title', title: { ...book, points: undefined } }, cat));
  assert.ok(!noPoints.includes('book-points'));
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
  const setRef = (no: number, volume: string, note?: string) => ({
    slug: 'parochial-sermons',
    name: 'Parochial and Plain Sermons',
    no,
    volume,
    ...(note ? { note } : {}),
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
