/* Post-quantum hybrid DM crypto (MLKEM768-X25519 / X-Wing + XSalsa20-Poly1305):
 *   1. Byte-for-byte interoperability with Node 26 W3C WebCrypto 'MLKEM768-X25519'
 *      (raw-seed importKey, JWK .pub, encapsulateBits, decapsulateBits).
 *   2. Pure-PQC (enc = 4, E4., P4. + S3.) and mixed active/dormant (enc = 3,
 *      E3., S3. + P4. + classical X25519) group envelopes, fail-closed tamper
 *      checks, edit resealing, and tag-to-enc mismatch rejection.
 *   3. Turnkey key rotation (dmRekeyReseal over classical, S3, and P4) and
 *      silent background dm_keys migration (publishAndMigrate / waitForMigration).
 *   4. Hybrid safety numbers (both upgraded vs fallback matching classical). */

import { readFileSync } from 'node:fs';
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
  runKeyMigrationBatch,
  waitForMigration,
  verifiedToken,
  isPeerVerified,
  upsertVerifiedEntry,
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
  dmNotePqPub: (id: string | null | undefined, pq: string | null | undefined) => void;
  dmVerified: (other: unknown, otherPubB64?: unknown) => boolean;
  dmVerifyPanel: (other: string, otherPub: string, link: unknown) => void;
  dmE2eBadge: (other?: string, otherPub?: string) => unknown;
  dmPublishAndMigrate: (api: string, forKey: string) => Promise<boolean>;
  ensureNacl: (cb?: () => void) => Promise<unknown>;
}

async function makeSeat(key: string) {
  const state: Record<string, unknown> = { key, myHash: 'h_' + key };
  let lastConfirm = '';
  let confirmNext = false;
  const B: Record<string, unknown> = {
    NACL_SRC: '',
    appConfirm: (msg: string, _opts?: unknown, cb?: (ok: boolean) => void) => {
      lastConfirm = msg;
      if (confirmNext && cb) {
        confirmNext = false;
        cb(true);
      }
    },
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
  return {
    key,
    hash: state.myHash as string,
    state,
    pub,
    pqPub,
    exp,
    getLastConfirm: () => lastConfirm,
    acceptNextConfirm: () => { confirmNext = true; },
  };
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
  Ann.exp.dmNotePqPub(Bob.hash, Bob.pqPub);
  Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
  assert.ok(Ann.getLastConfirm().includes('Safety number: ' + annHybrid + '.'), 'after noting pq_pubkey, upgrades to hybrid');
});

async function withLocalStorage<T>(fn: (store: Map<string, string>) => Promise<T> | T): Promise<T> {
  const store = new Map<string, string>();
  const prev = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    get length() { return store.size; },
    key(i: number) { return Array.from(store.keys())[i] ?? null; },
    getItem(k: string) { return store.has(k) ? store.get(k)! : null; },
    setItem(k: string, v: string) { store.set(String(k), String(v)); },
    removeItem(k: string) { store.delete(String(k)); },
    clear() { store.clear(); },
  };
  try {
    return await fn(store);
  } finally {
    if (prev === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = prev;
  }
}

