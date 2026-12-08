/* Domain.Faith & Domain.FaithDetail — the 9-tradition faith declaration schema,
   compact badge labels, normalization, hydration, and profile card view. Legacy
   `"nicene"`, `"indo-european"`, and `"seeker"` codes are absent and display nothing
   until a member picks a new tradition in Edit Profile. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Faith from '../../purescript/output/Domain.Faith/index.js';
import * as FaithDetail from '../../purescript/output/Domain.FaithDetail/index.js';
import { Maybe, orEmpty } from '../_support/ps.ts';

const flabel = (c: string) => orEmpty(Faith.labelForCode(c));

const EXPECTED_BADGES: Array<[string, string]> = [
  ['assyrian', 'Assyrian (Church of the East)'],
  ['oriental-orthodox', 'Oriental Orthodox'],
  ['oriental-orthodox:coptic', 'Oriental Orthodox · Coptic'],
  ['oriental-orthodox:armenian', 'Oriental Orthodox · Armenian'],
  ['oriental-orthodox:syriac', 'Oriental Orthodox · Syriac'],
  ['oriental-orthodox:ethiopian', 'Oriental Orthodox · Ethiopian'],
  ['oriental-orthodox:eritrean', 'Oriental Orthodox · Eritrean'],
  ['oriental-orthodox:malankara', 'Oriental Orthodox · Malankara'],
  ['eastern-orthodox', 'Eastern Orthodox'],
  ['eastern-orthodox:greek', 'Eastern Orthodox · Greek'],
  ['eastern-orthodox:russian', 'Eastern Orthodox · Russian'],
  ['eastern-orthodox:serbian', 'Eastern Orthodox · Serbian'],
  ['eastern-orthodox:romanian', 'Eastern Orthodox · Romanian'],
  ['eastern-orthodox:antiochian', 'Eastern Orthodox · Antiochian'],
  ['eastern-orthodox:georgian', 'Eastern Orthodox · Georgian'],
  ['eastern-orthodox:bulgarian', 'Eastern Orthodox · Bulgarian'],
  ['catholic', 'Catholic'],
  ['catholic:rome', 'Roman Catholic'],
  ['catholic:rome:latin', 'Roman Catholic · Latin'],
  ['catholic:rome:latin-trad', 'Roman Catholic · Traditional Latin'],
  ['catholic:rome:maronite', 'Roman Catholic · Maronite'],
  ['catholic:rome:melkite', 'Roman Catholic · Melkite'],
  ['catholic:rome:ukrainian', 'Roman Catholic · Ukrainian'],
  ['catholic:rome:chaldean', 'Roman Catholic · Chaldean'],
  ['catholic:old', 'Old Catholic'],
  ['catholic:old:scranton', 'Old Catholic · Union of Scranton'],
  ['catholic:old:pncc', 'Old Catholic · PNCC'],
  ['catholic:old:nordic', 'Old Catholic · Nordic Catholic'],
  ['catholic:old:ncc-coi', 'Old Catholic · NCC-COI'],
  ['lutheran', 'Lutheran'],
  ['lutheran:ev-catholic', 'Lutheran · Evangelical Catholic'],
  ['anglican', 'Anglican'],
  ['anglican:anglo-catholic', 'Anglican · Anglo-Catholic'],
  ['reformed', 'Reformed'],
  ['reformed:ref-catholic', 'Reformed · Reformed Catholic'],
  ['christian', 'Christian'],
  ['christian:nicene', 'Nicene Christian'],
  ['seeking', 'Seeker'],
];

test('faithList and faithSchema: 9 traditions in exact order', () => {
  assert.equal(Faith.faithList.length, 9);
  assert.equal(FaithDetail.faithSchema.length, 9);
  assert.deepEqual(
    Faith.faithList.map((f: { code: string; label: string }) => [f.code, f.label]),
    [
      ['assyrian', 'Assyrian (Church of the East)'],
      ['oriental-orthodox', 'Oriental Orthodox'],
      ['eastern-orthodox', 'Eastern Orthodox'],
      ['catholic', 'Catholic'],
      ['lutheran', 'Lutheran'],
      ['anglican', 'Anglican'],
      ['reformed', 'Reformed'],
      ['christian', 'Christian (just Christian / unsure)'],
      ['seeking', 'Seeker'],
    ],
  );
  assert.deepEqual(
    FaithDetail.faithSchema.map((t: { code: string; label: string }) => [t.code, t.label]),
    Faith.faithList.map((f: { code: string; label: string }) => [f.code, f.label]),
  );
});

test('legacy "nicene", "indo-european", "seeker" and unknown codes display nothing', () => {
  for (const bad of ['', 'nicene', 'indo-european', 'seeker', 'bogus', 'catholic:rome:bogus', 'lutheran:bogus']) {
    assert.equal(flabel(bad), '', `${bad} -> no label`);
    assert.equal(Faith.isValidCode(bad), false, `${bad} -> invalid`);
    assert.deepEqual(FaithDetail.seedFromCode(bad), FaithDetail.emptyRaw, `${bad} -> empty seed`);
    assert.deepEqual(FaithDetail.profileView(bad)(Maybe.Nothing.value), { headline: '', subline: '', note: '' });
  }
});

test('labelForCode, isValidCode, and seedFromCode round-trip all 38 derived codes', () => {
  for (const [code, label] of EXPECTED_BADGES) {
    assert.equal(flabel(code), label, `${code} badge label`);
    assert.equal(Faith.isValidCode(code), true, `${code} is valid`);
    const seeded = FaithDetail.seedFromCode(code);
    const norm = FaithDetail.normalize(seeded);
    assert.equal(norm.ok, true, `${code} seed normalizes ok`);
    assert.equal(norm.code, code, `${code} round-trips via seedFromCode -> normalize`);
  }
});

test('normalize: validates across all 9 traditions and strips cross-tradition fields', () => {
  // Invalid tradition
  assert.deepEqual(FaithDetail.normalize({ ...FaithDetail.emptyRaw, tradition: 'nicene', note: 'hi' }), {
    ok: false,
    code: '',
    detail: FaithDetail.emptyRaw,
    hasDetail: false,
  });

  // Switching from Anglican to Eastern Orthodox strips bcp, catholic, and articles39
  const switched = FaithDetail.normalize({
    tradition: ' eastern-orthodox ',
    branch: 'rome',
    sub: 'antiochian',
    catholic: 'yes',
    confessions: [{ code: 'articles39', answer: 'yes' }],
    bcp: '1662',
    note: '  St. George parish  ',
  });
  assert.deepEqual(switched, {
    ok: true,
    code: 'eastern-orthodox:antiochian',
    detail: {
      tradition: 'eastern-orthodox',
      branch: '',
      sub: 'antiochian',
      catholic: '',
      confessions: [],
      bcp: '',
      note: 'St. George parish',
    },
    hasDetail: true,
  });

  // Catholic branches & sub validation
  const catRome = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'catholic',
    branch: 'rome',
    sub: 'latin-trad',
  });
  assert.equal(catRome.code, 'catholic:rome:latin-trad');
  assert.equal(catRome.hasDetail, true);

  const catCrossBranchSub = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'catholic',
    branch: 'rome',
    sub: 'pncc', // belongs to 'old', not 'rome'
  });
  assert.equal(catCrossBranchSub.code, 'catholic:rome');
  assert.equal(catCrossBranchSub.detail.sub, '');

  const catBadBranch = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'catholic',
    branch: 'unknown',
    sub: 'latin',
  });
  assert.equal(catBadBranch.code, 'catholic');
  assert.equal(catBadBranch.detail.branch, '');
  assert.equal(catBadBranch.detail.sub, '');

  // Lutheran confessions canonical ordering + dedup + invalid drop
  const luth = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'lutheran',
    catholic: 'yes',
    confessions: [
      { code: 'catechisms', answer: 'no' },
      { code: 'bogus', answer: 'yes' },
      { code: 'concord', answer: 'yes' },
      { code: 'catechisms', answer: 'yes' },
      { code: 'augsburg', answer: 'maybe' },
    ],
  });
  assert.equal(luth.code, 'lutheran:ev-catholic');
  assert.deepEqual(luth.detail.confessions, [
    { code: 'concord', answer: 'yes' },
    { code: 'catechisms', answer: 'yes' },
  ]);

  // Anglican
  const ang = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'anglican',
    catholic: 'yes',
    confessions: [{ code: 'articles39', answer: 'yes' }],
    bcp: '1662',
  });
  assert.equal(ang.code, 'anglican:anglo-catholic');
  assert.equal(ang.detail.bcp, '1662');

  // Reformed
  const ref = FaithDetail.normalize({
    ...FaithDetail.emptyRaw,
    tradition: 'reformed',
    catholic: 'yes',
    confessions: [{ code: 'westminster', answer: 'yes' }, { code: 'tfu', answer: 'no' }],
  });
  assert.equal(ref.code, 'reformed:ref-catholic');
  assert.deepEqual(ref.detail.confessions, [
    { code: 'tfu', answer: 'no' },
    { code: 'westminster', answer: 'yes' },
  ]);

  // Christian
  assert.equal(FaithDetail.normalize({ ...FaithDetail.emptyRaw, tradition: 'christian', catholic: 'yes' }).code, 'christian:nicene');
  assert.equal(FaithDetail.normalize({ ...FaithDetail.emptyRaw, tradition: 'christian', catholic: 'no' }).code, 'christian');

  // Seeker strips note (hasNote: false)
  const seeker = FaithDetail.normalize({ ...FaithDetail.emptyRaw, tradition: 'seeking', note: 'exploring' });
  assert.deepEqual(seeker, {
    ok: true,
    code: 'seeking',
    detail: { ...FaithDetail.emptyRaw, tradition: 'seeking' },
    hasDetail: false,
  });

  // Note max length (280 code points, emoji safe)
  const assyrian = FaithDetail.normalize({ ...FaithDetail.emptyRaw, tradition: 'assyrian', note: '  ' + '🕊'.repeat(285) + '  ' });
  assert.equal([...assyrian.detail.note].length, FaithDetail.noteMaxLen);
  assert.equal(assyrian.code, 'assyrian');
});

test('hydrate: uses valid detail, otherwise falls back to seedFromCode', () => {
  const detail = {
    ...FaithDetail.emptyRaw,
    tradition: 'anglican',
    catholic: 'no',
    bcp: '1928',
    note: 'Continuing',
  };
  assert.equal(FaithDetail.hydrate('anglican')(Maybe.Just.create(detail)).bcp, '1928');
  assert.deepEqual(
    FaithDetail.hydrate('catholic:old:pncc')(Maybe.Just.create({ ...FaithDetail.emptyRaw, tradition: 'bogus' })),
    { ...FaithDetail.emptyRaw, tradition: 'catholic', branch: 'old', sub: 'pncc' },
  );
  assert.deepEqual(
    FaithDetail.hydrate('christian:nicene')(Maybe.Nothing.value),
    { ...FaithDetail.emptyRaw, tradition: 'christian', catholic: 'yes' },
  );
});

test('profileView: minimal and maximal declarations', () => {
  // Minimal from code only
  assert.deepEqual(FaithDetail.profileView('oriental-orthodox:coptic')(Maybe.Nothing.value), {
    headline: 'Oriental Orthodox · Coptic',
    subline: '',
    note: '',
  });

  // Full church names on Catholic profile card vs compact post badge
  assert.deepEqual(FaithDetail.profileView('catholic:rome:latin-trad')(Maybe.Nothing.value), {
    headline: 'Roman Catholic · Traditional Latin Rite',
    subline: '',
    note: '',
  });
  assert.deepEqual(FaithDetail.profileView('catholic:old:pncc')(Maybe.Nothing.value), {
    headline: 'Old Catholic · Polish National Catholic Church',
    subline: '',
    note: '',
  });
  assert.deepEqual(FaithDetail.profileView('catholic:old:ncc-coi')(Maybe.Nothing.value), {
    headline: 'Old Catholic · Old Catholic Church in Italy (NCC-COI)',
    subline: '',
    note: '',
  });

  // Maximal Anglican share (catholic='no', confession, bcp, note)
  assert.deepEqual(
    FaithDetail.profileView('anglican')(
      Maybe.Just.create({
        ...FaithDetail.emptyRaw,
        tradition: 'anglican',
        catholic: 'no',
        confessions: [{ code: 'articles39', answer: 'yes' }],
        bcp: '1662',
        note: 'Parish in Kent',
      }),
    ),
    {
      headline: 'Anglican',
      subline: 'Anglo-Catholic: No · 39 Articles: Yes · Book of Common Prayer: 1662',
      note: 'Parish in Kent',
    },
  );

  // Christian with explicit Nicene Creed: No
  assert.deepEqual(
    FaithDetail.profileView('christian')(
      Maybe.Just.create({ ...FaithDetail.emptyRaw, tradition: 'christian', catholic: 'no', note: 'Still reading' }),
    ),
    {
      headline: 'Christian',
      subline: 'Nicene Creed: No',
      note: 'Still reading',
    },
  );

  // Christian with Nicene Creed: Yes (reflected in headline, omitted from subline)
  assert.deepEqual(
    FaithDetail.profileView('christian:nicene')(
      Maybe.Just.create({ ...FaithDetail.emptyRaw, tradition: 'christian', catholic: 'yes' }),
    ),
    {
      headline: 'Nicene Christian',
      subline: '',
      note: '',
    },
  );
});
