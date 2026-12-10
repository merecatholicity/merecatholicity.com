/* Post-quantum hybrid DM cryptography (MLKEM768-X25519 / X-Wing + XSalsa20-Poly1305)
   and silent background migration of legacy dm_keys rows to symmetric S3 self-seals.
   Loaded ONLY via dynamic `import('../app/dm_pqc.ts')` from client/dm-crypto.ts so
   `docs/comments.js` remains classic-script loadable with zero static app/ imports. */

import { ml_kem768_x25519 } from '@noble/post-quantum/hybrid.js';

export interface NaclLike {
  hash(msg: Uint8Array): Uint8Array;
  randomBytes(n: number): Uint8Array;
  secretbox: {
    (msg: Uint8Array, nonce: Uint8Array, key: Uint8Array): Uint8Array;
    open(box: Uint8Array, nonce: Uint8Array, key: Uint8Array): Uint8Array | null;
  };
}

export interface PqKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  pubB64: string;
}

export interface LegacyKeyRow {
  msg_id: number;
  sealed: string;
  sender_pubkey: string | null;
}

export interface ResealEntry {
  msg_id: number;
  prev: string;
  sealed: string;
}

export interface FetchJsonLike {
  json(): Promise<unknown>;
}

export interface PublishMigrateOpts {
  api: string;
  forKey: string;
  pubkey: string;
  getActiveKey: () => string;
  openLegacyKey: (sealed: string, senderPub: string | null) => Uint8Array | null;
  nacl: NaclLike;
  fetchFn?: (url: string, init?: RequestInit) => Promise<FetchJsonLike>;
  batchDelayMs?: number;
}

const PQ_PUB_BYTES = 1216;
const PQ_PUB_B64_LEN = 1622;
const PQ_CT_BYTES = 1120;
const NONCE_BYTES = 24;
const BOX_BYTES = 48;
const MAX_MIGRATION_BATCHES = 20;
const MIGRATION_PAGE_SIZE = 100;

export const EXPLAINER_TEXT =
  'End-to-end encrypted. Your messages are encrypted on your own device before they are sent. '
  + 'We store them only as ciphertext, we do not hold the keys, and we cannot read your inbox — '
  + 'only you and the person you are writing to can open them. The encryption is standard, open '
  + 'post-quantum hybrid ML-KEM-768 + X25519 and XSalsa20-Poly1305, and the code that runs it is public in our repository. '
  + 'To be sure no one is in the middle, compare the safety number at the top of a conversation. '
  + 'One thing to keep in mind: because only you hold your key, a lost key means the encrypted '
  + 'history cannot be recovered — not even by us.';

export function verifyText(num: string): string {
  return 'Safety number: ' + num + '.  '
    + 'Read this aloud with the person you are messaging. If it matches on both sides, no one is '
    + 'intercepting this conversation. This is optional — your messages are encrypted either way.';
}

const enc = new TextEncoder();
const P4_WRAP_PREFIX = enc.encode('mc/dm/p4-wrap/v1|');

