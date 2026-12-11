/* Badges everywhere (2026-09-12): the Inbox count and the bell are the
   SHELL's — refreshed on every page the moment a live frame says something
   changed, and on every reconnect. Before this the refresh lived inside the
   per-page classic boot (client/dm.ts, client/profile.ts), which runs only on
   the platform pages: a member on Home, in the Bible reader or in a book had
   the socket open (the "badges everywhere" contract of app/live.ts) but
   nobody listening — a friend's message lit nothing until the next platform
   page (the owner's report). The caches are the ones the chrome reads
   (mc-dm-unread, mc-notif-unread: {n, at}); a write dispatches mc-badge and
   every bar repaints. Two triggers, both event-driven — never a poller:
     · a `dm` frame not for the thread on screen (that thread appends the
       word itself and pings seen) → the Inbox count, and one bell sound;
     · a `notification` frame, unless the notifications list is open (it
       reloads itself and marks read) → the bell count, and the sound;
     · mc-live-resync (the socket reopened after a hidden or idle spell —
       frames it missed are not replayed) → both, when their cache is stale.
   The classic client's own live handlers defer to this when it stands.
   Only ever for a member (a key in storage); one read per trigger, debounced,
   on the shared read budget like any keyed read. */
const API = '/api/comments';
const DM_CACHE = 'mc-dm-unread', NOTIF_CACHE = 'mc-notif-unread', TTL = 90000;

function readKey(): string {
  try { return localStorage.getItem('mc-comment-key') || ''; } catch (e) { return ''; }
}
function cacheGet(name: string): { n: number; at: number } | null {
  try { return JSON.parse(localStorage.getItem(name) as string) || null; } catch (e) { return null; }
}
function cacheSet(name: string, n: number) {
  try { localStorage.setItem(name, JSON.stringify({ n: n, at: Date.now() })); } catch (e) { /* storage blocked: the bars read 0 */ }
  document.dispatchEvent(new CustomEvent('mc-badge', { detail: { from: 'shell', which: name === DM_CACHE ? 'dm' : 'notif', n: n } }));
}
function openThreadWith(): string {
  try {
    if ((location.pathname.split('/').pop() || '') !== 'messages.html') return '';
    return String(new URLSearchParams(location.search).get('dm') || '');
  } catch (e) { return ''; }
}
/* The conversation on screen by its id (messages.html?t=<id>, 2026-09-13):
   the door every frame names since 0016; ?dm=<hash> stands for a pair's room
   not yet made. */
function openThreadId(): number {
  try {
    if ((location.pathname.split('/').pop() || '') !== 'messages.html') return 0;
    return Math.floor(Number(new URLSearchParams(location.search).get('t')) || 0);
  } catch (e) { return 0; }
}
function notifListOpen(): boolean {
  try { return new URLSearchParams(location.search).get('notifications') === '1'; } catch (e) { return false; }
}

export function installBadges() {
  if ((window as any).mcBadges) return;
  const timers: Record<string, any> = { dm: 0, notif: 0 };
  let lastBell = 0;
  function bell() {
    /* one sound per burst — a message and its bell row arrive as two frames */
    const now = Date.now();
    if (now - lastBell < 1500) return;
    lastBell = now;
    try { if (window.mcSound) window.mcSound.play('bell'); } catch (e) { /* silent */ }
  }
  /* `wait` is the debounce a live frame wants (a message and its bell arrive as
     two frames); the boot asks with no wait, because until the answer lands the
     bar shows no badge at all. */
  function refresh(which: string, wait = 300) {
    const key = readKey();
    if (!key) return;
    clearTimeout(timers[which]);
    timers[which] = setTimeout(() => {
      const path = which === 'dm' ? '/dm/unread' : '/notifications/unread';
      const name = which === 'dm' ? DM_CACHE : NOTIF_CACHE;
      fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) })
        .then((r) => r.json())
        .then((d: any) => { if (d && d.ok && typeof d.unread === 'number') cacheSet(name, d.unread); })
        .catch(() => { /* the next frame or the next page settles it */ });
    }, wait);
  }
  function stale(name: string) {
    const c = cacheGet(name);
    if (!c) return true;
    const age = Date.now() - (Number(c.at) || 0);
    return window.mcCore && window.mcCore.cacheBadgeShows ? !window.mcCore.cacheBadgeShows(age) : age >= TTL;
  }
  /* A count the chrome may not paint (older than its TTL — Domain.Cache.badgeShows,
     the one rule both halves read) is asked for AT ONCE on a fresh open: the
     bar carries no badge until it lands, so the wait is what the reader sees.
     One read per open, none per soft navigation (the shell installs once) and
     none at all when the stored number is still fresh. */
  function askIfUnpaintable() {
    if (!readKey()) return;
    if (stale(DM_CACHE)) refresh('dm', 0);
    if (stale(NOTIF_CACHE)) refresh('notif', 0);
  }
  document.addEventListener('mc-live', (ev: any) => {
    const m = ev.detail;
    if (!m || !readKey()) return;
    if (m.t === 'dm') {
      if (m.thread_id && openThreadId() === Number(m.thread_id)) return;   // the conversation on screen takes it
      if (m.from && openThreadWith() === m.from) return;   // a pair's room not yet made, by its other
      bell(); refresh('dm');
    } else if (m.t === 'dm-sync' && (m.kind === 'read' || m.kind === 'clear')) {
      refresh('dm');
    } else if (m.t === 'notification') {
      if (notifListOpen()) return;   // the list reloads itself and marks read
      bell(); refresh('notif');
    }
  });
  document.addEventListener('mc-live-resync', () => {
    if (!readKey()) return;
    if (stale(DM_CACHE)) refresh('dm');
    if (stale(NOTIF_CACHE)) refresh('notif');
  });
  /* the fresh open asks now; an identity that arrives later is caught by the
     socket's own mc-live-resync above, which refreshes whatever is stale */
  askIfUnpaintable();
  (window as any).mcBadges = {
    refresh,
    set: (which: string, n: number) => cacheSet(which === 'dm' ? DM_CACHE : NOTIF_CACHE, n),
  };
}
