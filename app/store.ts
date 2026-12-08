/* The client-side API store (Wave A of the interior campaign): every read
   the views repeat flows through here — a fetch-through memo with TTLs that
   mirror the server's own cache semantics, in-flight dedup so two views
   asking the same question cost one request, and write-through invalidation
   so nothing stale survives an action. The free-tier budget law's second
   half: rapid view hops render from memory instead of drawing keyed reads
   from the shared 15/min bucket.

   Keys default to url + body, so the same keyed POST for two identities can
   never collide. `bypass` skips the cache read (the recent-writer fresh
   path) but still refreshes the entry. `invalidate(prefix)` sweeps every
   key that starts with the prefix; `invalidate()` sweeps all. Counters feed
   the audit gate (a slice that INCREASES requests fails). */

const entries = new Map();     // key -> { at, ttl, json }
const inflight = new Map<string, { p: Promise<unknown>; bypass: boolean }>();
export const metrics = { hits: 0, misses: 0, dedup: 0 };

function now() { return Date.now(); }

/* ---- The disk tier (stale-while-revalidate) ---------------------------------
   Until now this store died with the tab, so every first view of a page paid a
   round trip and showed a placeholder — even a page the reader had opened five
   minutes earlier. Persisting it is what makes a return visit paint in the
   first frame: `peek` answers SYNCHRONOUSLY, before render, and the network
   refreshes behind it.

   WHAT MAY BE WRITTEN is not a caching decision and does not live here — it is
   Domain.Cache.persistable, which refuses every /dm/ read by construction
   because those bodies are end-to-end encrypted and putting their plaintext on
   disk would undo that guarantee at the easiest possible point. Ages are
   classified by Domain.Cache.classify (fresh / stale / expired).

   Everything is keyed by IDENTITY: a different key writes a different store,
   and clearing on logout is a single removeItem — one reader's cached pages can
   never surface for the next person on the device. */
const DISK_PREFIX = 'mc-store:';
let diskKey = '';              // '' until an identity is known: nothing persists
let diskDirty = false;
let diskTimer = 0;

/* The kernel, if this environment has one. Guarded rather than assumed: the
   store is imported directly by unit tests (no window, no localStorage) and it
   also has to survive a half-loaded bundle in a browser. Both cases fall back
   to memory-only behaviour, which is exactly what this store did before. */
const core = (): any => typeof window < 'u' ? (window as any).mcCore : null;
const haveDisk = () => { try { return !!localStorage; } catch { return false; } };
/* No kernel means no persistence: refusing to write is always safe, guessing
   at the rule is not — and the rule here is the DM privacy line. */
const persistable = (key: string) => !!core()?.cachePersistable?.(key);
const classify = (age: number, ttl: number) => core()?.cacheClassify?.(age, ttl) || (age < ttl ? 'fresh' : 'expired');
const diskSlot = () => diskKey ? DISK_PREFIX + diskKey : '';
const stopTimer = () => { if (diskTimer) { clearTimeout(diskTimer); diskTimer = 0; } };

/* Called once the identity hash is known. Loads what was stored for THIS
   identity, dropping anything the current schema cannot read or that has aged
   past the stale horizon. Synchronous by design — it must finish before the
   first view renders, and it is one small localStorage read. */
export function hydrate(identity: string) {
  const id = String(identity || '');
  if (!id || id === diskKey || !haveDisk()) return;
  diskKey = id;
  try {
    const raw = localStorage.getItem(diskSlot());
    if (raw) {
      const blob = JSON.parse(raw);
      if (blob?.v !== core()?.cacheSchema) localStorage.removeItem(diskSlot());
      else {
        const t = now();
        for (const k of Object.keys(blob.e || {})) {
          const e = blob.e[k];
          /* Only fill gaps: anything this tab already fetched is newer than disk. */
          if (e && classify(t - e.at, e.ttl) !== 'expired' && !entries.has(k)) entries.set(k, e);
        }
      }
    }
  } catch { /* unreadable or blocked: the store simply starts empty */ }
  if (entries.size) markDirty();
}

/* Everything a reader keeps is thrown away together. Called on logout, so the
   next person on the device inherits nothing — including an unhydrated tab
   where diskKey has not been bound yet. */
export function forget() {
  stopTimer();
  diskDirty = false;
  try {
    if (haveDisk()) {
      if (diskSlot()) localStorage.removeItem(diskSlot());
      if (typeof localStorage.key === 'function') {
        const ks: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k?.startsWith(DISK_PREFIX)) ks.push(k);
        }
        ks.forEach((k) => localStorage.removeItem(k));
      }
    }
  } catch { /* blocked */ }
  entries.clear();
  inflight.clear();
  diskKey = '';
}

