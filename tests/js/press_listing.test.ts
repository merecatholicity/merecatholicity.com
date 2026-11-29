/* Lérins Press titles in the form of their Amazon listing (owner, 2026-11-28): the points first, a
 * list, then short paragraphs, with a work's title in <i> as the listing sets it.
 *
 * What would break silently: any tag but <i> in the words reaching the page as markup (the words
 * are ours, but a stray <a> or <script> from a listing must stay text); the points drawn below the
 * paragraphs or not at all; the <i> tags leaking into the structured data a search engine reads. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nothing, type TemplateResult } from 'lit';
import { page, plainText, prose, jsonLd } from '../../press/src/views.ts';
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