test('M-7: verifiedToken/isPeerVerified/upsertVerifiedEntry and _pqById bind verification to pubid + keys without breaking pre-PQC upgrades', async () => {
  assert.equal(verifiedToken('bob'), 'bob');
  assert.equal(verifiedToken('bob', 'pubB'), 'bob:pubB');
  assert.equal(verifiedToken('bob', 'pubB', 'pqB'), 'bob:pubB:pqB');

  /* Legacy bare pubid entry stays valid */
  assert.equal(isPeerVerified(['bob'], 'bob', 'pubB', 'pqB'), true);
  /* Pre-PQC verified peer retains verified status when adding pq_pubkey with same pubkey */
  assert.equal(isPeerVerified(['bob:pubB'], 'bob', 'pubB', 'pqB'), true);
  /* Pre-PQC verified peer is invalidated immediately if classical pubkey changes */
  assert.equal(isPeerVerified(['bob:pubB'], 'bob', 'pubEvil', 'pqB'), false);
  /* PQC-verified peer requires BOTH pubkey and pq_pubkey to match (rejects substitution or null downgrade) */
  assert.equal(isPeerVerified(['bob:pubB:pqB'], 'bob', 'pubB', 'pqB'), true);
  assert.equal(isPeerVerified(['bob:pubB:pqB'], 'bob', 'pubEvil', 'pqB'), false);
  assert.equal(isPeerVerified(['bob:pubB:pqB'], 'bob', 'pubB', 'pqEvil'), false);
  assert.equal(isPeerVerified(['bob:pubB:pqB'], 'bob', 'pubB', null), false);

  const up = upsertVerifiedEntry(['alice:pubA', 'bob:pubB'], 'bob', 'pubB', 'pqB');
  assert.deepEqual(up, ['alice:pubA', 'bob:pubB:pqB']);

  await withLocalStorage(async (store) => {
    const Ann = await makeSeat('ann-m7-secret');
    const Bob = await makeSeat('bob-m7-secret');
    const Mallory = await makeSeat('mallory-m7-secret');

    const classicalSn = hybridSafetyNumber(Ann.pub, Bob.pub, Ann.key, null, nacl);
    const hybridSn = hybridSafetyNumber(Ann.pub, Bob.pub, Ann.key, Bob.pqPub, nacl);

    /* Poisoning attempt: Mallory registers Bob's classical pubkey under Mallory's own pubid */
    Ann.exp.dmNotePqPub(Mallory.hash, Mallory.pqPub);
    Ann.exp.dmNotePqPub(Bob.pub, Mallory.pqPub); // even passing Bob.pub as id must not match Bob.hash
    Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
    assert.ok(Ann.getLastConfirm().includes(classicalSn), 'Bob safety number is isolated by pubid, never poisoned by pubkey');

    /* Verify Bob pre-PQC -> stored as bobHash:bobPub */
    Ann.acceptNextConfirm();
    Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
    assert.deepEqual(JSON.parse(store.get('mc-dm-verified')!), [`${Bob.hash}:${Bob.pub}`]);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Bob.pub), true);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Mallory.pub), false, 'pubkey swap clears verified');

    /* Bob later publishes pq_pubkey with same X25519 pubkey -> stays verified */
    Ann.exp.dmNotePqPub(Bob.hash, Bob.pqPub);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Bob.pub), true, 'pre-PQC verification survives peer PQC upgrade');

    /* Verify Bob post-PQC -> stored as bobHash:bobPub:bobPqPub */
    Ann.acceptNextConfirm();
    Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
    assert.ok(Ann.getLastConfirm().includes(hybridSn));
    assert.deepEqual(JSON.parse(store.get('mc-dm-verified')!), [`${Bob.hash}:${Bob.pub}:${Bob.pqPub}`]);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Bob.pub), true);

    /* Changing or clearing Bob's pq_pubkey invalidates PQC-bound verification */
    Ann.exp.dmNotePqPub(Bob.hash, Mallory.pqPub);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Bob.pub), false, 'pq_pubkey substitution invalidates verification');
    Ann.exp.dmNotePqPub(Bob.hash, null);
    assert.equal(Ann.exp.dmVerified(Bob.hash, Bob.pub), false, 'null pq_pubkey downgrade invalidates verification');
    Ann.exp.dmVerifyPanel(Bob.hash, Bob.pub, null);
    assert.ok(Ann.getLastConfirm().includes(classicalSn), 'dmNotePqPub(id, null) deletes cached pq_pubkey');
  });
});