function flushDisk() {
  stopTimer();
  const slot = diskSlot();
  if (!diskDirty || !slot || !haveDisk()) return;
  diskDirty = false;
  try {
    const c = core(), out: Record<string, unknown> = {}, cap = c?.cacheMaxBytes || 524288;
    let bytes = 0;
    /* Newest first, so a cap that bites drops the least useful entries rather
       than whichever the Map happened to yield last. */
    const rows = [...entries].filter(([k]) => persistable(k)).sort((a: any, b: any) => b[1].at - a[1].at);
    for (const [k, e] of rows as any) {
      const line = JSON.stringify(e).length + k.length + 8;
      if (bytes + line > cap) break;
      bytes += line;
      out[k] = e;
    }
    localStorage.setItem(slot, JSON.stringify({ v: c?.cacheSchema, e: out }));
  } catch {
    /* Quota, private mode, a serialisation cycle: persistence is an
       optimisation and must never break a working page. */
    try { localStorage.removeItem(slot); } catch {}
  }
}
function markDirty() {
  if (!diskSlot()) return;
  diskDirty = true;
  if (!diskTimer) {
    /* Debounced: a page that fires six reads writes once. */
    const t = (setTimeout as any)(flushDisk, 1200);
    (t as { unref?: () => void })?.unref?.();
    diskTimer = t;
  }
}

if (typeof window < 'u') window.addEventListener?.('pagehide', flushDisk);
if (typeof document < 'u') document.addEventListener?.('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushDisk();
});

/* The missing primitive: a SYNCHRONOUS look, so a view can render real content
   in its first frame instead of painting a placeholder and replacing it one
   microtask later. Returns null when there is nothing worth showing.
   `stale` tells the caller it should still refresh. */
export function peek(key: string): { json: any; stale: boolean } | null {
  const hit = entries.get(key);
  if (!hit) return null;
  const how = classify(now() - hit.at, hit.ttl);
  if (how === 'expired') { entries.delete(key); return null; }
  return { json: hit.json, stale: how === 'stale' };
}

/* The key a given read would use — the same derivation fetchJson does, exposed
   so a view can peek before it asks. One source, so the two can never drift. */
export const keyFor = (url: string, init?: RequestInit) => url + '|' + ((init?.body || '') as string);

export function invalidate(prefix?: string) {
  for (const m of [entries, inflight]) {
    if (prefix == null) m.clear();
    else for (const k of [...m.keys()]) if (k.startsWith(prefix)) m.delete(k);
  }
  /* Rewrite the disk copy from what survived, or a key just invalidated by a
     write would walk back in on the next load — the exact bug persistence
     invites, and the reason invalidate lives above the disk tier. */
  markDirty();
  flushDisk();
}

/* fetchJson(fetcher, url, init, opts) — fetcher is the caller's own
   transport (comments.js hands its fetchRetry so retry semantics stay
   exactly what they were); opts: { ttl (ms), key, bypass }. Only 2xx JSON
   with ok !== false is cached; refusals and errors pass through uncached so
   a rate-limited answer can never be memoized.

   A THROTTLED read self-heals here, in the one place every cached read
   passes: the server's 429 rides a rolling per-IP minute, so a rapid
   navigator's burst frees tokens within seconds — two quiet waits and
   re-asks turn "Too many requests" from a dead 'could not be loaded' page
   into a briefly-late render. Bounded (each re-ask draws the bucket too);
   past the ladder the refusal reaches the view as before. */
const THROTTLE_WAITS = [1600, 3500];
const throttled = (json: { ok?: boolean; error?: unknown } | null | undefined) =>
  !!(json && json.ok === false && /too many|slow down/i.test(String(json.error || '')));
export function fetchJson(
  fetcher: (url: string, init?: RequestInit) => Promise<Response> | Response,
  url: string,
  init?: RequestInit,
  opts?: { ttl?: number; key?: string; bypass?: boolean },
) {
  const o = opts || {}, ttl = o.ttl ?? 45000, bypass = !!o.bypass, key = o.key || keyFor(url, init);
  const hit = entries.get(key);
  if (!bypass && hit && now() - hit.at < hit.ttl) {
    metrics.hits++;
    return Promise.resolve(hit.json);
  }
  const flying = inflight.get(key);
  if (flying && (!bypass || flying.bypass)) { metrics.dedup++; return flying.p; }
  metrics.misses++;
  /* An answer that breaks a list the wire promises (Domain.Wire) never gets
     here: the shell's fetch wrapper (app/wirecheck.ts) makes its json()
     reject, so it is refused and never cached. */
  const ask = (attempt: number): Promise<any> =>
    Promise.resolve(fetcher(url, init))
      .then((r) => r.json())
      .then((json) => throttled(json) && attempt < THROTTLE_WAITS.length
        ? new Promise((res) => setTimeout(res, THROTTLE_WAITS[attempt])).then(() => ask(attempt + 1))
        : json);
  const drop = () => inflight.get(key)?.p === p ? (inflight.delete(key), 1) : 0;
  const p = ask(0).then((json) => {
    if (drop() && json && json.ok !== false) {
      entries.set(key, { at: now(), ttl, json });
      if (persistable(key)) markDirty();
    }
    return json;
  }, (err) => { drop(); throw err; });
  inflight.set(key, { p, bypass });
  return p;
}