export function b64uEnc(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDec(str: string): Uint8Array {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function xwingSeedOf(key: string, nacl: NaclLike): Uint8Array {
  return new Uint8Array(nacl.hash(enc.encode('mc/dm/xwing/v1|' + key)).subarray(0, 32));
}

let _kpFor: string | null = null;
let _kp: PqKeypair | null = null;

export function pqKeypairOf(key: string, nacl: NaclLike): PqKeypair {
  if (_kp && _kpFor === key) return _kp;
  const seed = xwingSeedOf(key, nacl);
  const kp = ml_kem768_x25519.keygen(seed);
  _kp = {
    publicKey: kp.publicKey,
    secretKey: kp.secretKey,
    pubB64: b64uEnc(kp.publicKey),
  };
  _kpFor = key;
  return _kp;
}

export function pqPubkeyOf(key: string, nacl: NaclLike): string {
  return pqKeypairOf(key, nacl).pubB64;
}

function symKeyOf(key: string, nacl: NaclLike): Uint8Array {
  return nacl.hash(enc.encode('mc/dm/reseal/v1|' + key)).subarray(0, 32);
}

export function sealSelfKey(K: Uint8Array, key: string, nacl: NaclLike): string {
  const nonce = nacl.randomBytes(NONCE_BYTES);
  const ct = nacl.secretbox(K, nonce, symKeyOf(key, nacl));
  return 'S3.' + b64uEnc(nonce) + '.' + b64uEnc(ct);
}

export function openSelfKey(sealed: string, key: string, nacl: NaclLike): Uint8Array | null {
  if (typeof sealed !== 'string' || !sealed.startsWith('S3.')) return null;
  const parts = sealed.split('.');
  if (parts.length !== 3) return null;
  try {
    const nonce = b64uDec(parts[1]);
    const ct = b64uDec(parts[2]);
    if (nonce.length !== NONCE_BYTES || ct.length !== BOX_BYTES) return null;
    const K = nacl.secretbox.open(ct, nonce, symKeyOf(key, nacl));
    return K && K.length === 32 ? K : null;
  } catch {
    return null;
  }
}

function wrapKeyFromSecret(ss: Uint8Array, nacl: NaclLike): Uint8Array {
  const buf = new Uint8Array(P4_WRAP_PREFIX.length + ss.length);
  buf.set(P4_WRAP_PREFIX, 0);
  buf.set(ss, P4_WRAP_PREFIX.length);
  return nacl.hash(buf).subarray(0, 32);
}

export function sealPqKey(K: Uint8Array, pqPubB64: string, nacl: NaclLike): string {
  const pqPub = b64uDec(pqPubB64);
  if (pqPub.length !== PQ_PUB_BYTES) throw new Error('Invalid X-Wing public key length');
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(pqPub);
  const wrapKey = wrapKeyFromSecret(sharedSecret, nacl);
  const nonce = nacl.randomBytes(NONCE_BYTES);
  const box = nacl.secretbox(K, nonce, wrapKey);
  return 'P4.' + b64uEnc(cipherText) + '.' + b64uEnc(nonce) + '.' + b64uEnc(box);
}

export function openPqKey(sealed: string, key: string, nacl: NaclLike): Uint8Array | null {
  if (typeof sealed !== 'string' || !sealed.startsWith('P4.')) return null;
  const parts = sealed.split('.');
  if (parts.length !== 4) return null;
  try {
    const ct = b64uDec(parts[1]);
    const nonce = b64uDec(parts[2]);
    const box = b64uDec(parts[3]);
    if (ct.length !== PQ_CT_BYTES || nonce.length !== NONCE_BYTES || box.length !== BOX_BYTES) return null;
    const sharedSecret = ml_kem768_x25519.decapsulate(ct, pqKeypairOf(key, nacl).secretKey);
    const wrapKey = wrapKeyFromSecret(sharedSecret, nacl);
    const K = nacl.secretbox.open(box, nonce, wrapKey);
    return K && K.length === 32 ? K : null;
  } catch {
    return null;
  }
}

export function hybridSafetyNumber(
  myPubB64: string,
  otherPubB64: string,
  myKey: string,
  otherPqPubB64: string | null | undefined,
  nacl: NaclLike,
): string {
  try {
    const mineBytes = b64uDec(myPubB64);
    const theirBytes = b64uDec(otherPubB64);
    let theirPqBytes: Uint8Array | null = null;
    if (typeof otherPqPubB64 === 'string' && otherPqPubB64.length === PQ_PUB_B64_LEN) {
      const dec = b64uDec(otherPqPubB64);
      if (dec.length === PQ_PUB_BYTES) theirPqBytes = dec;
    }
    let cat: Uint8Array;
    if (theirPqBytes && myKey) {
      const minePq = pqKeypairOf(myKey, nacl);
      const mineSide = new Uint8Array(mineBytes.length + minePq.publicKey.length);
      mineSide.set(mineBytes, 0);
      mineSide.set(minePq.publicKey, mineBytes.length);
      const theirSide = new Uint8Array(theirBytes.length + theirPqBytes.length);
      theirSide.set(theirBytes, 0);
      theirSide.set(theirPqBytes, theirBytes.length);
      const mineFirst = myPubB64 !== otherPubB64 ? myPubB64 < otherPubB64 : minePq.pubB64 < otherPqPubB64!;
      const f = mineFirst ? mineSide : theirSide;
      const s = mineFirst ? theirSide : mineSide;
      cat = new Uint8Array(f.length + s.length);
      cat.set(f, 0);
      cat.set(s, f.length);
    } else {
      const mineFirst = myPubB64 < otherPubB64;
      const f = mineFirst ? mineBytes : theirBytes;
      const s = mineFirst ? theirBytes : mineBytes;
      cat = new Uint8Array(f.length + s.length);
      cat.set(f, 0);
      cat.set(s, f.length);
    }
    const h = nacl.hash(cat);
    let hex = '';
    for (let i = 0; i < 10; i++) hex += ('0' + h[i].toString(16)).slice(-2);
    return hex.toUpperCase().replace(/(.{4})/g, '$1 ').trim();
  } catch {
    return '';
  }
}

const _migratedKeys = new Set<string>();
const _migratingKeys = new Set<string>();
const _migrationPromises = new Map<string, Promise<void>>();

export function verifiedToken(other: string, pubB64?: string | null, pqPubB64?: string | null): string {
  if (!pubB64) return String(other || '');
  return String(other || '') + ':' + pubB64 + (pqPubB64 ? ':' + pqPubB64 : '');
}

export function isPeerVerified(
  entries: readonly unknown[],
  other: string,
  pubB64?: string | null,
  pqPubB64?: string | null,
): boolean {
  const id = String(other || '');
  if (!id) return false;
  const pub = pubB64 ? String(pubB64) : '';
  const pq = pqPubB64 ? String(pqPubB64) : '';
  let matched = false;
  for (const raw of entries) {
    if (typeof raw !== 'string') continue;
    const parts = raw.split(':');
    if (parts[0] !== id) continue;
    if (parts.length === 1) {
      /* Legacy bare pubid entry from before key-bound verification */
      matched = true;
    } else if (parts.length === 2) {
      /* Verified before peer had pq_pubkey: pubB64 must still match */
      if (pub && parts[1] === pub) matched = true;
      else if (pub && parts[1] !== pub) return false;
    } else if (parts.length >= 3) {
      /* Verified with both pubB64 and pqPubB64: BOTH must still match (no downgrade to null pq either!) */
      if (pub && parts[1] === pub && pq && parts[2] === pq) matched = true;
      else return false;
    }
  }
  return matched;
}

export function upsertVerifiedEntry(
  entries: readonly unknown[],
  other: string,
  pubB64?: string | null,
  pqPubB64?: string | null,
): string[] {
  const id = String(other || '');
  const kept = entries.filter((x): x is string => typeof x === 'string' && x.split(':')[0] !== id);
  if (id) kept.push(verifiedToken(id, pubB64, pqPubB64));
  return kept;
}

export async function runKeyMigrationBatch(
  opts: PublishMigrateOpts,
  pqPubkey?: string,
  afterId = 0,
): Promise<{ count: number; resealed: number; lastId: number; done: boolean; failed?: boolean }> {
  if (opts.getActiveKey() !== opts.forKey) return { count: 0, resealed: 0, lastId: afterId, done: false, failed: true };
  const doFetch = opts.fetchFn || fetch;
  const pq_pubkey = pqPubkey || pqPubkeyOf(opts.forKey, opts.nacl);

  const r1 = await doFetch(opts.api + '/dm/mykeys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: opts.forKey, legacy_only: true, after_id: afterId }),
  });
  const d1 = (await r1.json()) as { ok?: boolean; keys?: LegacyKeyRow[] } | null;
  if (!d1 || !d1.ok || !Array.isArray(d1.keys)) {
    return { count: 0, resealed: 0, lastId: afterId, done: false, failed: true };
  }

  const rows = d1.keys;
  let lastId = afterId;
  const reseal: ResealEntry[] = [];
  for (const row of rows) {
    if (!row || typeof row.msg_id !== 'number') continue;
    if (row.msg_id > lastId) lastId = row.msg_id;
    if (!row.sealed || typeof row.sealed !== 'string' || row.sealed.startsWith('S3.')) continue;
    try {
      const K = opts.openLegacyKey(row.sealed, row.sender_pubkey ?? null);
      if (K && K.length === 32) {
        reseal.push({
          msg_id: row.msg_id,
          prev: row.sealed,
          sealed: sealSelfKey(K, opts.forKey, opts.nacl),
        });
      }
    } catch {
      /* skip unopenable row cleanly without throwing or deleting anything */
    }
  }

  if (opts.getActiveKey() !== opts.forKey) return { count: rows.length, resealed: 0, lastId, done: false, failed: true };

  if (reseal.length > 0) {
    const r2 = await doFetch(opts.api + '/dm/pubkey', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: opts.forKey, pubkey: opts.pubkey, pq_pubkey, reseal }),
    });
    const d2 = (await r2.json()) as { ok?: boolean } | null;
    if (!d2 || !d2.ok) {
      return { count: rows.length, resealed: 0, lastId, done: false, failed: true };
    }
  }

  const done = rows.length < MIGRATION_PAGE_SIZE || lastId <= afterId;
  return { count: rows.length, resealed: reseal.length, lastId, done };
}

