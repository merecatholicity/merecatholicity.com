/* Domain.Og — SSRF URL gate, first-unquoted-non-Scripture URL extraction,
 * metadata sanitization, and E2E DM inline thumbnail validation (2026-12-10). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Og from '../../purescript/output/Domain.Og/index.js';
import * as Ops from '../../purescript/output/Domain.Ops/index.js';
import * as Profile from '../../purescript/output/Domain.Profile/index.js';

test('validateFetchUrl admits standard public HTTP/HTTPS hosts and strips default ports', () => {
  const h = Og.validateFetchUrl('HTTPS://WWW.Example.ORG:443/articles/nicaea?ref=1#top');
  assert.deepEqual(h, {
    ok: true,
    url: 'https://www.example.org/articles/nicaea?ref=1#top',
    host: 'www.example.org',
    path: '/articles/nicaea',
    ownHost: false,
    error: '',
  });
  const bare = Og.validateFetchUrl('http://press.merecatholicity.com:80');
  assert.equal(bare.ok, true);
  assert.equal(bare.url, 'http://press.merecatholicity.com/');
  assert.equal(bare.ownHost, true);
});

test('validateFetchUrl blocks SSRF vectors, non-standard ports, userinfo, and own internal doors', () => {
  const blocked: Array<[string, string]> = [
    ['', 'empty'],
    ['javascript:alert(1)', 'bad_scheme'],
    ['data:text/plain,hello', 'bad_scheme'],
    ['https://example.org/<script>', 'bad_chars'],
    ['ftp://example.org/file', 'bad_scheme'],
    ['https://user:pass@example.org/', 'userinfo'],
    ['http://127.0.0.1/admin', 'ip_or_bad_tld'],
    ['http://169.254.169.254/latest/meta-data/', 'ip_or_bad_tld'],
    ['http://0x7f.0.0.1/', 'ip_or_bad_tld'],
    ['http://[::1]/', 'ip_literal'],
    ['http://localhost/', 'reserved_host'],
    ['http://localhost./', 'reserved_host'],
    ['https://printer.local/status', 'reserved_host'],
    ['https://db.internal/metrics', 'reserved_host'],
    ['https://hidden.onion/', 'reserved_host'],
    ['https://example.org:8443/alt', 'bad_port'],
    ['http://example.org:3000/dev', 'bad_port'],
    ['https://merecatholicity.com/api/comments/recent', 'own_internal'],
    ['https://www.merecatholicity.com/away.html?url=https://x.com', 'own_internal'],
    ['https://merecatholicity.com/turnstile.html', 'own_internal'],
    ['https://merecatholicity.com/admin.html', 'own_internal'],
    ['https://merecatholicity.com/merecat-ai.html', 'own_internal'],
  ];
  for (const [raw, code] of blocked) {
    const v = Og.validateFetchUrl(raw);
    assert.equal(v.ok, false, `${raw} should fail`);
    assert.equal(v.error, code, `${raw} expected ${code}, got ${v.error}`);
  }
});

test('extractFirstUrl picks first unquoted non-Scripture link and preserves balanced parens', () => {
  assert.equal(
    Og.extractFirstUrl('> https://quoted.example/first\nSee (https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325)). Also https://second.example/'),
    'https://en.wikipedia.org/wiki/First_Council_of_Nicaea_(325)',
  );
  assert.equal(
    Og.extractFirstUrl('https://merecatholicity.com/kjv.html#romans-8-28 and https://merecatholicity.com/credo.html'),
    'https://merecatholicity.com/credo.html',
  );
  assert.equal(
    Og.extractFirstUrl('[Verse](https://www.merecatholicity.com/douay-rheims.html#john-1-1)'),
    '',
  );
});

test('sanitizeMeta strips control/bidi chars, clamps lengths, and derives domain from real host', () => {
  const m = Og.sanitizeMeta({
    url: 'https://www.newadvent.org/cathen/11044a.htm',
    title: '  The\u202e First   Council\u0000 of Nicaea  ',
    description: 'x'.repeat(300),
    siteName: 'New\u2066 Advent',
  });
  assert.equal(m.ok, true);
  assert.equal(m.domain, 'newadvent.org');
  assert.equal(m.title, 'The First Council of Nicaea');
  assert.equal(m.siteName, 'New Advent');
  assert.equal([...m.description].length, Og.maxDescLen);
  assert.ok(m.description.endsWith('…'));

  const tooShort = Og.sanitizeMeta({ url: 'https://example.org/', title: ' ', description: 'd', siteName: '' });
  assert.equal(tooShort.ok, false);
});

test('isSafeInlineThumb accepts only bounded base64 raster data URIs', () => {
  assert.equal(Og.isSafeInlineThumb('data:image/jpeg;base64,' + 'A'.repeat(64)), true);
  assert.equal(Og.isSafeInlineThumb('data:image/webp;base64,' + 'B'.repeat(64)), true);
  assert.equal(Og.isSafeInlineThumb('data:image/svg+xml;base64,' + 'A'.repeat(64)), false);
  assert.equal(Og.isSafeInlineThumb('https://example.org/pic.jpg'), false);
  assert.equal(Og.isSafeInlineThumb('data:image/jpeg;base64,' + 'A'.repeat(Og.dmThumbMaxChars)), false);
});

test('Ops system notices identity and Profile reserved nicknames stay distinct from merecat', () => {
  assert.match(Ops.botHash, /^[0-9a-f]{64}$/);
  assert.equal(Ops.botNick, 'System notices');
  assert.notEqual(Profile.reservedNickError('System notices'), '');
  assert.notEqual(Profile.reservedNickError('merecat'), '');
  assert.equal(Profile.reservedNickError('Athanasius'), '');
});

test('extractUrls deduplicates valid unquoted non-Scripture URLs in order, skips fenced code, and caps at maxBatch', () => {
  const body = [
    '> https://quoted.example/skip',
    '```',
    'https://fenced.example/skip',
    '```',
    'First https://example.org/a, scripture https://merecatholicity.com/kjv.html#john-1-1,',
    'dup https://example.org/a and second https://press.merecatholicity.com/titles/the-commonitory/',
    'third https://vatican.va/1 fourth https://newadvent.org/2 fifth https://catholic.org/3 sixth https://extra.org/4',
  ].join('\n');
  assert.deepEqual(Og.extractUrls(body), [
    'https://example.org/a',
    'https://press.merecatholicity.com/titles/the-commonitory/',
    'https://vatican.va/1',
    'https://newadvent.org/2',
    'https://catholic.org/3',
  ]);
});

test('scoreCard and pickBestIndex rank richest metadata highest and break ties by post appearance order', () => {
  const sparse = {
    url: 'https://a.example/1',
    title: 'a.example',
    description: '',
    siteName: '',
    domain: 'a.example',
    hasImage: false,
  };
  const medium = {
    url: 'https://b.example/2',
    title: 'Council of Chalcedon Overview',
    description: 'A detailed historical summary of the Fourth Ecumenical Council in 451.',
    siteName: 'Patristic Archive',
    domain: 'b.example',
    hasImage: false,
  };
  const rich = {
    url: 'https://c.example/3',
    title: 'The City of God',
    description: 'Augustine on the two loves and the peace of the two cities across twenty-two books.',
    siteName: 'Lérins Press',
    domain: 'c.example',
    hasImage: true,
  };
  const richTie = {
    url: 'https://d.example/4',
    title: 'The Confessions',
    description: 'Augustine on the two loves and the peace of the two cities across thirteen books...',
    siteName: 'Lérins Press',
    domain: 'd.example',
    hasImage: true,
  };

  assert.ok(Og.scoreCard(sparse) < Og.scoreCard(medium));
  assert.ok(Og.scoreCard(medium) < Og.scoreCard(rich));
  assert.equal(Og.pickBestIndex([]), -1);
  assert.equal(Og.pickBestIndex([sparse, medium, rich]), 2, 'richest card wins even when placed third');
  assert.equal(Og.pickBestIndex([medium, sparse]), 0, 'medium card beats sparse card');
  assert.equal(Og.scoreCard(rich), Og.scoreCard(richTie));
  assert.equal(Og.pickBestIndex([rich, richTie]), 0, 'exact ties resolve deterministically to earliest URL in post');
});

test('sanitizeOgChoice distinguishes auto (null), dismissed (""), and pinned body URLs while rejecting spoofed URLs', () => {
  const body = 'Compare https://example.org/one and https://press.merecatholicity.com/titles/the-commonitory/ today.';
  assert.deepEqual(
    Og.sanitizeOgChoice({ body, hasChoice: false, choice: '' }),
    { explicit: false, url: '' },
  );
  assert.deepEqual(
    Og.sanitizeOgChoice({ body, hasChoice: true, choice: '' }),
    { explicit: true, url: '' },
  );
  assert.deepEqual(
    Og.sanitizeOgChoice({ body, hasChoice: true, choice: 'https://press.merecatholicity.com/titles/the-commonitory/' }),
    { explicit: true, url: 'https://press.merecatholicity.com/titles/the-commonitory/' },
  );
  assert.deepEqual(
    Og.sanitizeOgChoice({ body, hasChoice: true, choice: 'https://evil.example/not-in-body' }),
    { explicit: false, url: '' },
    'URL absent from body is never pinned',
  );
});
