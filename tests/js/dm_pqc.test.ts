/* Post-quantum hybrid DM crypto (MLKEM768-X25519 / X-Wing + XSalsa20-Poly1305):
 *   1. Byte-for-byte interoperability with Node 26 W3C WebCrypto 'MLKEM768-X25519'
 *      (raw-seed importKey, JWK .pub, encapsulateBits, decapsulateBits).
 *   2. Pure-PQC (enc = 4, E4., P4. + S3.) and mixed active/dormant (enc = 3,
 *      E3., S3. + P4. + classical X25519) group envelopes, fail-closed tamper
 *      checks, edit resealing, and tag-to-enc mismatch rejection.
 *   3. Turnkey key rotation (dmRekeyReseal over classical, S3, and P4) and
 *      silent background dm_keys migration (publishAndMigrate / waitForMigration).
 *   4. Hybrid safety numbers (both upgraded vs fallback matching classical). */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as dmPqc from '../../app/dm_pqc.ts';
import {
  b64uEnc,
  b64uDec,
  xwingSeedOf,
  pqKeypairOf,
  pqPubkeyOf,
  sealSelfKey,
  openSelfKey,
  sealPqKey,
  openPqKey,
  hybridSafetyNumber,
  publishAndMigrate,
  waitForMigration,
  type NaclLike,
  type FetchJsonLike,
} from '../../app/dm_pqc.ts';
import { clientModule } from '../_support/client.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
if (typeof globalThis.self === 'undefined') globalThis.self = globalThis as Window & typeof globalThis;

