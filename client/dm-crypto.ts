/* The DM crypto: the nacl loader, base64url, the identity's X25519 pair, the pair's box (E1) and envelope v2's sealed content key (E3), safety numbers and the verified set, the E2E explainer and badge.
   Split out of client/dm.ts on 2026-09-16 (the six DM factories); every declaration
   moved verbatim. Names from the boot and the other modules are bound in bind(). */
import type { Boot } from './boot';
type DmPqc = typeof import('../app/dm_pqc.ts');

export function installDmCrypto(B: Boot) {
  /* Names this module takes from the boot — the root's helpers and the other
     modules' exports — bound in bind() once every module is installed, so
     order of installation never matters and every body reads as it did. */
  let NACL_SRC: string;
  let appConfirm: (msg: any, opts: any, cb: any) => any;
  let el: (tag: string, cls?: string | null, text?: string | number | null) => any;
  let state: Record<string, any>;

  var _naclP: any = null;
  var _pqc: DmPqc | null = null;
  var _pqById: Record<string, string> = {};

  function ensureNacl(cb?: () => void): Promise<any> {
    var ready = (window.nacl && _pqc)
      ? Promise.resolve(window.nacl)
      : (_naclP || (_naclP = Promise.all([
        window.nacl ? Promise.resolve(window.nacl) : new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = NACL_SRC;
          s.async = true;
          s.onload = function () { if (window.nacl) resolve(window.nacl); else reject(new Error('nacl')); };
          s.onerror = function () { reject(new Error('nacl load failed')); };
          document.head.appendChild(s);
        }),
        _pqc ? Promise.resolve(_pqc) : import('../app/dm_pqc.ts').then(function (mod) { _pqc = mod; return mod; }),
      ]).then(function (res) { return res[0]; }, function (err) { _naclP = null; throw err; })));
    if (typeof cb === 'function') ready.then(function () { cb(); }, function () {});
    return ready;
  }

  function dmB64uEnc(bytes: any) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function dmB64uDec(str: any) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* Keypair from the identity secret, cached until the key changes. SHA-512 of a
     domain-separated copy of the secret gives a 32-byte curve25519 seed (the
     secret is already 256-bit uniform, so this is a clean PRF); tweetnacl clamps
     it internally when it computes the public half. */
  var _dmKP: any = null, _dmKPFor: any = null;

  function dmClearKeys() {
    if (_dmKP && _dmKP.secretKey && _dmKP.secretKey.fill) {
      try { _dmKP.secretKey.fill(0); } catch (e) {}
    }
    _dmKP = null;
    _dmKPFor = null;
  }

  function myDmKeypair() {
    if (_dmKP && _dmKPFor === state.key) return _dmKP;
    var seed = nacl.hash(new TextEncoder().encode('mc/dm/x25519/v1|' + state.key)).subarray(0, 32);
    _dmKP = nacl.box.keyPair.fromSecretKey(new Uint8Array(seed));
    _dmKPFor = state.key;
    return _dmKP;
  }

  function dmEncrypt(plaintext: any, otherPubB64: any) {
    var kp = myDmKeypair();
    var nonce = nacl.randomBytes(24);
    var ct = nacl.box(new TextEncoder().encode(plaintext), nonce, dmB64uDec(otherPubB64), kp.secretKey);
    return 'E1.' + dmB64uEnc(nonce) + '.' + dmB64uEnc(ct);
  }

  function dmDecrypt(blob: any, otherPubB64: any) {
    if (typeof blob !== 'string' || blob.slice(0, 3) !== 'E1.' || !otherPubB64) return null;
    var parts = blob.split('.');
    if (parts.length !== 3) return null;
    try {
      var pt = nacl.box.open(dmB64uDec(parts[2]), dmB64uDec(parts[1]), dmB64uDec(otherPubB64), myDmKeypair().secretKey);
      return pt ? new TextDecoder().decode(pt) : null;
    } catch (e) { return null; }
  }

  /* ---- Envelope v2 (2026-09-13; Domain.Dm.encSealed = 3): a random content key
     K per message. The body is K's secretbox ("E3.<nonce>.<ct>"); K itself is
     boxed once per member — to each member's published X25519 key, from my own
     — and rides beside the body as `keys` (the server hands each reader only
     their own `sealed`). A member added later has no key for earlier words; a
     member who left has none for later ones. The same primitives and the same
     library as E1 (X25519 / XSalsa20-Poly1305), so a pair is sealed the same
     way a group is — one road. K is kept on the message (m._k) so an edit
     re-seals under it and every member's key still opens the new words. ---- */
  function dmSealKeyTo(K: any, pubB64: any) {
    var n = nacl.randomBytes(24);
    var box = nacl.box(K, n, dmB64uDec(pubB64), myDmKeypair().secretKey);
    var out = new Uint8Array(24 + box.length);
    out.set(n, 0); out.set(box, 24);
    return dmB64uEnc(out);
  }

  function dmOpenKey(sealedB64: any, senderPubB64: any) {
    if (!sealedB64) return null;
    /* An `S3.` self-seal (from a key rotation, client/../routes/rekey.ts): K
       wrapped to ME under a symmetric key derived from my account key — no
       sender, so it opens without a sender pubkey. */
    if (typeof sealedB64 === 'string' && sealedB64.slice(0, 3) === 'S3.') return dmOpenSelfKey(sealedB64, state.key);
    /* A `P4.` post-quantum hybrid X-Wing capsule wrapped to my X-Wing pubkey —
       asymmetric KEM to me, so it also opens without a sender pubkey. */
    if (typeof sealedB64 === 'string' && sealedB64.slice(0, 3) === 'P4.') {
      var pqc = typeof _pqc !== 'undefined' ? _pqc : null;
      return pqc ? pqc.openPqKey(sealedB64, state.key, nacl) : null;
    }
    if (!senderPubB64) return null;
    try {
      var raw = dmB64uDec(sealedB64);
      if (raw.length <= 24) return null;
      var K = nacl.box.open(raw.subarray(24), raw.subarray(0, 24), dmB64uDec(senderPubB64), myDmKeypair().secretKey);
      return K && K.length === 32 ? K : null;
    } catch (e) { return null; }
  }

  /* ---- Key rotation (the P0 chain's last piece): the X25519 keypair and the
     re-seal symmetric key both derive from the account key, so a NEW key needs
     both derived from IT, not from state.key. These take the key explicitly. ---- */
  function dmKeypairOf(key: string) { return nacl.box.keyPair.fromSecretKey(new Uint8Array(nacl.hash(new TextEncoder().encode('mc/dm/x25519/v1|' + key)).subarray(0, 32))); }

  /* Open an S3 self-seal with the symmetric key of `key`. */
  function dmOpenSelfKey(sealedB64: string, key: string) {
    var pqc = typeof _pqc !== 'undefined' ? _pqc : null;
    return pqc ? pqc.openSelfKey(sealedB64, key, nacl) : null;
  }

  /* The new X25519 and X-Wing public keys to publish for a rotation. */
  function dmNewPubkey(newKey: string) { return dmB64uEnc(dmKeypairOf(newKey).publicKey); }
  function dmNewPqPubkey(newKey: string): string { return _pqc ? _pqc.pqPubkeyOf(newKey, nacl) : ''; }
  function dmMyPqPubkey(): string { return _pqc && state.key ? _pqc.pqPubkeyOf(state.key, nacl) : ''; }
  function dmPublishAndMigrate(api: string, forKey: string): Promise<boolean> {
    if (!_pqc || !forKey || state.key !== forKey) return Promise.resolve(false);
    return _pqc.publishAndMigrate({
      api: api,
      forKey: forKey,
      pubkey: dmB64uEnc(dmKeypairOf(forKey).publicKey),
      getActiveKey: function () { return String(state.key || ''); },
      openLegacyKey: function (s: string, sp: string | null) { return dmOpenKey(s, sp); },
      nacl: nacl,
    });
  }

  /* Re-seal one sealed key for a rotation: open K with the CURRENT (old) key —
     a box from a sender, a P4 X-Wing capsule, or a prior S3 self-seal — then
     wrap K to myself under the NEW key's symmetric key. */
  function dmRekeyReseal(sealedB64: string, senderPubB64: string | null, newKey: string) {
    var K = dmOpenKey(sealedB64, senderPubB64);
    return _pqc && K && K.length === 32 ? _pqc.sealSelfKey(K, newKey, nacl) : null;
  }
  function dmRunRekey(
    api: string,
    oldKey: string,
    newKey: string,
    fetchRetry: (url: string, opts: RequestInit | undefined, delays: number[]) => Promise<Response>,
  ): Promise<{ ok: true; hash: string } | { ok: false; msg: string }> {
    if (!_pqc) return Promise.resolve({ ok: false, msg: 'Could not load encryption — try again.' });
    let newPub: string;
    try { newPub = dmNewPubkey(newKey); } catch { return Promise.resolve({ ok: false, msg: 'Could not prepare the new key.' }); }
    return _pqc.runRekey({ api, oldKey, newKey, newPub, nacl, resealOne: dmRekeyReseal, fetchRetry });
  }

  function dmSealBody(plaintext: any, K: any) {
    var n = nacl.randomBytes(24);
    var ct = nacl.secretbox(new TextEncoder().encode(String(plaintext)), n, K);
    return 'E3.' + dmB64uEnc(n) + '.' + dmB64uEnc(ct);
  }

  function dmOpenBody(blob: any, K: any) {
    var tag = typeof blob === 'string' ? blob.slice(0, 3) : '';
    if (!K || (tag !== 'E3.' && tag !== 'E4.')) return null;
    var parts = blob.split('.');
    if (parts.length !== 3) return null;
    try {
      var pt = nacl.secretbox.open(dmB64uDec(parts[2]), dmB64uDec(parts[1]), K);
      return pt ? new TextDecoder().decode(pt) : null;
    } catch (e) { return null; }
  }

  /* Seal a plaintext for these members — me among them, so I can read my own
     word back — under a fresh K. What /dm/send takes: the body, the keys by
     hash; K rides back on the echo. A member without a published key gets no
     key (the caller refuses the send before this). */
  function dmSealFor(plaintext: any, members: any) {
    var K = nacl.randomBytes(32);
    var keys: any = {};
    var pqc = typeof _pqc !== 'undefined' ? _pqc : null;
    var legacy = !pqc;
    (members || []).forEach(function (mm: any) {
      if (!mm || !mm.hash) return;
      if (pqc && (mm.is_me || mm.hash === state.myHash)) keys[mm.hash] = pqc.sealSelfKey(K, state.key, nacl);
      else if (pqc && mm.pq_pubkey) keys[mm.hash] = pqc.sealPqKey(K, mm.pq_pubkey, nacl);
      else if (mm.pubkey) { keys[mm.hash] = dmSealKeyTo(K, mm.pubkey); legacy = true; }
    });
    var enc = legacy ? 3 : 4;
    var raw = dmSealBody(plaintext, K);
    return { body: enc === 4 ? 'E4.' + raw.slice(3) : raw, keys: keys, K: K, enc: enc };
  }

  /* Open a sealed word from my seat: my K (served beside the word as `sealed`,
     or in a live frame's `keys` map) under the SENDER's key, then the body. */
  function dmOpen(m: any, ctx: any) {
    var want = Number(m.enc || 0) === 4 ? 'E4.' : 'E3.';
    if (typeof m.body !== 'string' || m.body.slice(0, 3) !== want) return null;
    if (!m._k) {
      var sealed = m.sealed || (m.keys && m.keys[state.myHash]) || null;
      if (want === 'E4.' && (typeof sealed !== 'string' || (sealed.slice(0, 3) !== 'P4.' && sealed.slice(0, 3) !== 'S3.'))) return null;
      m._k = dmOpenKey(sealed, ctx.pubOf ? ctx.pubOf(m.sender_hash) : null);
    }
    return dmOpenBody(m.body, m._k);
  }

  /* The plaintext of a word, whichever envelope it wears: E1 with the pair's
     key, E3/E4 with mine. Null when it cannot be opened. */
  function dmPlain(m: any, ctx: any) {
    var e = Number(m.enc || 0);
    if (e === 1) return dmDecrypt(m.body, ctx.otherPub);
    if (e === 3 || e === 4) return dmOpen(m, ctx);
    return null;
  }

  /* Re-seal an edit: a sealed word under the SAME K (the keys stand). What
     /dm/edit takes. A pair's E1 word from before the envelope has no K and is
     never re-sealed (the wire refuses E1 since 2026-10-07): null. */
  function dmReseal(plaintext: any, m: any) {
    if (m._k) {
      var e = Number(m.enc || m._enc || 0) === 4 ? 4 : 3;
      var b = dmSealBody(plaintext, m._k);
      return { body: e === 4 ? 'E4.' + b.slice(3) : b, enc: e };
    }
    return null;
  }

  function dmSafetyNumber(other: unknown, otherPubB64: any) {
    return _pqc && state.key
      ? _pqc.hybridSafetyNumber(dmB64uEnc(myDmKeypair().publicKey), String(otherPubB64 || ''), String(state.key), _pqById[String(other || '')] || null, nacl)
      : '';
  }

  function dmNotePqPub(id: string | null | undefined, pqPubB64: string | null | undefined): void {
    if (!id) return;
    if (pqPubB64) _pqById[id] = pqPubB64;
    else delete _pqById[id];
  }

  /* Which correspondents this browser has marked "safety number verified". */
  var DM_VERIFIED = 'mc-dm-verified';

  function dmVerifiedSet() { try { var a = JSON.parse(localStorage.getItem(DM_VERIFIED) as string); return Array.isArray(a) ? a : []; } catch (e) { return []; } }

  function dmVerified(other: any, otherPubB64?: unknown) {
    var id = String(other || ''), pub = String(otherPubB64 || ''), pq = _pqById[id] || '', ok = false, a = dmVerifiedSet();
    if (!id) return false;
    for (var i = 0; i < a.length; i++) {
      var p = String(a[i] || '').split(':');
      if (p[0] !== id) continue;
      if (p.length === 1) ok = true;
      else if (!pub || p[1] !== pub || (p[2] && p[2] !== pq)) return false;
      else ok = true;
    }
    return ok;
  }

  function dmMarkVerified(other: any, otherPubB64?: unknown) {
    var id = String(other || ''), pub = String(otherPubB64 || ''), pq = _pqById[id] || '';
    if (!id) return;
    var a = dmVerifiedSet().filter(function (x: unknown) { return String(x || '').split(':')[0] !== id; });
    a.push(pub ? id + ':' + pub + (pq ? ':' + pq : '') : id);
    try { localStorage.setItem(DM_VERIFIED, JSON.stringify(a)); } catch (e) {}
  }

  function dmE2eExplainer() {
    var show = function () { if (_pqc) appConfirm(_pqc.EXPLAINER_TEXT, { okLabel: 'Got it', cancelLabel: 'Close' }, function () {}); };
    if (_pqc) show(); else ensureNacl(show);
  }

  function dmVerifyPanel(other: any, otherPubB64: any, link: any) {
    var show = function () {
      if (!_pqc) return;
      appConfirm(_pqc.verifyText(dmSafetyNumber(other, otherPubB64)), { okLabel: 'Mark verified', cancelLabel: 'Close' }, function (ok: any) {
        if (ok) { dmMarkVerified(other, otherPubB64); if (link) link.textContent = '✓ verified'; }
      });
    };
    if (_pqc && window.nacl) show(); else ensureNacl(show);
  }

  /* The quiet "🔒 End-to-end encrypted" badge, shared by the inbox and the thread
     view: the honest explainer one tap away, and — when a specific correspondent
     is in view — the optional safety-number verify. No PIN, no friction. */
  function dmE2eBadge(other?: any, otherPubB64?: any) {
    var e2e = el('p', 'dm-e2e');
    e2e.appendChild(document.createTextNode('🔒 End-to-end encrypted · '));
    var how = el('a', null, 'how it works');
    how.href = '#';
    how.addEventListener('click', function (ev: any) { ev.preventDefault(); dmE2eExplainer(); });
    e2e.appendChild(how);
    if (other && otherPubB64) {
      e2e.appendChild(document.createTextNode(' · '));
      var v = el('a', null, dmVerified(other, otherPubB64) ? '✓ verified' : 'verify');
      v.href = '#';
      v.addEventListener('click', function (ev: any) { ev.preventDefault(); dmVerifyPanel(other, otherPubB64, v); });
      e2e.appendChild(v);
    }
    return e2e;
  }

  function bind() {
    NACL_SRC = B.NACL_SRC;
    appConfirm = B.appConfirm;
    el = B.el;
    state = B.state;
  }
  function run() { /* nothing of this module ran at the boot's top level */ }
  return { bind, run, exports: { dmB64uDec, dmB64uEnc, dmClearKeys, dmE2eBadge, dmE2eExplainer, dmMyPqPubkey, dmNewPqPubkey, dmNewPubkey, dmNotePqPub, dmPlain, dmPublishAndMigrate, dmReseal, dmRekeyReseal, dmRunRekey, dmSealFor, dmVerified, dmVerifyPanel, ensureNacl, myDmKeypair } };
}
