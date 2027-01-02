/* Lérins Press shelves (2026-11-28): a collection's part may carry its own line and words
 * (`tagline`, `about`), and a title may stand in a second part as well as its own (`alsoIn`).
 *
 * What would break silently: a book shelved in two parts drawn twice in one of them, or counted
 * twice in its collection's "N titles"; a book drawn on another collection's shelf carrying a
 * number that is not that collection's; a part's line dropped from its head, or a part without
 * one growing an empty line; a part's words (`about`) drawn on a shelf again (owner, 2026-11-28:
 * they stand on its titles' pages, under the cover), or missing from those pages, or drawn on a
 * page of a title in another part. Runs press/src/views.ts on a made-up catalogue, its templates
 * flattened to markup (no DOM here: attribute values land beside their names, text exactly). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nothing, type TemplateResult } from 'lit';
import { SHELF_BATCH, bookCount, collectionId, contentsIds, drawnOf, headIndex, page, partId, placesOf, routeOf, seriesLine, shelfBooks, shelfOrder, shelves } from '../../press/src/views.ts';
import type { Catalogue, Collection, Title } from '../../press/src/types.ts';

const coll = (slug: string, parts: Collection['parts']): Collection =>
  ({ slug, name: slug, short: slug, tagline: '', accent: '', about: [], parts });
const book = (slug: string, collection?: Title['collection'], alsoIn?: Title['alsoIn']): Title =>
  ({ slug, title: slug, author: '', format: '', listed: '2026-11-01', cover: slug, lead: [], description: [],
    ...(collection ? { collection } : {}), ...(alsoIn ? { alsoIn } : {}) });

const civil = coll('lerins-civil', [
  { slug: 'north', name: 'North' },
  { slug: 'south', name: 'South', tagline: 'The other side', about: ['First words.', 'Second words.'] },
  { slug: 'lodge', name: 'Lodge' }]);
const other = coll('lerins-other', [{ slug: 'one', name: 'One' }]);
const lodge = book('lodge-book', { slug: 'lerins-civil', no: 3, part: 'lodge' },
  [{ collection: 'lerins-civil', part: 'north' }, { collection: 'lerins-civil', part: 'north' },
    { collection: 'lerins-civil', part: 'lodge' }, { collection: 'lerins-other', part: 'one' }]);
const cat: Catalogue = {
  press: { collections: [civil, other], originals: coll('miscellaneous', []), recommended: [], featured: [],
    social: [], about: [''], privacy: [], terms: [], name: 'P', tagline: '', url: 'https://example.org',
    parent: { name: '', url: 'https://example.org' }, motto: { latin: '', english: '', source: '' },
    affiliate: { tag: '', thanks: [] } } as Catalogue['press'],
  titles: [book('n1', { slug: 'lerins-civil', no: 1, part: 'north' }), book('s1', { slug: 'lerins-civil', no: 2, part: 'south' }),
    lodge, book('o1', { slug: 'lerins-other', no: 1, part: 'one' }), book('orig')],
};

test('alsoIn places a book in each named part once, beside its own', () => {
  assert.deepEqual(placesOf(lodge, cat).map(s => `${s.c.slug}/${s.part}`),
    ['lerins-civil/lodge', 'lerins-civil/north', 'lerins-other/one']);
  const order = shelfOrder({ kind: 'collection', collection: civil }, cat);
  assert.deepEqual(order.map(s => `${s.part}:${s.t.slug}`), ['north:n1', 'north:lodge-book', 'south:s1', 'lodge:lodge-book']);
  assert.equal(bookCount(order), 3);
  assert.equal(shelfOrder({ kind: 'collection', collection: cat.press.originals }, cat).map(s => s.t.slug).join(), 'orig');
});

test('homeFirst opens a shelf on the home page alone; the rest keep their order', () => {
  const led: Catalogue = { ...cat, press: { ...cat.press, home: ['n1', 's1', 'o1'],
    collections: [{ ...civil, homeFirst: ['s1'] }, other] } };
  assert.deepEqual(shelfOrder({ kind: 'home' }, led).map(s => s.t.slug), ['s1', 'n1', 'o1']);
  assert.deepEqual(shelfOrder({ kind: 'collection', collection: led.press.collections[0]! }, led).map(s => s.t.slug),
    ['n1', 'lodge-book', 's1', 'lodge-book']);
});

test('a shelf\'s door on the home page names and counts the books its own page holds, each once', () => {
  const h = flat(page({ kind: 'home' }, { ...cat, press: { ...cat.press, home: ['n1', 'o1'],
    collections: [{ ...civil, name: 'Lérins Schoolhouse' }, { ...other, name: 'Lérins Hidden Books' }] } })).replace(/\s+/g, ' ');
  const door = (c: string) => new RegExp(`class="shelf-all"><a href="?/collections/${c}/"?>([^<]*)<`).exec(h)?.[1];
  assert.equal(door('civil'), 'See all 3 Schoolhouse books');
  assert.equal(door('other'), 'See all 2 Hidden Books');
});

/* Originals is the shelf of the titles in no collection, and only while one stands on it. What
 * would break silently: an empty Originals drawn as a chip, a menu entry and a page of no books. */