interface FullNacl extends NaclLike {
  box: {
    (msg: Uint8Array, nonce: Uint8Array, pk: Uint8Array, sk: Uint8Array): Uint8Array;
    open(box: Uint8Array, nonce: Uint8Array, pk: Uint8Array, sk: Uint8Array): Uint8Array | null;
    keyPair: {
      fromSecretKey(sk: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
    };
  };
}

const nacl = createRequire(import.meta.url)(join(root, 'node_modules', 'tweetnacl', 'nacl.min.js')) as FullNacl;
assert.ok(nacl && typeof nacl.box === 'function' && typeof nacl.secretbox === 'function', 'tweetnacl loaded');

/* Strip types from client/dm-crypto.ts so its installDmCrypto factory runs verbatim
   in Node without pulling client/*.ts into tests/tsconfig.json's NodeNext graph. */
const dmCryptoJs = (() => {
  const warn = process.emitWarning;
  process.emitWarning = () => {};
  try {
    return stripTypeScriptTypes(clientModule('dm-crypto'), { mode: 'strip' })
      .replace(/\bexport function installDmCrypto\b/, 'function installDmCrypto')
      .replace("import('../app/dm_pqc.ts')", 'Promise.resolve(__dmPqc)');
  } finally {
    process.emitWarning = warn;
  }
})();

type InstalledCrypto = { bind: () => void; run: () => void; exports: SeatCrypto };
const installDmCrypto = new Function(
  'window',
  'nacl',
  '__dmPqc',
  dmCryptoJs + '\nreturn installDmCrypto;',
)({ nacl }, nacl, dmPqc) as (B: Record<string, unknown>) => InstalledCrypto;

interface KemSubtle {
  importKey(
    format: string,
    keyData: Uint8Array | Record<string, unknown>,
    algorithm: { name: string },
    extractable: boolean,
    keyUsages: string[],
  ): Promise<CryptoKey>;
  exportKey(format: 'jwk', key: CryptoKey): Promise<{ kty?: string; alg?: string; pub?: string }>;
  encapsulateBits(
    algorithm: { name: string },
    encapsulationKey: CryptoKey,
  ): Promise<{ ciphertext: ArrayBuffer; sharedKey: ArrayBuffer }>;
  decapsulateBits(
    algorithm: { name: string },
    decapsulationKey: CryptoKey,
    ciphertext: Uint8Array,
  ): Promise<ArrayBuffer>;
}

const subtle = crypto.subtle as unknown as KemSubtle;

interface SeatCrypto {
  dmB64uEnc: (b: Uint8Array) => string;
  dmB64uDec: (s: string) => Uint8Array;
  myDmKeypair: () => { publicKey: Uint8Array; secretKey: Uint8Array };
  dmMyPqPubkey: () => string;
  dmNewPubkey: (k: string) => string;
  dmNewPqPubkey: (k: string) => string;
  dmEncrypt: (pt: string, pub: string) => string;
  dmSealFor: (pt: string, members: Array<Record<string, unknown>>) => { body: string; keys: Record<string, string>; K: Uint8Array; enc: number };
  dmOpen: (m: Record<string, unknown>, ctx: Record<string, unknown>) => string | null;
  dmPlain: (m: Record<string, unknown>, ctx: Record<string, unknown>) => string | null;
  dmReseal: (pt: string, m: Record<string, unknown>) => { body: string; enc: number } | null;
  dmRekeyReseal: (sealed: string, senderPub: string | null, newKey: string) => string | null;
  dmNotePqPub: (pub: string | null | undefined, pq: string | null | undefined) => void;
  dmVerifyPanel: (other: string, otherPub: string, link: unknown) => void;
  dmE2eBadge: (other?: string, otherPub?: string) => unknown;
  ensureNacl: (cb?: () => void) => Promise<unknown>;
}

async function makeSeat(key: string) {
  const state: Record<string, unknown> = { key, myHash: 'h_' + key };
  let lastConfirm = '';
  const B: Record<string, unknown> = {
    NACL_SRC: '',
    appConfirm: (msg: string) => { lastConfirm = msg; },
    el: () => ({}),
    state,
  };
  const mod = installDmCrypto(B);
  Object.assign(B, mod.exports);
  mod.bind();
  const exp = mod.exports;
  await exp.ensureNacl();
  const pub = exp.dmB64uEnc(exp.myDmKeypair().publicKey);
  const pqPub = exp.dmMyPqPubkey();
  return { key, hash: state.myHash as string, state, pub, pqPub, exp, getLastConfirm: () => lastConfirm };
}

function flipB64uByte(seg: string, index: number): string {
  const bytes = b64uDec(seg);
  bytes[index] ^= 0x01;
  return b64uEnc(bytes);
}

test('W3C WebCrypto MLKEM768-X25519 matches app/dm_pqc.ts byte-for-byte in both directions', async () => {
  const secret = 'webcrypto-interop-secret-key-01';
  const seed = xwingSeedOf(secret, nacl);
  assert.equal(seed.length, 32);

  const kp = pqKeypairOf(secret, nacl);
  assert.equal(kp.publicKey.length, 1216);
  assert.equal(kp.secretKey.length, 32);
  assert.equal(kp.pubB64.length, 1622);
  assert.equal(pqPubkeyOf(secret, nacl), kp.pubB64);

  const wcPriv = await subtle.importKey('raw-seed', seed, { name: 'MLKEM768-X25519' }, true, ['decapsulateBits']);
  const jwk = await subtle.exportKey('jwk', wcPriv);
  assert.equal(jwk.kty, 'AKP');
  assert.equal(jwk.alg, 'MLKEM768-X25519');
  assert.equal(jwk.pub, kp.pubB64, 'WebCrypto JWK .pub is byte-for-byte identical to pqPubkeyOf');

  /* Direction 1: sealPqKey -> WebCrypto decapsulateBits + XSalsa20-Poly1305 */
  const K = nacl.randomBytes(32);
  const p4 = sealPqKey(K, kp.pubB64, nacl);
  assert.equal(p4.length, 1595);
  assert.ok(p4.startsWith('P4.'));
  const parts = p4.split('.');
  assert.equal(parts.length, 4);
  assert.equal(parts[1].length, 1494);
  assert.equal(parts[2].length, 32);
  assert.equal(parts[3].length, 64);

  const ctBytes = b64uDec(parts[1]);
  assert.equal(ctBytes.length, 1120);
  const wcShared = new Uint8Array(await subtle.decapsulateBits({ name: 'MLKEM768-X25519' }, wcPriv, ctBytes));
  assert.equal(wcShared.length, 32);

  const prefix = new TextEncoder().encode('mc/dm/p4-wrap/v1|');
  const kdfIn = new Uint8Array(prefix.length + wcShared.length);
  kdfIn.set(prefix, 0);
  kdfIn.set(wcShared, prefix.length);
  const wrapKey = nacl.hash(kdfIn).subarray(0, 32);
  const recovered = nacl.secretbox.open(b64uDec(parts[3]), b64uDec(parts[2]), wrapKey);
  assert.ok(recovered, 'WebCrypto decapsulateBits + secretbox.open recovers K');
  assert.deepEqual(recovered, K);

  /* Direction 2: WebCrypto encapsulateBits -> openPqKey */
  const wcPub = await subtle.importKey(
    'jwk',
    { kty: 'AKP', alg: 'MLKEM768-X25519', pub: kp.pubB64 },
    { name: 'MLKEM768-X25519' },
    true,
    ['encapsulateBits'],
  );
  const { ciphertext, sharedKey } = await subtle.encapsulateBits({ name: 'MLKEM768-X25519' }, wcPub);
  const wcCt = new Uint8Array(ciphertext);
  const wcSk = new Uint8Array(sharedKey);
  assert.equal(wcCt.length, 1120);
  assert.equal(wcSk.length, 32);

  const kdfIn2 = new Uint8Array(prefix.length + wcSk.length);
  kdfIn2.set(prefix, 0);
  kdfIn2.set(wcSk, prefix.length);
  const wrapKey2 = nacl.hash(kdfIn2).subarray(0, 32);
  const nonce2 = nacl.randomBytes(24);
  const K2 = nacl.randomBytes(32);
  const box2 = nacl.secretbox(K2, nonce2, wrapKey2);
  const p4FromWc = 'P4.' + b64uEnc(wcCt) + '.' + b64uEnc(nonce2) + '.' + b64uEnc(box2);
  const openedK2 = openPqKey(p4FromWc, secret, nacl);
  assert.deepEqual(openedK2, K2, 'openPqKey opens a capsule encapsulated by WebCrypto');
});

test('pure-PQC (enc = 4, E4.) group envelope seals S3 + P4, opens for all members, rejects tampering and mismatches', async () => {
  const Ann = await makeSeat('ann-pqc-secret');
  const Bob = await makeSeat('bob-pqc-secret');
  const Cy = await makeSeat('cy-pqc-secret');
  const Di = await makeSeat('di-pqc-secret');

  const members = [
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: Ann.pqPub, is_me: 1 },
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: Bob.pqPub },
    { hash: Cy.hash, pubkey: Cy.pub, pq_pubkey: Cy.pqPub },
  ];
  const by: Record<string, string> = {
    [Ann.hash]: Ann.pub,
    [Bob.hash]: Bob.pub,
    [Cy.hash]: Cy.pub,
    [Di.hash]: Di.pub,
  };
  const ctx = { pubOf: (h: string) => by[h] || null, otherPub: null };