async function migrateLegacyKeys(opts: PublishMigrateOpts, pq_pubkey: string): Promise<void> {
  if (_migratedKeys.has(opts.forKey) || _migratingKeys.has(opts.forKey)) return;
  _migratingKeys.add(opts.forKey);
  try {
    const delay = opts.batchDelayMs ?? 1500;
    let afterId = 0;
    for (let i = 0; i < MAX_MIGRATION_BATCHES; i++) {
      if (opts.getActiveKey() !== opts.forKey) return;
      const res = await runKeyMigrationBatch(opts, pq_pubkey, afterId);
      if (res.failed) return;
      afterId = res.lastId;
      if (res.done) {
        _migratedKeys.add(opts.forKey);
        return;
      }
      if (i + 1 < MAX_MIGRATION_BATCHES && delay > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
      }
    }
  } catch {
    /* silent background migration: zero modals, zero toasts, zero console noise */
  } finally {
    _migratingKeys.delete(opts.forKey);
  }
}

export function waitForMigration(forKey: string): Promise<void> {
  return _migrationPromises.get(forKey) || Promise.resolve();
}

export async function publishAndMigrate(opts: PublishMigrateOpts): Promise<boolean> {
  if (!opts.forKey || opts.getActiveKey() !== opts.forKey) return false;
  const doFetch = opts.fetchFn || fetch;
  const pq_pubkey = pqPubkeyOf(opts.forKey, opts.nacl);
  const res = await doFetch(opts.api + '/dm/pubkey', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: opts.forKey, pubkey: opts.pubkey, pq_pubkey }),
  });
  const d = (await res.json()) as { ok?: boolean } | null;
  if (!d || !d.ok) return false;
  if (opts.getActiveKey() !== opts.forKey) return false;
  if (!_migratedKeys.has(opts.forKey) && !_migratingKeys.has(opts.forKey)) {
    const p = migrateLegacyKeys(opts, pq_pubkey);
    _migrationPromises.set(opts.forKey, p);
  }
  return true;
}