test('L-3: dmOpen rejects enc=4 paired with classical sealed key, and editMsg rejects unencrypted or downgraded edits', async () => {
  const Ann = await makeSeat('ann-l3-secret');
  const Bob = await makeSeat('bob-l3-secret');
  const by: Record<string, string> = { [Ann.hash]: Ann.pub, [Bob.hash]: Bob.pub };
  const ctx = { pubOf: (h: string) => by[h] || null, otherPub: null };

  const pqcMsg = Ann.exp.dmSealFor('pqc message', [
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: Ann.pqPub, is_me: 1 },
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: Bob.pqPub },
  ]);
  const classicalMsg = Ann.exp.dmSealFor('classical message', [
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: null, is_me: 1 },
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: null },
  ]);

  /* Tampered row pairing enc=4 / E4. body with a classical X25519 sealed key */
  assert.equal(
    Bob.exp.dmPlain({ enc: 4, sender_hash: Ann.hash, body: pqcMsg.body, sealed: classicalMsg.keys[Bob.hash] }, ctx),
    null,
    'enc=4 rejects classical X25519 sealed key',
  );

  /* Extract editMsg from client/dm-thread.ts and exercise live downgrade rejection */
  const threadSrc = stripTypeScriptTypes(clientModule('dm-thread'), { mode: 'strip' });
  const editStart = threadSrc.indexOf('editMsg: function (');
  const redactStart = threadSrc.indexOf('redactMsg: function (', editStart);
  assert.ok(editStart > 0 && redactStart > editStart);
  const editFnSrc = threadSrc.slice(editStart + 'editMsg: '.length, redactStart).replace(/,\s*(?:\/\*[\s\S]*?\*\/\s*)?$/, '');

  const makeEditHarness = (initialEnc: number, initialText: string) => {
    let paintedText = initialText;
    let editedMarked = 0;
    const bodyEl = { set textContent(v: string) { if (v === '') paintedText = ''; }, get textContent() { return paintedText; } };
    const bubble = {
      classList: { contains: () => false },
      querySelector: (sel: string) => (sel === '.dm-media' ? null : bodyEl),
    };
    const mm: Record<string, unknown> = { id: '42', enc: initialEnc, body: initialText, _k: pqcMsg.K, sender_hash: Ann.hash };
    const list = { querySelector: () => bubble };
    const localCtx = { byId: { '42': mm }, pubOf: (h: string) => by[h] || null, otherPub: null };
    const editMsg = new Function(
      'list', 'ctx', 'dmPlain', 'dmParseText', 'fillBody', 'dmPaintOg', 'dmMarkEdited',
      'return (' + editFnSrc + ');',
    )(
      list,
      localCtx,
      (m: Record<string, unknown>, c: Record<string, unknown>) => Bob.exp.dmPlain(m, c),
      (t: string) => ({ text: t, og: null }),
      (_el: unknown, t: string) => { paintedText = t; },
      () => {},
      () => { editedMarked++; },
    ) as (msg: Record<string, unknown>) => void;
    return { editMsg, mm, getPaintedText: () => paintedText, getEditedMarked: () => editedMarked };
  };

  const h = makeEditHarness(4, 'original');
  h.editMsg({ id: '42', enc: 0, body: 'plaintext injection' });
  assert.equal(h.getPaintedText(), 'original', 'enc=0 live edit rejected');
  assert.equal(h.getEditedMarked(), 0);

  const downgradedEdit = Ann.exp.dmSealFor('downgraded', [
    { hash: Ann.hash, pubkey: Ann.pub, pq_pubkey: null, is_me: 1 },
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: null },
  ]);
  h.editMsg({ id: '42', enc: 3, body: downgradedEdit.body });
  assert.equal(h.getPaintedText(), 'original', 'enc=4 -> enc=3 downgrade edit rejected');
  assert.equal(h.getEditedMarked(), 0);

  const validEdit = Ann.exp.dmReseal('legit e4 edit', { enc: 4, _k: pqcMsg.K });
  assert.ok(validEdit);
  h.editMsg({ id: '42', enc: validEdit.enc, body: validEdit.body, edited_at: 12345 });
  assert.equal(h.getPaintedText(), 'legit e4 edit');
  assert.equal(h.mm.enc, 4);
  assert.equal(h.getEditedMarked(), 1);
});