  const sealed = Ann.exp.dmSealFor('quantum-safe greetings', members);
  assert.equal(sealed.enc, 4);
  assert.ok(sealed.body.startsWith('E4.'));
  assert.equal(sealed.keys[Ann.hash].length, 100);
  assert.ok(sealed.keys[Ann.hash].startsWith('S3.'));
  assert.equal(sealed.keys[Bob.hash].length, 1595);
  assert.ok(sealed.keys[Bob.hash].startsWith('P4.'));
  assert.equal(sealed.keys[Cy.hash].length, 1595);
  assert.ok(sealed.keys[Cy.hash].startsWith('P4.'));

  const served = (reader: typeof Ann) => ({
    enc: 4,
    sender_hash: Ann.hash,
    body: sealed.body,
    sealed: sealed.keys[reader.hash] || null,
  });

  const annMsg = served(Ann);
  assert.equal(Ann.exp.dmPlain(annMsg, ctx), 'quantum-safe greetings');
  assert.equal(Bob.exp.dmPlain(served(Bob), ctx), 'quantum-safe greetings');
  assert.equal(Cy.exp.dmPlain(served(Cy), ctx), 'quantum-safe greetings');
  assert.equal(Di.exp.dmPlain(served(Di), ctx), null, 'stranger has no key');
  assert.equal(Di.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: sealed.body, sealed: sealed.keys[Bob.hash] }, ctx), null, 'someone else P4 capsule does not open');

  /* Tampering P4 capsule, P4 box, and E4 body all fail closed */
  const p4Parts = sealed.keys[Bob.hash].split('.');
  const badCap = 'P4.' + flipB64uByte(p4Parts[1], 10) + '.' + p4Parts[2] + '.' + p4Parts[3];
  assert.equal(Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: sealed.body, sealed: badCap }, ctx), null, 'tampered P4 capsule rejected');
  const badBox = 'P4.' + p4Parts[1] + '.' + p4Parts[2] + '.' + flipB64uByte(p4Parts[3], 5);
  assert.equal(Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: sealed.body, sealed: badBox }, ctx), null, 'tampered P4 secretbox rejected');
  const e4Parts = sealed.body.split('.');
  const badBody = 'E4.' + e4Parts[1] + '.' + flipB64uByte(e4Parts[2], 3);
  assert.equal(Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: badBody, sealed: sealed.keys[Bob.hash] }, ctx), null, 'tampered E4 body rejected');

  /* Tag-to-enc mismatches fail closed */
  assert.equal(Bob.exp.dmPlain({ enc: 3, sender_hash: Ann.hash, body: sealed.body, sealed: sealed.keys[Bob.hash] }, ctx), null, 'enc=3 rejects E4. body');
  assert.equal(Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: 'E3.' + e4Parts[1] + '.' + e4Parts[2], sealed: sealed.keys[Bob.hash] }, ctx), null, 'enc=4 rejects E3. body');

  /* Edit reseal preserves enc: 4 and E4. */
  const edit = Ann.exp.dmReseal('quantum-safe edited', annMsg);
  assert.ok(edit);
  assert.equal(edit.enc, 4);
  assert.ok(edit.body.startsWith('E4.'));
  assert.equal(Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: edit.body, sealed: sealed.keys[Bob.hash] }, ctx), 'quantum-safe edited');
});

