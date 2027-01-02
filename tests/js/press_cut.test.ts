/* The America storefront (2026-12-20): press/src/cut.ts cuts a second catalogue out of the one
 * press/content holds, by the collections press/america/site.json names, under that file's words.
 *
 * What would break silently: a book of another shelf reaching the cut site (its page, its search,
 * a link), the cut changing the press's own catalogue, a footer door the owner left out coming back,
 * or a renamed title leaving the cut's carousel naming nothing. Runs on the real content. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nothing, type TemplateResult } from 'lit';
import { cutCatalogue, type Site } from '../../press/src/cut.ts';
import { validateCatalogue } from '../../press/src/validate.ts';
import { FIRST_SECTIONS, TINTS, page, partId, routeOf, sections, sectionsThrough, shelves } from '../../press/america/src/views.ts';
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

const inCut = (t: Catalogue['titles'][number]) =>
  kept.includes(t.collection?.slug ?? '') || (t.alsoIn?.some(a => kept.includes(a.collection)) ?? false);

test('the cut holds only its collections, and stands on its own', () => {
  validateCatalogue(cat);
  assert.deepEqual(shelves(cat).map(c => c.slug), ['lerins-america', 'lerins-schoolhouse']);
  assert.equal(cat.titles.length, whole.titles.filter(inCut).length);
  assert.ok(cat.press.featured.length > 1 && cat.press.home!.length > 1);
  assert.equal(JSON.stringify(whole), before, 'the press keeps its own catalogue whole');
});

test("another shelf's pages are no pages here, while the shared schedule renders with Lérins links", () => {
  for (const t of whole.titles) {
    const mine = inCut(t);
    assert.equal(routeOf(`/titles/${t.slug}/`, cat).kind, mine ? 'title' : 'missing', t.slug);
  }
  assert.equal(routeOf('/collections/newman/', cat).kind, 'missing');
  assert.equal(routeOf('/privacy/', cat).kind, 'missing');
  assert.equal(routeOf('/terms/', cat).kind, 'missing');
  assert.equal(routeOf('/schedule/', cat).kind, 'schedule');
  const sched = flat(page({ kind: 'schedule' }, cat));
  assert.ok(sched.includes('href="/titles/the-founding-documents/"'), 'local book links locally');
  assert.ok(sched.includes('href="https://lerinspress.com/titles/beowulf-heroic-poems/"'), 'other-imprint book links to Lérins Press');
});

test('all three footers carry Books, About, Contact, Release schedule, Sitemap, Search, and Mere Catholicity Project', () => {
  const doors = (s: string) => [...s.matchAll(/<(?:a|button)[^>]*>([^<]+)</g)].map(m => m[1].trim());
  const expected = ['Books', 'About', 'Contact', 'Release schedule', 'Sitemap', 'Search', 'Mere Catholicity Project'];
  assert.deepEqual(doors(footer(cat)), expected);
  assert.deepEqual(doors(footer(whole, pressPage)), expected);
});

test('its words are its own file, whole, and the press\'s words are nowhere in it', () => {
  for (const k of ['name', 'tagline', 'motto', 'about', 'parent'] as const) assert.deepEqual(cat.press[k], view[k], k);
  const renamed = cutCatalogue(whole, { ...view, name: 'Other', collections: view.collections.map(c => ({ ...c, name: 'Shelf' })) });
  assert.equal(renamed.press.name, 'Other');
  assert.ok(renamed.press.collections.every(c => c.name === 'Shelf' && c.parts.length));
});

test('a locked carousel holds its own list alone, and an unlocked one takes a book on sale ahead of it', () => {
  // owner, 2027-01-01: the founding documents, Common Sense, the speller and the McGuffeys, "and thats it"
  const slug = 'the-farewell-address';
  const selling = { ...whole, press: { ...whole.press, featured: [slug, ...whole.press.featured] } };
  assert.equal(view.featuredLocked, true);
  assert.deepEqual(cutCatalogue(selling, view).press.featured, view.featured);
  assert.deepEqual(cutCatalogue(selling, { ...view, featuredLocked: false }).press.featured.slice(0, 2), [slug, view.featured[0]]);
});

test('one page holds every book, and each stop of its menu is a place on it', () => {
  // owner, 2026-12-20: "one single overview page (front page website) and book view if you click a book. nothing hidden"
  const h = flat(page({ kind: 'home' }, cat, Infinity));
  const bar = /<nav class="filter"[\s\S]*?<\/nav>/.exec(h)![0];
  const stops = [...bar.matchAll(/<a href="#([^"]+)">([\s\S]*?)<\/a>/g)].map(m => [m[1], m[2].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()]);
  assert.deepEqual([stops[0][1], stops[1][1], stops.at(-2)![1], stops.at(-1)![1]],
    ['Featured', 'The Colonies', 'Philosophers of Freedom', 'Schoolhouse']);
  for (const [id] of stops) assert.equal([...h.matchAll(new RegExp(` id="?${id}[">\\s]`, 'g'))].length, 1, id);
  for (const t of cat.titles) assert.ok(h.includes(`class="card-link" href="/titles/${t.slug}/"`), t.slug);
  assert.deepEqual(sections(cat).map(s => s.id), stops.slice(1).map(s => s[0]));
  assert.ok(bar.includes('search-btn-bar'));
});

test('the page opens on its first sections and grows to the rest, and the menu reaches every one', () => {
  // owner, 2026-12-20: the page grows as the reader scrolls, as the press's shelves do
  const all = sections(cat), at = (n?: number) => flat(page({ kind: 'home' }, cat, n));
  const drawn = (h: string) => [...h.matchAll(/<section class="collection"/g)].length;
  assert.equal(drawn(at()), FIRST_SECTIONS);
  assert.ok(at().includes('class="more"') && !at(all.length).includes('class="more"'));
  assert.equal([...at().matchAll(/<li><a href="#/g)].length, all.length + 1, 'the menu names them all from the start');
  all.forEach((x, i) => {
    assert.equal(sectionsThrough(cat, x.id), i + 1, x.id);
    assert.equal(drawn(at(i + 1)), i + 1);
    for (const s of x.slots) if (s.part) assert.equal(sectionsThrough(cat, partId(x.c, s.part)), i + 1, s.part);
  });
  assert.equal(sectionsThrough(cat, 'no-such-place'), 0);
});

test('every featured book lights its own card, deep enough for white words', () => {
  // a book featured without its pair falls to the default blue in silence, whatever its cover
  const deep = (hex: string) => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 1.05 / (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05);
  };
  for (const slug of cat.press.featured) {
    assert.ok(TINTS[slug], slug);
    assert.ok(deep(TINTS[slug][1]) >= 7, `${slug}: ${TINTS[slug][1]}`);
  }
});

test('every section has its woodcut, last on its last shelf', () => {
  // a section whose part is renamed would lose its cut in silence, and its short row would end in nothing
  const h = flat(page({ kind: 'home' }, cat, Infinity));
  const cuts = [...h.matchAll(/url\((\/american\/cuts\/[a-z-]+\.webp)\)/g)].map(m => m[1]);
  assert.equal(cuts.length, sections(cat).length);
  assert.equal(new Set(cuts).size, cuts.length);
  for (const c of cuts) assert.ok(existsSync(new URL(`../../press/america/static${c}`, import.meta.url)), c);
});

test('no shelf has a page, and nothing links to one', () => {
  for (const p of ['/collections/america/', '/collections/schoolhouse/']) assert.equal(routeOf(p, cat).kind, 'missing');
  const ids = new Set(sections(cat).map(s => s.id));
  for (const t of cat.titles) {
    const h = flat(page({ kind: 'title', title: t }, cat));
    assert.ok(!h.includes('/collections/'), t.slug);
    assert.ok(ids.has(/<p class="book-series"><a href="?\/#([a-z0-9-]+)/.exec(h)![1]), `${t.slug}: no way back to its section`);
  }
});
