/* app/push.ts — keep a member's push subscription on the server's CURRENT
   VAPID key, on every app open (2026-09-17).

   A browser push subscription is bound to the applicationServerKey it was made
   with. When the worker's VAPID pair is rotated (it was, the same day, after
   the env disclosure), every existing subscription is left on the dead key:
   the push service refuses the worker's pushes (401/403, counted `failed`, not
   `dead`, so nothing is pruned) and the member silently stops being notified.
   The repair used to live only in the Settings element, which a member mounts
   by opening Settings — most never do. It now runs from the shell once per
   document, after first paint, and the Settings element calls the same code.

   What it does, and only when the member turned notifications on HERE
   (`mc-push-owner` is this identity) with the permission still granted:
     · the subscription is on the served key → nothing (no write, ever);
     · it is on another key → unsubscribe it, unregister its token, subscribe
       on the served key, register the new token;
     · the browser refuses to subscribe without a user gesture (WebKit may) →
       the attempt waits for the member's next real tap or key press anywhere
       in the app, where subscribe() is started synchronously inside the
       handler so the gesture still counts. No toggle, no prompt: the
       permission was already granted.
   A half-done move is remembered in `mc-push-resub` (the identity), so a
   member who closes the app before that tap is repaired on the next open.
   One read (`/push/vapid-key`, cacheable, unmetered) per open, and only for a
   member who has push on — never a poller. Dependencies come in as `PushEnv`
   so tests/js/push_heal.test.ts drives it with no browser. */

const API = '/api/comments';

export type SubLike = {
  options?: { applicationServerKey?: ArrayBuffer | null } | null;
  toJSON(): unknown;
  unsubscribe(): Promise<boolean>;
};
export type PushManagerLike = {
  getSubscription(): Promise<SubLike | null>;
  subscribe(o: { userVisibleOnly: boolean; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<SubLike>;
};
export type PushEnv = {
  key(): string;                                      // the identity key in storage
  owner(): string;                                    // mc-push-owner: who turned push on, on THIS device
  pending(): string;                                  // mc-push-resub: an unfinished move, by identity
  setPending(v: string): void;
  permission(): string;                               // Notification.permission
  pushManager(): Promise<PushManagerLike | null>;     // null when no service worker stands
  getJson(url: string): Promise<{ ok?: boolean; key?: string } | null>;
  postJson(url: string, body: unknown): Promise<{ ok?: boolean } | null>;
  onNextGesture(run: () => void): void;               // once, on a real tap or key press
  healed(): void;                                     // a move finished outside the caller's await
};
export type HealResult = 'skipped' | 'current' | 'rotated' | 'deferred' | 'failed';

/* Pure synchronous FIPS 180-4 SHA-256 over UTF-8, used to derive the
   non-secret local push ownership tag without touching SubtleCrypto. */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_INIT = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const h = SHA256_INIT.slice();
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return h.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

export function pushOwnerTag(key: string): string {
  if (!key) return '';
  if (/^pt1:[0-9a-f]{32}$/.test(key)) return key;
  return 'pt1:' + sha256HexSync('mc/push-owner/v1|' + key).slice(0, 32);
}

export const AUTH_CHANNEL = 'mc-auth';
export function broadcastLogout(): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_CHANNEL);
      ch.postMessage({ type: 'logout', at: Date.now() });
      ch.close();
    }
  } catch { /* unsupported or blocked */ }
}

/* The standard VAPID applicationServerKey decoder: base64url → raw bytes. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}
export function sameBytes(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

async function register(env: PushEnv, key: string, sub: SubLike): Promise<boolean> {
  const res = await env.postJson(API + '/push/register',
    { key, platform: 'web', token: JSON.stringify(sub.toJSON()) }).catch(() => null);
  return !!(res && res.ok);
}

let inflight: Promise<HealResult> | null = null;

/* Single-flight: the shell's boot and an opening Settings sheet may both ask. */
export function healPushSubscription(env: PushEnv): Promise<HealResult> {
  if (!inflight) inflight = heal(env).finally(() => { inflight = null; });
  return inflight;
}

