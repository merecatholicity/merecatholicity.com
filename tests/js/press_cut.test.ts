/* The America storefront (2026-12-20): press/src/cut.ts cuts a second catalogue out of the one
 * press/content holds, by the collections press/america/site.json names, under that file's words.
 *
 * What would break silently: a book of another shelf reaching the cut site (its page, its search,
 * a link), the cut changing the press's own catalogue, a footer door the owner left out coming back,
 * or a renamed title leaving the cut's carousel naming nothing. Runs on the real content. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nothing, type TemplateResult } from 'lit';
import { cutCatalogue, type Site } from '../../press/src/cut.ts';
import { validateCatalogue } from '../../press/src/validate.ts';
import { page, routeOf, shelves } from '../../press/america/src/views.ts';
import { page as pressPage } from '../../press/src/views.ts';
import type { Catalogue } from '../../press/src/types.ts';

const content = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'press', 'content');
const read = <T>(f: string) => JSON.parse(readFileSync(join(content, f), 'utf8')) as T;
const whole = { press: read('press.json'), titles: read('titles.json'), schedule: read('schedule.json') } as Catalogue;
const view = read<Site>('../america/site.json');
const kept = view.collections.map(c => c.slug);
const before = JSON.stringify(whole);
const cat = cutCatalogue(whole, view);

/** A template flattened to its markup. */
const flat = (v: unknown): string => v === nothing || v === undefined || v === null || typeof v === 'function' ? ''
  : Array.isArray(v) ? v.map(flat).join('')
  : typeof v === 'object' && 'strings' in v
    ? (v as TemplateResult).strings.map((s, i) => s + flat((v as TemplateResult).values[i])).join('')
    : String(v);
const footer = (c: Catalogue, draw = page) => /<footer[\s\S]*<\/footer>/.exec(flat(draw({ kind: 'about' }, c)))![0];

test('the cut holds only its collections, and stands on its own', () => {
  validateCatalogue(cat);
  assert.deepEqual(shelves(cat).map(c => c.slug), ['lerins-america', 'lerins-schoolhouse']);
  assert.equal(cat.titles.length, whole.titles.filter(t => kept.includes(t.collection?.slug ?? '')).length);
  assert.ok(cat.press.featured.length > 1 && cat.press.home!.length > 1);
  assert.equal(JSON.stringify(whole), before, 'the press keeps its own catalogue whole');
});

test("another shelf's pages are no pages here", () => {
  for (const t of whole.titles) {
    const mine = kept.includes(t.collection?.slug ?? '');
    assert.equal(routeOf(`/titles/${t.slug}/`, cat).kind, mine ? 'title' : 'missing', t.slug);
  }
  assert.equal(routeOf('/collections/newman/', cat).kind, 'missing');
  assert.equal(routeOf('/schedule/', cat).kind, 'missing');
});

test('the footer is Books, About, Contact and Search, and the press keeps its own', () => {
  const doors = (s: string) => [...s.matchAll(/<(?:a|button)[^>]*>([^<]+)</g)].map(m => m[1].trim());
  assert.deepEqual(doors(footer(cat)), ['Books', 'About', 'Contact', 'Search']);
  const own = footer(whole, pressPage);
  assert.ok(doors(own).includes('Privacy') && !own.includes('colophon-search'));
});

test('its words are its own file, whole, and the press\'s words are nowhere in it', () => {
  for (const k of ['name', 'tagline', 'motto', 'about', 'privacy', 'terms', 'parent'] as const) assert.deepEqual(cat.press[k], view[k], k);
  const renamed = cutCatalogue(whole, { ...view, name: 'Other', collections: view.collections.map(c => ({ ...c, name: 'Shelf' })) });
  assert.equal(renamed.press.name, 'Other');
  assert.ok(renamed.press.collections.every(c => c.name === 'Shelf' && c.parts.length));
});

test('a book on sale joins the cut carousel ahead of its standing picks', () => {
  const slug = 'the-farewell-address';
  const c = cutCatalogue({ ...whole, press: { ...whole.press, featured: [slug, ...whole.press.featured] } }, view);
  assert.equal(c.press.featured[0], slug);
});

test('the sticky shelf bar keeps its search, on Featured and on each shelf', () => {
  for (const path of ['/', '/collections/america/', '/collections/schoolhouse/']) {
    const bar = /<nav class="filter"[\s\S]*?<\/nav>/.exec(flat(page(routeOf(path, cat), cat)))![0];
    assert.ok(bar.includes('search-btn-chip') && bar.includes('search-btn-bar'), path);
  }
});