test('mixed active/dormant conversation (enc = 3, E3.) gives P4 to upgraded peer and classical X25519 to dormant peer', async () => {
  const Ann = await makeSeat('ann-mix-secret');
  const Bob = await makeSeat('bob-mix-secret');
  const Cy = await makeSeat('cy-dormant-secret');

  const members = [
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: Ann.pqPub, is_me: 1 },
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: Bob.pqPub },
    { hash: Cy.hash, pubkey: Cy.pub, pq_pubkey: null },
  ];
  const by: Record<string, string> = { [Ann.hash]: Ann.pub, [Bob.hash]: Bob.pub, [Cy.hash]: Cy.pub };
  const ctx = { pubOf: (h: string) => by[h] || null, otherPub: null };

  const sealed = Ann.exp.dmSealFor('mixed group message', members);
  assert.equal(sealed.enc, 3, 'mixed group keeps enc = 3');
  assert.ok(sealed.body.startsWith('E3.'));
  assert.ok(sealed.keys[Ann.hash].startsWith('S3.'));
  assert.ok(sealed.keys[Bob.hash].startsWith('P4.'), 'upgraded peer gets P4 immediately');
  assert.equal(sealed.keys[Cy.hash].length, 96, 'dormant peer gets classical X25519');
  assert.ok(!sealed.keys[Cy.hash].startsWith('P4.') && !sealed.keys[Cy.hash].startsWith('S3.'));

  assert.equal(Ann.exp.dmPlain({ enc: 3, sender_hash: Ann.hash, body: sealed.body, sealed: sealed.keys[Ann.hash] }, ctx), 'mixed group message');
  assert.equal(Bob.exp.dmPlain({ enc: 3, sender_hash: Ann.hash, body: sealed.body, sealed: sealed.keys[Bob.hash] }, ctx), 'mixed group message');
  assert.equal(Cy.exp.dmPlain({ enc: 3, sender_hash: Ann.hash, body: sealed.body, sealed: sealed.keys[Cy.hash] }, ctx), 'mixed group message');

  /* Permanent backward decryption of legacy E1 */
  const e1Nonce = nacl.randomBytes(24);
  const e1Ct = nacl.box(new TextEncoder().encode('legacy pair text'), e1Nonce, b64uDec(Cy.pub), Ann.exp.myDmKeypair().secretKey);
  const e1 = 'E1.' + b64uEnc(e1Nonce) + '.' + b64uEnc(e1Ct);
  assert.equal(Cy.exp.dmPlain({ enc: 1, body: e1 }, { otherPub: Ann.pub }), 'legacy pair text');
});