test('L-4 & L-5: publishAndMigrate guards against key-switch races and retries after transient errors', async () => {
  const Ann = await makeSeat('ann-l45-secret');
  const Bob = await makeSeat('bob-l45-peer');

  /* L-4: active key mismatch aborts before calling /dm/pubkey */
  let fetchCount = 0;
  const aborted = await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: Ann.key,
    pubkey: Ann.pub,
    getActiveKey: () => 'different-active-key',
    openLegacyKey: () => null,
    nacl,
    fetchFn: async () => {
      fetchCount++;
      return { json: async () => ({ ok: true }) };
    },
    batchDelayMs: 0,
  });
  assert.equal(aborted, false);
  assert.equal(fetchCount, 0, 'does not POST /dm/pubkey when active key already switched');

  /* L-4: client/dm-crypto.ts dmPublishAndMigrate also checks state.key === forKey */
  Ann.state.key = 'other-key';
  assert.equal(await Ann.exp.dmPublishAndMigrate('https://example.test/api/comments', Ann.key), false);
  Ann.state.key = Ann.key;

  /* L-4: key switch mid-flight during /dm/pubkey skips starting migrateLegacyKeys */
  let active = Ann.key;
  let mykeysCalled = 0;
  const midSwitch = await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: Ann.key,
    pubkey: Ann.pub,
    getActiveKey: () => active,
    openLegacyKey: () => null,
    nacl,
    fetchFn: async (url) => {
      if (url.endsWith('/dm/pubkey')) {
        active = 'switched-during-fetch';
        return { json: async () => ({ ok: true }) };
      }
      mykeysCalled++;
      return { json: async () => ({ ok: true, keys: [] }) };
    },
    batchDelayMs: 0,
  });
  assert.equal(midSwitch, false);
  assert.equal(mykeysCalled, 0, 'does not start migration after mid-flight key switch');

  /* L-5: transient /dm/mykeys failure and transient /dm/pubkey reseal failure do NOT mark _migratedKeys complete */
  const retryKey = 'ann-l5-retry-secret';
  const retrySeat = await makeSeat(retryKey);
  const msg = Bob.exp.dmSealFor('needs reseal', [
    { hash: Bob.hash, pubkey: Bob.pub, pq_pubkey: null },
    { hash: retrySeat.hash, pubkey: retrySeat.pub, pq_pubkey: null },
  ]);

  let attempt = 0;
  let resealPosted = false;
  const openLegacy = (s: string, sp: string | null) => {
    if (!sp) return null;
    const raw = b64uDec(s);
    const K = nacl.box.open(raw.subarray(24), raw.subarray(0, 24), b64uDec(sp), retrySeat.exp.myDmKeypair().secretKey);
    return K && K.length === 32 ? K : null;
  };
  const transientFetch = async (url: string, init?: RequestInit): Promise<FetchJsonLike> => {
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    if (url.endsWith('/dm/pubkey')) {
      if (Array.isArray(body.reseal)) {
        if (attempt === 2) return { json: async () => ({ ok: false }) };
        resealPosted = true;
      }
      return { json: async () => ({ ok: true }) };
    }
    if (url.endsWith('/dm/mykeys')) {
      attempt++;
      if (attempt === 1) return { json: async () => ({ ok: false }) };
      return { json: async () => ({ ok: true, keys: [{ msg_id: 7, sealed: msg.keys[retrySeat.hash], sender_pubkey: Bob.pub }] }) };
    }
    throw new Error('unexpected url');
  };

  /* Attempt 1: /dm/mykeys fails -> must NOT mark migrated */
  assert.equal(await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: retryKey,
    pubkey: retrySeat.pub,
    getActiveKey: () => retryKey,
    openLegacyKey: openLegacy,
    nacl,
    fetchFn: transientFetch,
    batchDelayMs: 0,
  }), true);
  await waitForMigration(retryKey);
  assert.equal(attempt, 1);
  assert.equal(resealPosted, false);

  /* Attempt 2: /dm/pubkey reseal fails -> must NOT mark migrated */
  assert.equal(await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: retryKey,
    pubkey: retrySeat.pub,
    getActiveKey: () => retryKey,
    openLegacyKey: openLegacy,
    nacl,
    fetchFn: transientFetch,
    batchDelayMs: 0,
  }), true);
  await waitForMigration(retryKey);
  assert.equal(attempt, 2);
  assert.equal(resealPosted, false);

  /* Attempt 3: succeeds and reseals, then marks migrated */
  assert.equal(await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: retryKey,
    pubkey: retrySeat.pub,
    getActiveKey: () => retryKey,
    openLegacyKey: openLegacy,
    nacl,
    fetchFn: transientFetch,
    batchDelayMs: 0,
  }), true);
  await waitForMigration(retryKey);
  assert.equal(attempt, 3);
  assert.equal(resealPosted, true);

  /* Attempt 4: now truly complete, skips /dm/mykeys */
  await publishAndMigrate({
    api: 'https://example.test/api/comments',
    forKey: retryKey,
    pubkey: retrySeat.pub,
    getActiveKey: () => retryKey,
    openLegacyKey: openLegacy,
    nacl,
    fetchFn: transientFetch,
    batchDelayMs: 0,
  });
  await waitForMigration(retryKey);
  assert.equal(attempt, 3, 'completed migration does not re-run');

  /* Direct runKeyMigrationBatch failure flag check */
  const batchFail = await runKeyMigrationBatch({
    api: 'https://example.test/api/comments',
    forKey: retryKey,
    pubkey: retrySeat.pub,
    getActiveKey: () => 'other',
    openLegacyKey: openLegacy,
    nacl,
    fetchFn: transientFetch,
  });
  assert.equal(batchFail.done, false);
  assert.equal(batchFail.failed, true);
});