test('Originals with no book on it is no shelf: no chip, no head, no page', () => {
  assert.ok(shelves(cat).includes(cat.press.originals));
  const bare: Catalogue = { ...cat, titles: cat.titles.filter(t => t.collection) };
  assert.deepEqual(shelves(bare), [civil, other]);
  const h = flat(page({ kind: 'home' }, bare)).replace(/\s+/g, ' ');
  assert.ok(!h.includes('/collections/miscellaneous/') && !h.includes('c-miscellaneous'));
  assert.equal(routeOf('/collections/miscellaneous/', bare).kind, 'missing');
  assert.equal(routeOf('/collections/miscellaneous/', cat).kind, 'collection');
});

/** A template as its markup: the strings with each value set in its hole. */
const flat = (v: unknown): string => v === nothing || v == null || v === false ? ''
  : Array.isArray(v) ? v.map(flat).join('')
  : typeof v === 'object' && '_$litDirective$' in v && 'values' in v ? flat((v as { values: unknown[] }).values.at(-1))
  : typeof v === 'object' && 'strings' in v
    ? (v as TemplateResult).strings.reduce((out, str, i) => out + str + (i < (v as TemplateResult).values.length ? flat((v as TemplateResult).values[i]) : ''), '')
    : typeof v === 'function' ? '' : String(v);
const draw = (collection: Collection) => flat(page({ kind: 'collection', collection }, cat)).replace(/\s+/g, ' ');
const count = (h: string, s: string) => h.split(s).length - 1;

test('the shelf draws a part\'s line but never its words, and a book\'s number only on its own collection', () => {
  const c = draw(civil);
  assert.match(c, /3 titles<\/p>/);
  assert.equal(count(c, 'href="/titles/lodge-book/"'), 2);
  assert.equal(count(c, 'class="part-tag"'), 1);
  // under the collection page's h1 a part's head is an h2; on the home shelf, under its collection's h3,
  // an h4 (Lighthouse's heading order, 2026-12-10)
  assert.match(home(), /<h4 class="part-head" id=civil-south>South<\/h4>/);
  assert.match(c, /<h2 class="part-head" id=civil-south>South<\/h2><a class="anchor"[^]*?<\/a><\/div><p class="part-tag">The other side<\/p><ul class="shelf">/);
  for (const h of [c, home()]) {
    assert.ok(!h.includes('First words.') && !h.includes('part-words') && !h.includes('part-about'));
  }
  assert.match(c, /<h2 class="part-head" id=civil-north>North<\/h2><a class="anchor"[^]*?<\/a><\/div><ul class="shelf">/);
  const o = draw(other);
  assert.doesNotMatch(o, /lodge-book\/"> ?<picture[^]*?<\/picture> ?<span class="card-no">/);
  assert.match(o, /href="\/titles\/o1\/"> ?<picture[^]*?<\/picture> ?<span class="card-no">No. 1<\/span>/);
});

/* Every subheading a link can be shared to (owner, 2026-11-28). What would break silently: a
 * collection head's id changed (every link already shared to it lands nowhere), two heads under
 * one id (a link lands on the wrong one), a head without its copy control, or a deep link to a
 * part the lazy shelf has not reached yet that the client cannot find in the order. */
const home = (shown = Infinity) => flat(page({ kind: 'home' }, cat, shown)).replace(/\s+/g, ' ');
const ids = (h: string) => [...h.matchAll(/\sid="?([^"\s>]+)/g)].map(m => m[1]);

test('a head\'s id: c-<slug> for a collection (as before), <collection word>-<part> for a part', () => {
  assert.equal(collectionId(civil), 'c-lerins-civil');
  assert.equal(partId(civil, 'south'), 'civil-south');
  assert.equal(partId(cat.press.originals, 'x'), 'miscellaneous-x');
  const h = home();
  assert.deepEqual(ids(h).filter(i => /^(c-|civil-|other-)/.test(i)),
    ['c-lerins-civil', 'civil-north', 'civil-south', 'civil-lodge', 'c-lerins-other', 'other-one', 'c-miscellaneous']);
  assert.equal(new Set(ids(h)).size, ids(h).length);
  // the same part's id on its shelf's own page, where no collection head is drawn
  assert.deepEqual(ids(draw(civil)).filter(i => i.startsWith('civil-')), ['civil-north', 'civil-south', 'civil-lodge']);
});