test('dmRekeyReseal converts classical X25519, S3, and P4 keys to new S3 under newKey', async () => {
  const Ann = await makeSeat('ann-old-key');
  const Bob = await makeSeat('bob-sender-key');
  const newKey = 'ann-brand-new-rotated-key';

  const K1 = nacl.randomBytes(32);
  const K2 = nacl.randomBytes(32);
  const K3 = nacl.randomBytes(32);

  /* 1. Classical X25519 key sealed by Bob to Ann */
  const mixed = Bob.exp.dmSealFor('w1', [
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: null },
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: null },
  ]);
  const classicalForAnn = mixed.keys[Ann.hash];

  /* 2. Existing S3 self-seal under Ann's old key */
  const oldS3 = sealSelfKey(K2, Ann.key, nacl);

  /* 3. P4 X-Wing capsule sealed to Ann's old pq_pubkey */
  const oldP4 = sealPqKey(K3, Ann.pqPub, nacl);

  const next1 = Ann.exp.dmRekeyReseal(classicalForAnn, Bob.pub, newKey);
  const next2 = Ann.exp.dmRekeyReseal(oldS3, null, newKey);
  const next3 = Ann.exp.dmRekeyReseal(oldP4, null, newKey);

  assert.ok(next1 && next1.startsWith('S3.'));
  assert.ok(next2 && next2.startsWith('S3.'));
  assert.ok(next3 && next3.startsWith('S3.'));

  assert.deepEqual(openSelfKey(next1, newKey, nacl), mixed.K);
  assert.deepEqual(openSelfKey(next2, newKey, nacl), K2);
  assert.deepEqual(openSelfKey(next3, newKey, nacl), K3);

  /* Old key can no longer open the rotated S3 seals */
  assert.equal(openSelfKey(next1, Ann.key, nacl), null);
  assert.equal(openSelfKey(next2, Ann.key, nacl), null);
  assert.equal(openSelfKey(next3, Ann.key, nacl), null);
  assert.equal(K1.length, 32);
});

test('publishAndMigrate dual-publishes pubkey+pq_pubkey, migrates legacy classical+P4 rows in batches, and runs once per key', async () => {
  const Ann = await makeSeat('ann-migrate-key');
  const Bob = await makeSeat('bob-migrate-peer');

  const m1 = Bob.exp.dmSealFor('legacy x25519 msg', [
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: null },
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: null },
  ]);
  const K2 = nacl.randomBytes(32);
  const p4 = sealPqKey(K2, Ann.pqPub, nacl);

  /* Build 101 legacy rows across 2 batches (100 in batch 1, 1 in batch 2) plus 1 unopenable row */
  const batch1 = Array.from({ length: 100 }, (_, i) => ({
    msg_id: i + 1,
    sealed: i % 2 === 0 ? m1.keys[Ann.hash] : p4,
    sender_pubkey: i % 2 === 0 ? Bob.pub : null,
  }));
  const batch2 = [
    { msg_id: 101, sealed: p4, sender_pubkey: null },
    { msg_id: 102, sealed: 'bad-unopenable-ciphertext', sender_pubkey: Bob.pub },
  ];

  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  let mykeysCalls = 0;

  const mockFetch = async (url: string, init?: RequestInit): Promise<FetchJsonLike> => {
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    calls.push({ url, body });
    if (url.endsWith('/dm/pubkey')) {
      return { json: async () => ({ ok: true }) };
    }
    if (url.endsWith('/dm/mykeys')) {
      mykeysCalls++;
      assert.equal(body.legacy_only, true);
      assert.equal(body.after_id, mykeysCalls === 1 ? 0 : 100, 'keyset cursor advances to last msg_id of previous batch');
      const keys = mykeysCalls === 1 ? batch1 : mykeysCalls === 2 ? batch2 : [];
      return { json: async () => ({ ok: true, keys }) };
    }
    throw new Error('unexpected url: ' + url);
  };

  const ok = await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: Ann.key,
    pubkey: Ann.pub,
    getActiveKey: () => Ann.key,
    openLegacyKey: (s, sp) => {
      if (s.startsWith('P4.')) return openPqKey(s, Ann.key, nacl);
      if (!sp) return null;
      try {
        const raw = b64uDec(s);
        if (raw.length <= 24) return null;
        const K = nacl.box.open(raw.subarray(24), raw.subarray(0, 24), b64uDec(sp), Ann.exp.myDmKeypair().secretKey);
        return K && K.length === 32 ? K : null;
      } catch {
        return null;
      }
    },
    nacl,
    fetchFn: mockFetch,
    batchDelayMs: 0,
  });
  assert.equal(ok, true);
  await waitForMigration(Ann.key);

  /* Initial /dm/pubkey + batch1 (/dm/mykeys + /dm/pubkey reseal) + batch2 (/dm/mykeys + /dm/pubkey reseal) */
  const pubPosts = calls.filter((c) => c.url.endsWith('/dm/pubkey'));
  assert.equal(pubPosts.length, 3);
  assert.equal(pubPosts[0].body.pubkey, Ann.pub);
  assert.equal(pubPosts[0].body.pq_pubkey, Ann.pqPub);
  assert.equal(pubPosts[0].body.reseal, undefined);

  const reseal1 = pubPosts[1].body.reseal as Array<{ msg_id: number; prev: string; sealed: string }>;
  assert.equal(reseal1.length, 100);
  assert.deepEqual(openSelfKey(reseal1[0].sealed, Ann.key, nacl), m1.K);
  assert.deepEqual(openSelfKey(reseal1[1].sealed, Ann.key, nacl), K2);

  const reseal2 = pubPosts[2].body.reseal as Array<{ msg_id: number; prev: string; sealed: string }>;
  assert.equal(reseal2.length, 1, 'unopenable row 102 skipped without throwing');
  assert.equal(reseal2[0].msg_id, 101);
  assert.equal(reseal2[0].prev, p4);
  assert.deepEqual(openSelfKey(reseal2[0].sealed, Ann.key, nacl), K2);

  /* Idempotent: calling publishAndMigrate again for the same key does not re-run migration */
  const beforeMykeys = mykeysCalls;
  await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: Ann.key,
    pubkey: Ann.pub,
    getActiveKey: () => Ann.key,
    openLegacyKey: () => null,
    nacl,
    fetchFn: mockFetch,
    batchDelayMs: 0,
  });
  await waitForMigration(Ann.key);
  assert.equal(mykeysCalls, beforeMykeys, 'migration runs at most once per identity per session');
});