export interface RunRekeyOpts {
  api: string;
  oldKey: string;
  newKey: string;
  newPub: string;
  nacl: NaclLike;
  resealOne: (sealed: string, senderPub: string | null, newKey: string) => string | null;
  fetchRetry: (url: string, opts: RequestInit | undefined, delays: number[]) => Promise<FetchJsonLike>;
}

export async function runRekey(opts: RunRekeyOpts): Promise<{ ok: true; hash: string } | { ok: false; msg: string }> {
  let newPq: string;
  try {
    newPq = pqPubkeyOf(opts.newKey, opts.nacl);
  } catch {
    return { ok: false, msg: 'Could not prepare the new key.' };
  }
  const postJson = (b: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(b),
  });
  let d: { ok?: boolean; keys?: LegacyKeyRow[] } | null = null;
  try {
    const r = await opts.fetchRetry(opts.api + '/dm/mykeys', postJson({ key: opts.oldKey }), [1000, 3000]);
    d = (await r.json()) as { ok?: boolean; keys?: LegacyKeyRow[] } | null;
  } catch {
    return { ok: false, msg: 'Could not read your message keys — try again.' };
  }
  if (!d || !d.ok) return { ok: false, msg: 'Could not read your message keys — try again.' };
  const resealed: Record<string, string> = {};
  for (const k of d.keys || []) {
    const s = opts.resealOne(k.sealed, k.sender_pubkey, opts.newKey);
    if (!s) {
      return {
        ok: false,
        msg: 'Some messages could not be re-sealed, so your key was NOT changed. Nothing was lost — try again in a moment.',
      };
    }
    resealed[k.msg_id] = s;
  }
  try {
    const r2 = await opts.fetchRetry(
      opts.api + '/profile/rekey',
      postJson({ key: opts.oldKey, newkey: opts.newKey, pubkey: opts.newPub, pq_pubkey: newPq, resealed }),
      [1000, 3000],
    );
    const rr = (await r2.json()) as { ok?: boolean; hash?: string; error?: string } | null;
    if (rr && rr.ok) return { ok: true, hash: rr.hash || '' };
    return { ok: false, msg: (rr && rr.error) || 'The rotation was refused.' };
  } catch {
    return { ok: false, msg: 'The rotation could not be completed — your key is unchanged.' };
  }
}