test('every collection and part head carries a copy-link control to its own id', () => {
  const h = home();
  assert.equal(ids(h).filter(i => /^(c-|civil-|other-)/.test(i)).length, 7);
  for (const id of ids(h).filter(i => /^(c-|civil-|other-)/.test(i))) {
    const name = id === 'c-lerins-civil' ? 'lerins-civil Collection' : id === 'c-lerins-other' ? 'lerins-other Collection'
      : id === 'c-miscellaneous' ? 'miscellaneous' : ({ 'civil-north': 'North', 'civil-south': 'South', 'civil-lodge': 'Lodge', 'other-one': 'One' })[id];
    assert.ok(h.includes(`<a class="anchor" href="#${id}" aria-label="Copy link to ${name}">`), id);
  }
  assert.equal(count(h, 'class="anchor"'), 7);
});

test('a deep link finds where its head first stands in the lazy shelf\'s order', () => {
  const homeRoute = { kind: 'home' as const };
  const order = shelfOrder(homeRoute, cat);
  assert.equal(headIndex(homeRoute, cat, 'civil-lodge'), order.findIndex(s => s.part === 'lodge'));
  assert.equal(headIndex(homeRoute, cat, 'c-lerins-other'), order.findIndex(s => s.c === other));
  assert.equal(headIndex(homeRoute, cat, 'c-miscellaneous'), order.findIndex(s => s.c === cat.press.originals));
  // a collection's head is the home page's alone; a name nothing has, nowhere
  assert.equal(headIndex({ kind: 'collection', collection: civil }, cat, 'c-lerins-civil'), -1);
  assert.equal(headIndex({ kind: 'collection', collection: civil }, cat, 'civil-south'), 2);
  assert.equal(headIndex(homeRoute, cat, 'books'), -1);
  // drawn only up to the first card, the part's head is not there yet; drawn through it, it is.
  // This small shelf leaves less than half a batch after that card, so it is drawn whole (drawnOf).
  const at = headIndex(homeRoute, cat, 'civil-lodge');
  if (drawnOf(at, order.length) === at) assert.ok(!ids(home(at)).includes('civil-lodge'));
  else assert.ok(ids(home(at)).includes('civil-lodge'));
  assert.ok(ids(home(at + 1)).includes('civil-lodge'));
});

test('a short tail is drawn with its shelf, never left for a scroll (the Hidden Books page showed 12 of 13)', () => {
  assert.equal(drawnOf(SHELF_BATCH, SHELF_BATCH + 1), SHELF_BATCH + 1);
  assert.equal(drawnOf(SHELF_BATCH, SHELF_BATCH + SHELF_BATCH / 2 - 1), SHELF_BATCH + SHELF_BATCH / 2 - 1);
  assert.equal(drawnOf(SHELF_BATCH, SHELF_BATCH + SHELF_BATCH / 2), SHELF_BATCH);
  assert.equal(drawnOf(2 * SHELF_BATCH, 100), 2 * SHELF_BATCH);
  assert.equal(drawnOf(Infinity, 5), 5);
});

test('a title\'s Contents groups: an id in words, a second of one name numbered, none unnamed', () => {
  const t = { ...book('toc'), contents: [{ items: [] }, { part: 'Part One. Grant\u2019s Letters, 1862\u20131863', items: [] },
    { part: 'Épilogue', items: [] }, { part: 'Épilogue', items: [] },
    { part: 'Part Two. The Pulpit in the Secession Winter and the Reviews of the State of the Country', items: [] }] };
  assert.deepEqual(contentsIds(t), [undefined, 'contents-part-one-grants-letters-1862-1863', 'contents-epilogue',
    'contents-epilogue-2', 'contents-part-two-the-pulpit-in-the-secession-winter-and']);
  const h = flat(page({ kind: 'title', title: t }, cat)).replace(/\s+/g, ' ');
  assert.ok(h.includes('<h3 id=contents-epilogue-2>Épilogue</h3><a class="anchor" href="#contents-epilogue-2" aria-label="Copy link to Épilogue">'));
});