test('hybridSafetyNumber authenticates both X25519 + X-Wing when upgraded, and matches classical when peer is un-upgraded', async () => {
  const Ann = await makeSeat('ann-sn-secret');
  const Bob = await makeSeat('bob-sn-secret');

  const annHybrid = hybridSafetyNumber(Ann.pub, Bob.pub, Ann.key, Bob.pqPub, nacl);
  const bobHybrid = hybridSafetyNumber(Bob.pub, Ann.pub, Bob.key, Ann.pqPub, nacl);
  assert.match(annHybrid, /^[0-9A-F]{4}(?: [0-9A-F]{4}){4}$/);
  assert.equal(annHybrid, bobHybrid, 'symmetric hybrid safety number');

  /* Substituting either classical pubkey or pq_pubkey changes the safety number */
  const otherSeat = await makeSeat('mallory-sn-secret');
  assert.notEqual(hybridSafetyNumber(Ann.pub, otherSeat.pub, Ann.key, Bob.pqPub, nacl), annHybrid);
  assert.notEqual(hybridSafetyNumber(Ann.pub, Bob.pub, Ann.key, otherSeat.pqPub, nacl), annHybrid);

  /* Fallback when correspondent has no pq_pubkey matches classical X25519 safety number */
  const annFallback = hybridSafetyNumber(Ann.pub, Bob.pub, Ann.key, null, nacl);
  const bobFallback = hybridSafetyNumber(Bob.pub, Ann.pub, Bob.key, null, nacl);
  assert.equal(annFallback, bobFallback);
  assert.notEqual(annFallback, annHybrid, 'upgraded safety number binds pq_pubkey too');

  /* dmNotePqPub + dmVerifyPanel on client/dm-crypto.ts agrees with both modes */
  Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
  assert.ok(Ann.getLastConfirm().includes('Safety number: ' + annFallback + '.'), 'before noting pq_pubkey, matches classical');
  Ann.exp.dmNotePqPub(Bob.pub, Bob.pqPub);
  Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
  assert.ok(Ann.getLastConfirm().includes('Safety number: ' + annHybrid + '.'), 'after noting pq_pubkey, upgrades to hybrid');
});