test('L-6, L-7, L-8: draft purge on key switch/logout, fresh Turnstile token on 409 roster retry, and gated ICE/identity reset in call.ts', async () => {
  /* L-6: dropKeyCaches in client/comments.ts purges all mc-draft:* entries while preserving unrelated keys */
  await withLocalStorage((store) => {
    store.set('mc-draft:dm:123', 'secret unsent dm');
    store.set('mc-draft:reply:1', 'unsent comment');
    store.set('mc-theme', 'dark');

    const commentsSrc = stripTypeScriptTypes(readFileSync(join(root, 'client', 'comments.ts'), 'utf8'), { mode: 'strip' });
    const start = commentsSrc.indexOf('  function dropKeyCaches()');
    const end = commentsSrc.indexOf('  function clearKey()', start);
    assert.ok(start > 0 && end > start);
    const fn = new Function(
      'window', 'state', 'mcDmBlobs', 'mcPrefsFor', 'mcPubkeyFor',
      commentsSrc.slice(start, end) + '\nreturn dropKeyCaches;',
    )({}, {}, [], 'x', 'y') as () => void;
    fn();

    assert.equal(store.has('mc-draft:dm:123'), false);
    assert.equal(store.has('mc-draft:reply:1'), false);
    assert.equal(store.get('mc-theme'), 'dark');
  });

  const chromeSrc = readFileSync(join(root, 'app', 'appchrome.ts'), 'utf8');
  const logoutBody = chromeSrc.slice(chromeSrc.indexOf('logout() {'), chromeSrc.indexOf('_switch(', chromeSrc.indexOf('logout() {')));
  assert.ok(logoutBody.includes("startsWith('mc-draft:')"), 'appchrome logout() clears mc-draft:* entries');

  /* L-7: 409 roster retry in client/dm-thread.ts fetches a fresh Turnstile token when token was non-empty */
  const threadSrc = clientModule('dm-thread');
  const postStart = threadSrc.indexOf('        function post(');
  const postEnd = threadSrc.indexOf("        send.addEventListener('click'", postStart);
  assert.ok(postStart > 0 && postEnd > postStart);
  const postBlock = threadSrc.slice(postStart, postEnd);
  assert.ok(
    postBlock.includes("(token ? getToken() : Promise.resolve('')).then(function (t2: unknown) { return post(plain, mediaKey, t2, true); })"),
    '409 roster retry must acquire a fresh Turnstile token when initial token was non-empty',
  );

  /* L-8: app/call.ts gates flushIce on CALL.iceArmed and clears myKey/myRoute/myId on !k */
  const callSrc = readFileSync(join(root, 'app', 'call.ts'), 'utf8');
  assert.ok(/iceArmed:\s*false/.test(callSrc), 'freshCall initializes iceArmed: false');
  assert.ok(/if\s*\(\s*!CALL\.iceArmed\s*\|\|\s*!CALL\.iceOut\.length/.test(callSrc), 'flushIce checks CALL.iceArmed');
  assert.ok(/if\s*\(\s*!k\s*\)\s*\{\s*myKey\s*=\s*'';\s*myRoute\s*=\s*'';\s*myId\s*=\s*'';\s*return;\s*\}/.test(callSrc), 'ensureMember resets stale identity vars when logged out');
  const cleanupBody = callSrc.slice(callSrc.indexOf('function cleanup()'), callSrc.indexOf('function report('));
  assert.ok(cleanupBody.includes('CALL.iceArmed = false'), 'cleanup disarms iceArmed');
  const offerOkIdx = callSrc.indexOf("post('/call/offer'");
  const offerEndIdx = callSrc.indexOf('function answer()', offerOkIdx);
  assert.ok(callSrc.slice(offerOkIdx, offerEndIdx).includes('CALL.iceArmed = true; flushIce();'), 'place arms ICE only after /call/offer ok');
  const answerOkIdx = callSrc.indexOf("post('/call/answer'");
  const answerEndIdx = callSrc.indexOf('function onOffer(', answerOkIdx);
  assert.ok(callSrc.slice(answerOkIdx, answerEndIdx).includes('CALL.iceArmed = true; flushIce();'), 'answer arms ICE only after /call/answer ok');
});