test('a title page of a part with words draws them under its cover, with the part\'s name; others none', () => {
  const titleOf = (slug: string) => flat(page({ kind: 'title', title: cat.titles.find(t => t.slug === slug)! }, cat)).replace(/\s+/g, ' ');
  const s = titleOf('s1');
  assert.match(s, /<div class="book-cover"> ?<button[^>]*class="cover-zoom"[^>]*><picture class="cover">[^]*?<\/picture><\/button>[^]*?<aside class="part-words" aria-label="About South"> ?<p class="part-words-name">South<\/p><p>First words.<\/p><p>Second words.<\/p><\/aside><\/div> ?<div class="book-text">/);
  assert.equal(count(s, 'First words.'), 1);
  // a part without words, and a book shelved in the worded part only by alsoIn, draw none
  for (const slug of ['n1', 'lodge-book', 'o1', 'orig']) assert.ok(!titleOf(slug).includes('part-words'), slug);
});

/* The shelf link on a title page lands on the book's own part (owner, 2026-11-28: from a Civil
 * War Reader Companion, back to /collections/america/#america-civil-war-companions). What would
 * break silently: the link to the shelf's top, or to a part id no head carries. */
test('a title page\'s shelf link names its own part\'s head id; a book with no collection the bare shelf', () => {
  const titleOf = (slug: string) => flat(page({ kind: 'title', title: cat.titles.find(t => t.slug === slug)! }, cat)).replace(/\s+/g, ' ');
  assert.match(titleOf('s1'), /<nav class="back"[^]*?href=\/collections\/civil\/#civil-south>Back to/);
  assert.match(titleOf('lodge-book'), /href=\/collections\/civil\/#civil-lodge>Back to/);
  assert.match(titleOf('o1'), /href=\/collections\/other\/#other-one>Back to/);
  assert.doesNotMatch(titleOf('orig').split('</nav>')[1], /#[\w-]+>Back to/);
  assert.ok(ids(draw(civil)).includes('civil-south'));
});

/* An unnumbered book (Lérins Hidden Books' The Deuterocanonical Books, owner 2026-12-13: "I dislike
 * calling it a 'volume 0'"). What would break silently: a "No. undefined" or "No. 0" on its card,
 * page or series line, or the book sorted after the numbered ones instead of at the head. */
test('an unnumbered book heads its shelf and carries no number anywhere', () => {
  const hidden = coll('lerins-hidden', [{ slug: 'head', name: 'Head' }, { slug: 'one', name: 'One' }]);
  const d = book('deutero', { slug: 'lerins-hidden', part: 'head' });
  const c2: Catalogue = { ...cat, press: { ...cat.press, collections: [hidden] },
    titles: [book('h1', { slug: 'lerins-hidden', no: 1, part: 'one' }), d] };
  assert.deepEqual(shelfOrder({ kind: 'collection', collection: hidden }, c2).map(s => s.t.slug), ['deutero', 'h1']);
  assert.equal(seriesLine(d, c2), 'lerins-hidden');
  for (const h of [flat(page({ kind: 'collection', collection: hidden }, c2)), flat(page(routeOf('/titles/deutero/', c2), c2))]) {
    assert.ok(!/No\.\s*(undefined|0\b)/.test(h));
  }
  // its card goes straight from the cover to the title: no number between them
  assert.match(flat(page({ kind: 'collection', collection: hidden }, c2)).replace(/\s+/g, ' '),
    /deutero\/"> ?<picture[^]*?<\/picture> ?<span class="card-title">deutero</);
});

test('cross-collection alsoIn sorts after own titles on the borrowed shelf and never duplicates on Featured home', () => {
  const borrowed = book('borrowed', { slug: 'lerins-civil', no: 2, part: 'north' }, [{ collection: 'lerins-other', part: 'one' }]);
  const ownHigh = book('own-high', { slug: 'lerins-other', no: 9, part: 'one' });
  const c2: Catalogue = {
    ...cat,
    press: { ...cat.press, home: ['borrowed', 'own-high'] },
    titles: [borrowed, ownHigh],
  };
  assert.deepEqual(shelfOrder({ kind: 'collection', collection: other }, c2).map(s => s.t.slug), ['own-high', 'borrowed']);
  assert.deepEqual(shelfOrder({ kind: 'home' }, c2).map(s => `${s.c.slug}:${s.t.slug}`), ['lerins-civil:borrowed', 'lerins-other:own-high']);
});

test('every real shelf\'s door ends in "books", said once', () => {
  const press = JSON.parse(readFileSync(new URL('../../press/content/press.json', import.meta.url), 'utf8')) as Catalogue['press'];
  for (const c of press.collections) {
    const words = shelfBooks(c.name, 2);
    assert.match(words, / [Bb]ooks$/);
    assert.equal(words.match(/books/gi)!.length, 1, words);
    assert.doesNotMatch(words, /Lérins|Devotions|Classics|Catechisms/);
  }
});
