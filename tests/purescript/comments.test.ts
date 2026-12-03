/* Domain.Comments — where a comments section may exist, and whether it is open.
   Two rules the worker and the client must share: the site's OWN writings are
   the only pages that may carry a section (a library work never can), and every
   section ships CLOSED — an absent app_settings row opens nothing, and only a
   literal '1' / a listed path opens anything. NOTE the polarity is the OPPOSITE
   of Domain.Wall / Domain.Turnstile (where only a literal '0' turns a thing
   off); that is deliberate and this file is where it is locked. Also the
   'journal:<id>' page-key grammar, strict and canonical, and the permalink
   mapping the audit and the RSS builder use. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Comments from '../../purescript/output/Domain.Comments/index.js';
import { orNull } from '../_support/ps.ts';

const journalKeyId = (k: string) => orNull(Comments.journalKeyId(k));

/* The members come from the generated Domain.Writings (scripts/writings.py
   over content/ and the Makefile); tests/js/commentable_pages.test.ts holds
   them to the sources. Here: the shape and the standing anchors. */
const OWN = Comments.commentablePaths;

test("commentablePages: the site's own writings — books first, every entry titled and kinded", () => {
  assert.ok(OWN.length >= 7, 'the paper and the essays at least');
  assert.deepEqual(OWN, Comments.commentablePages.map((p) => p.path));
  assert.equal(OWN[0], '/bishop-presbyter.html', 'the companion paper leads');
  assert.ok(OWN.includes('/credo.html'));
  const kinds = Comments.commentablePages.map((p) => p.kind);
  for (const pg of Comments.commentablePages) {
    assert.ok(pg.title.length > 0, `${pg.path} needs a title for the admin console`);
    assert.ok(pg.kind === 'book' || pg.kind === 'article', pg.path);
    assert.ok(/^\/[a-z0-9-]+\.html$/.test(pg.path), `${pg.path} is a served path`);
  }
  assert.deepEqual(kinds, [...kinds].sort((a, b) => (a === b ? 0 : a === 'book' ? -1 : 1)), 'books, then articles');
  assert.equal(new Set(OWN).size, OWN.length, 'no path twice');
});

test('isCommentable: a library work, a board key, a reader page can never carry a section', () => {
  assert.equal(Comments.isCommentable('/credo.html'), true);
  assert.equal(Comments.isCommentable('/bishop-presbyter.html'), true);
  for (const p of ['/anf01.html', '/kjv.html', '/summa-1.html', 'board:pub', 'journal:3', '', '/credo', 'credo.html']) {
    assert.equal(Comments.isCommentable(p), false, p);
  }
});

test('the defaults: no page open, the journal off — a fresh database opens nothing', () => {
  assert.equal(Comments.pagesEnabledDefault, '');
  assert.equal(Comments.journalEnabledDefault, false);
  for (const p of OWN) assert.equal(Comments.pageEnabled('')(p), false, `${p} must be closed on an absent row`);
});

test('parseEnabledPages: trims, dedupes, keeps canonical order, drops what is not ours', () => {
  assert.deepEqual(Comments.parseEnabledPages(' /credo.html ,/bishop-presbyter.html,/anf01.html,/credo.html'),
    ['/bishop-presbyter.html', '/credo.html']);
  assert.deepEqual(Comments.parseEnabledPages(''), []);
  assert.deepEqual(Comments.parseEnabledPages('nonsense'), []);
  assert.deepEqual(Comments.parseEnabledPages([...OWN].reverse().join(',')), OWN, 'order is the list\'s, not the input\'s');
});

test('serializeEnabledPages: the canonical stored form, and a round trip', () => {
  assert.equal(Comments.serializeEnabledPages(['/about.html', '/bishop-presbyter.html', '/nope.html']), '/bishop-presbyter.html,/about.html');
  assert.equal(Comments.serializeEnabledPages([]), '');
  const csv = Comments.serializeEnabledPages(Comments.parseEnabledPages('/lex-orandi.html, /credo.html'));
  assert.equal(csv, '/credo.html,/lex-orandi.html');
  assert.deepEqual(Comments.parseEnabledPages(csv), ['/credo.html', '/lex-orandi.html']);
});

test('pageEnabled: only a listed, commentable path is open', () => {
  assert.equal(Comments.pageEnabled('/credo.html')('/credo.html'), true);
  assert.equal(Comments.pageEnabled('/credo.html')('/bishop-presbyter.html'), false);
  assert.equal(Comments.pageEnabled('/anf01.html')('/anf01.html'), false, 'a library path listed by hand is still not open');
});

test("journalEnabledFrom: ONLY a literal '1' opens the journal's sections (the opposite polarity of the social switch)", () => {
  assert.equal(Comments.journalEnabledFrom('1'), true);
  for (const v of ['', '0', 'true', 'on', 'yes', '01', '1 ', 'nonsense']) {
    assert.equal(Comments.journalEnabledFrom(v), false, JSON.stringify(v));
  }
});

test('journalKey / journalKeyId: strict, canonical, and a round trip', () => {
  assert.equal(Comments.journalKey(12), 'journal:12');
  assert.equal(journalKeyId('journal:12'), 12);
  assert.equal(journalKeyId(Comments.journalKey(7)), 7);
  for (const k of ['journal:0', 'journal:012', 'journal:1a', 'Journal:1', 'journal:', 'journal: 1',
    'journal:+1', 'journal:-1', 'journal:99999999999', '/bishop-presbyter.html', 'board:pub', '', 'journal:1.5']) {
    assert.equal(journalKeyId(k), null, k);
  }
});

test("pageHref: a journal key maps to the article's permalink; anything else passes through", () => {
  assert.equal(Comments.pageHref('journal:12'), '/journal.html?a=12');
  assert.equal(Comments.pageHref('/bishop-presbyter.html'), '/bishop-presbyter.html');
  assert.equal(Comments.pageHref('board:pub'), 'board:pub');
});