async function heal(env: PushEnv): Promise<HealResult> {
  const key = env.key();
  if (!key || env.permission() !== 'granted') return 'skipped';
  const tag = pushOwnerTag(key);
  const owner = env.owner();
  if (owner !== tag && owner !== key) return 'skipped';
  const pm = await env.pushManager().catch(() => null);
  if (!pm) return 'skipped';
  const sub = await pm.getSubscription().catch(() => null);
  const rawPending = env.pending();
  const pending = rawPending === tag || rawPending === key;
  if (!sub && !pending) return 'skipped';        // push is off here, or was never moved by us
  const served = await env.getJson(API + '/push/vapid-key').catch(() => null);
  if (!served || !served.ok || !served.key) return 'failed';
  const want = urlBase64ToUint8Array(served.key);

  if (sub) {
    const raw = sub.options && sub.options.applicationServerKey;
    const have = raw ? new Uint8Array(raw) : null;
    if (!have) return 'skipped';                 // cannot tell which key it holds: the toggle decides
    if (sameBytes(have, want)) {
      /* on the right key; if an earlier move subscribed but never registered, finish it */
      if (pending && (await register(env, key, sub))) env.setPending('');
      return 'current';
    }
    /* the key rotated: the old subscription is dead weight — take it down first
       (a subscribe on a new key beside a live one is refused) and remember the
       move is unfinished until the new token is registered */
    env.setPending(tag);
    const oldToken = JSON.stringify(sub.toJSON());
    try { await sub.unsubscribe(); } catch (e) { /* the new subscribe still decides */ }
    env.postJson(API + '/push/unregister', { key, token: oldToken }).catch(() => null);
  }

  try {
    const fresh = await pm.subscribe({ userVisibleOnly: true, applicationServerKey: want });
    if (await register(env, key, fresh)) env.setPending('');
    return 'rotated';
  } catch (e) {
    /* refused without a gesture: finish on the member's next tap, starting
       subscribe() inside the handler itself so the activation is still live */
    env.onNextGesture(() => {
      if (env.key() !== key) return;
      pm.subscribe({ userVisibleOnly: true, applicationServerKey: want })
        .then((fresh) => {
          if (env.key() !== key) return false;
          return register(env, key, fresh);
        })
        .then((ok) => { if (ok) { env.setPending(''); env.healed(); } })
        .catch(() => { /* the next open tries again: mc-push-resub still stands */ });
    });
    return 'deferred';
  }
}

/* The browser's side of PushEnv, and the once-per-document start. Called by the
   shell after it registers the service worker; never from a page boot. */
export function browserPushEnv(): PushEnv {
  const get = (k: string) => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  const readTag = (storageKey: string): string => {
    const v = get(storageKey);
    if (!v) return '';
    if (/^pt1:[0-9a-f]{32}$/.test(v)) return v;
    const migrated = pushOwnerTag(v);
    try { localStorage.setItem(storageKey, migrated); } catch (e) { /* blocked */ }
    return migrated;
  };
  return {
    key: () => get('mc-comment-key'),
    owner: () => readTag('mc-push-owner'),
    pending: () => readTag('mc-push-resub'),
    setPending: (v) => { try { if (v) localStorage.setItem('mc-push-resub', pushOwnerTag(v)); else localStorage.removeItem('mc-push-resub'); } catch (e) { /* blocked */ } },
    permission: () => (typeof Notification !== 'undefined' ? Notification.permission : 'default'),
    pushManager: async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return reg ? (reg.pushManager as unknown as PushManagerLike) : null;
    },
    getJson: (url) => fetch(url).then((r) => r.json()),
    postJson: (url, body) => fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then((r) => r.json()),
    onNextGesture: (run) => {
      /* the events that grant transient activation: a touch ends with pointerup
         (pointerdown only counts for a mouse), a mouse press, a key */
      const kinds = ['pointerup', 'mousedown', 'keydown'];
      const once = () => { kinds.forEach((k) => document.removeEventListener(k, once, true)); run(); };
      kinds.forEach((k) => document.addEventListener(k, once, true));
    },
    /* an open Settings sheet re-reflects its toggle when a deferred move lands */
    healed: () => { document.dispatchEvent(new CustomEvent('mc-push-healed')); },
  };
}

export function installPushHeal(): void {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  const go = () => { healPushSubscription(browserPushEnv()).catch(() => { /* never in the reader's way */ }); };
  const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(go, { timeout: 5000 });
  else setTimeout(go, 2000);
}
