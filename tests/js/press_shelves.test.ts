/* Lérins Press shelves (2026-11-28): a collection's part may carry its own line and words
 * (`tagline`, `about`), and a title may stand in a second part as well as its own (`alsoIn`).
 *
 * What would break silently: a book shelved in two parts drawn twice in one of them, or counted
 * twice in its collection's "N titles"; a book drawn on another collection's shelf carrying a
 * number that is not that collection's; a part's words dropped from its head, or a part without
 * them growing an empty line. Runs press/src/views.ts on a made-up catalogue, its templates
 * flattened to markup (no DOM here: attribute values land beside their names, text exactly). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nothing, type TemplateResult } from 'lit';
import { bookCount, page, placesOf, shelfOrder } from '../../press/src/views.ts';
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

/** A template as its markup: the strings with each value set in its hole. */
const flat = (v: unknown): string => v === nothing || v == null || v === false ? ''
  : Array.isArray(v) ? v.map(flat).join('')
  : typeof v === 'object' && 'strings' in v
    ? (v as TemplateResult).strings.reduce((out, str, i) => out + str + (i < (v as TemplateResult).values.length ? flat((v as TemplateResult).values[i]) : ''), '')
    : typeof v === 'function' ? '' : String(v);
const draw = (collection: Collection) => flat(page({ kind: 'collection', collection }, cat)).replace(/\s+/g, ' ');
const count = (h: string, s: string) => h.split(s).length - 1;

test('the shelf draws a part\'s line and words, and a book\'s number only on its own collection', () => {
  const c = draw(civil);
  assert.match(c, /3 titles<\/p>/);
  assert.equal(count(c, 'href="/titles/lodge-book/"'), 2);
  assert.equal(count(c, 'class="part-tag"'), 1);
  assert.match(c, /<h4 class="part-head">South<\/h4><p class="part-tag">The other side<\/p><div class="part-about"><p>First words.<\/p><p>Second words.<\/p><\/div><ul class="shelf">/);
  assert.match(c, /<h4 class="part-head">North<\/h4><ul class="shelf">/);
  const o = draw(other);
  assert.doesNotMatch(o, /lodge-book\/"> ?<picture[^]*?<\/picture> ?<span class="card-no">/);
  assert.match(o, /href="\/titles\/o1\/"> ?<picture[^]*?<\/picture> ?<span class="card-no">No. 1<\/span>/);
});
