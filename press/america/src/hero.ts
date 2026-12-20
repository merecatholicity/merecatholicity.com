// The home page's film: the press's name and the frieze inked in five seconds, from the pencil draft to bold
// ink, ONCE, and it stops on the ink (owner, 2026-12-20). The still (the pencil draft, the film's own first
// frame, an alpha mask of the words) is what paints first, and what stays for anyone who should not get
// motion, or whose connection is too slow for it.
//
// The film streams as HLS (static/american/video/hero-v1/: master.m3u8 and four sizes, 142p to 568p, each
// in five 2 second segments that start on a key frame):
// - Safari, and every browser on an iPhone or iPad, plays the playlist itself (given the one size's own
//   playlist, chosen below);
// - elsewhere hls.js (its light build, a chunk of its own, fetched only now) plays it through Media
//   Source Extensions;
// either way the size is chosen once, from the screen and the connection: never larger than the picture
// needs, a step down on a phone, and never one the link cannot carry (the browser's own estimate of it, at
// half, against what each size really averages). hls.js may then step DOWN if the link fails it, never up
// (a film that changed size midway would show it). The first frame needs only the first 2 second segment,
// fetched in parallel with the hls.js file itself.
//
// The still stays, and no video is fetched at all, when: the visitor asks for reduced motion or less data
// (Save-Data), the connection reports itself 2G or slower than half a megabit, or it takes a round trip
// over a second and a half. If the film is going to play but the connection proves too slow after all (no
// frame within 8 seconds, or the picture stalling for good), it is dropped for the rest of the visit: the
// video goes, hls.js is destroyed and the element emptied, leaving the still.
//
// The film starts at once when the home view is drawn (src/app.ts has waited for the load and an idle
// moment before it hydrates), pauses when off screen or in a hidden tab, and goes on when it is seen again.
// It ends on its last frame, the bold drawing, and is never played again. The site is a single page app,
// and the film must not restart each time the visitor comes back to the home page: leaving home PARKS the
// player (the same <video>, its hls.js and its buffer, paused in a hidden holder outside the drawn page),
// and the home view drawn again takes it back in place of its fresh placeholder, resuming from the frame it
// stopped at, with no new request, no re-fade and no new listeners. A parked player is let go after ten
// minutes, when reduced motion is switched on, or on a fatal error (then it is the still).
//
// The wrapper (.hero-art) carries every state as data-film for the stylesheet to read: "waiting" (the view's
// own, until the player is here), "loading", "playing", "ended", "still". Nothing else in hero.ts writes the
// page: Lit draws the view, and its video element may change its classes here alone.
import type Hls from 'hls.js';
import { StallWatch } from './stall.ts';

const still = matchMedia('(prefers-reduced-motion: reduce)');

// /?hero=debug: the film says what it is doing in the console (its state, why it stayed a still, the size
// it chose, each stall).
const debug = new URLSearchParams(location.search).get('hero') === 'debug';
const say = (...what: unknown[]) => { if (debug) console.info('[hero film]', ...what); };

/** Every state the film is in, on its wrapper (`.hero-art`, `data-film`): the stylesheet reads it. */
type Film = 'waiting' | 'loading' | 'playing' | 'ended' | 'still';

interface Connection { saveData?: boolean; effectiveType?: string; downlink?: number; rtt?: number }
const connection = (): Connection | undefined => (navigator as Navigator & { connection?: Connection }).connection;

/** The ladder (static/american/video/hero-v1/master.m3u8), by height, its width at that height (the film is
    1920 x 568), and what each size averages in kilobits a second (the master playlist's AVERAGE-BANDWIDTH), to
    choose before the playlist has been fetched. */
const HEIGHTS = [142, 284, 426, 568];
const WIDTHS = [480, 960, 1440, 1920];
const AVERAGE_KBPS = [146, 371, 729, 1188];
const START_WITHIN_MS = 8_000;      // no frame by then: the connection is too slow
const STALLS_ALLOWED = 2;           // lasting stalls (src/stall.ts) beyond this: too slow

/** Why the film should not be fetched at all here, or '' when it may be. */
function reasonForStill(): string {
    const c = connection();
    if (still.matches) return 'reduced motion';
    if (c?.saveData) return 'save-data';
    if (c?.effectiveType && /(^|-)2g$/.test(c.effectiveType)) return '2g';
    if (c?.downlink !== undefined && c.downlink > 0 && c.downlink < 0.5) return 'slow link';
    if (c?.rtt !== undefined && c.rtt > 1500) return 'high latency';
    return '';
}

/** What the link can carry for this film, in kilobits a second: half of what the browser reports (the page
    shares it), or a guess where it reports nothing (Safari, Firefox). */
function usableKbps(): number {
    const c = connection();
    const mbps = c?.downlink || (c?.effectiveType === '3g' ? 0.8 : c?.effectiveType === '4g' ? 4 : 3);
    return mbps * 1000 * 0.5;
}

/** The size to play, an index into HEIGHTS: what the picture needs on this screen (the video fills the frame,
    cropped), 426p at most on a phone, and none the link cannot carry. */
function wanted(video: HTMLVideoElement): number {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const fills = video.clientWidth * dpr;
    let want = WIDTHS.findIndex(w => w >= fills);
    if (want < 0) want = WIDTHS.length - 1;
    let cap = WIDTHS.length - 1;
    if (innerWidth < 700) cap = 2;
    const carry = AVERAGE_KBPS.reduce((best, kbps, i) => (kbps <= usableKbps() ? i : best), 0);
    return Math.min(want, cap, carry);
}

/** Fetch what the first frame needs, at once and beside the hls.js file (all the names are the ladder's),
    so by the time hls.js asks for them they are in the browser's cache. */
function warm(url: string, height: number) {
    const sized = url.replace(/master\.m3u8$/, `${height}p/`);
    for (const u of [url, `${sized}index.m3u8`, `${sized}init.mp4`, `${sized}seg-0.m4s`]) {
        fetch(u).then(r => r.arrayBuffer()).catch(() => {});
    }
}

/** The wrapper the element's every state is put on. */
const wrapperOf = (video: HTMLVideoElement) => video.closest<HTMLElement>('.hero-art');

interface Active {
    video: HTMLVideoElement; art: HTMLElement; hls?: Hls; timer?: number; watch: StallWatch; stop: () => void;
    /** The film's state (data-film on the wrapper). */
    film: Film;
    /** The film is over: it holds its last frame and is never played again. */
    ended: boolean;
    /** The stream has been chosen and asked for (the player started). */
    started?: boolean; begin?: () => void;
    /** Out of the page, in the hidden holder, paused; and the timer that lets it go in the end. */
    parked?: boolean; parkTimer?: number;
    /** Play it if it may be seen (after it is put back). */
    resume: () => void;
}
let active: Active | null = null;
/** The connection proved too slow, or the stream failed: the still for the rest of this visit. */
let abandoned = false;
const PARK_MS = 10 * 60 * 1000;
let holderEl: HTMLElement | undefined;
const holder = () => holderEl ??= Object.assign(document.body.appendChild(document.createElement('div')), { id: 'hero-park', hidden: true });
let hlsjs: Promise<typeof Hls | null> | undefined;

/** hls.js, in its light build: esbuild gives a dynamic import a chunk of its own, so no page fetches it
    before the film needs it, and no tag in the page names it. hls.js keeps the types of its whole class at
    the package's root (its "light" export names no declaration file), so the import says its own. */
const load = () => hlsjs ??= (import(/* hls.js's light build: the class below, its own file */
    'hls.js/light' as string) as Promise<{ default: typeof Hls }>).then(
    module => (module.default.isSupported() ? module.default : null),
    () => null);

/** Put the film's state on its wrapper: the one thing the CSS (site.css) reads. */
function setFilm(a: Active, film: Film) {
    a.film = film;
    a.art.setAttribute('data-film', film);
}

/** Leave the still: the video goes, hls.js is destroyed and the element emptied. */
function giveUp(a: Active, why = '', permanent = false) {
    if (active !== a) return;
    if (permanent) abandoned = true;
    say('gave up:', why || 'unspecified', 'state was', a.film, a.parked ? '(parked)' : '');
    clearTimeout(a.timer);
    clearTimeout(a.parkTimer);
    a.watch.stop();
    a.video.classList.remove('on');
    a.video.pause();
    a.hls?.destroy();
    a.hls = undefined;
    a.video.removeAttribute('src');
    a.video.load();
    setFilm(a, 'still');
    a.stop();
    if (a.parked) a.video.remove();
    active = null;
}

const fullyBuffered = (v: HTMLVideoElement) => v.buffered.length > 0 && v.buffered.end(v.buffered.length - 1) >= (v.duration || Infinity) - 0.2;

/** The visitor is leaving the home page: take the player out of the page, paused, before the page is
    redrawn (call it ahead of the new view). The same element goes to a hidden holder in one task, so
    the browser does not treat it as removed; nothing decodes or loads while it is there. */
export function parkHero(root: ParentNode) {
    const a = active;
    if (!a || a.parked || !root.contains(a.video)) return;
    a.parked = true;
    a.watch.stop();
    a.video.pause();
    holder().append(a.video);
    if (a.hls && !fullyBuffered(a.video)) a.hls.stopLoad();     // a film still arriving waits, too
    a.parkTimer = window.setTimeout(() => giveUp(a, 'parked for ten minutes'), PARK_MS);
    say('parked at', a.video.currentTime.toFixed(2));
}

/** The home view is drawn again: its fresh placeholder gives way to the parked player, which goes on from
    the frame it stopped at (already `on`, so nothing re-fades), or holds its last frame if it had ended. */
function unpark(a: Active, slot: HTMLVideoElement, art: HTMLElement) {
    clearTimeout(a.parkTimer);
    a.parked = false;
    a.art = art;
    slot.replaceWith(a.video);                                  // one task: not removed, not reset
    setFilm(a, a.film);
    if (a.hls && !fullyBuffered(a.video)) a.hls.startLoad(a.video.currentTime);
    if (!a.started) a.begin?.();
    else if (!a.ended) a.resume();
    say('resumed at', a.video.currentTime.toFixed(2));
}

/** Start the home page's film (if this page has one and the connection and the visitor allow it), or put the
    parked one back. Run after each view is drawn. Lit draws a view in a task of its own, so this waits for
    that task: the view is then in the page, and the film finds its placeholder (or the one the visitor left). */
export function heroFilm(root: ParentNode) {
    queueMicrotask(() => settle(root));
}

function settle(root: ParentNode) {
    const video = root.querySelector<HTMLVideoElement>('video.hero-video[data-hls]');
    if (!video) {
        if (active && !active.parked && !active.video.isConnected) giveUp(active, 'removed from the page');
        return;
    }
    const art = wrapperOf(video);
    if (!art) return;
    if (active) {
        if (active.video === video) return;                     // the player in its own view, drawn as it is
        // The view was drawn again (leaving it and coming back, or the page growing under the reader), and
        // its fresh placeholder is here to take the player back.
        if (still.matches || reasonForStill()) giveUp(active, reasonForStill() || 'reduced motion');
        else unpark(active, video, art);
        return;
    }
    const reason = abandoned ? 'too slow earlier in this visit' : reasonForStill();
    if (reason) { art.setAttribute('data-film', 'still'); say('still:', reason); return; }
    art.setAttribute('data-film', 'waiting');
    video.muted = true;
    video.loop = false;                                         // the film plays once

    const stopers: (() => void)[] = [];
    const a: Active = {
        video, art, film: 'waiting', ended: false,
        watch: new StallWatch({
            allowed: STALLS_ALLOWED,
            stuck: () => video.readyState < 3 && !video.paused,
            tooSlow: () => giveUp(a, 'stalled too often', true),
        }),
        stop: () => stopers.forEach(f => f()),
        resume: () => {},
    };
    active = a;
    const on = <T extends EventTarget>(target: T, type: string, fn: EventListener, options?: AddEventListenerOptions) => {
        target.addEventListener(type, fn, options);
        stopers.push(() => target.removeEventListener(type, fn));
    };

    const start = async () => {
        if (active !== a) return;
        if (a.parked) { a.begin = () => void start(); return; }  // the visitor left before the film began
        a.started = true;
        if (!video.isConnected || still.matches || reasonForStill()) return giveUp(a, reasonForStill() || 'reduced motion or removed');
        setFilm(a, 'loading');
        a.timer = window.setTimeout(() => giveUp(a, `no frame within ${START_WITHIN_MS / 1000} s`, true), START_WITHIN_MS);
        on(video, 'playing', () => {
            clearTimeout(a.timer);
            a.watch.playing();
            if (a.ended) return;                                // a late frame after the end never un-ends it
            const first = a.film !== 'playing';
            setFilm(a, 'playing');
            video.classList.add('on');
            if (first) say('playing', video.videoWidth + 'x' + video.videoHeight, 'via', a.hls ? 'hls.js' : 'native HLS');
        });
        // Once, it holds its last frame (the bold drawing) and is never played again.
        on(video, 'ended', () => {
            a.ended = true;
            clearTimeout(a.timer);
            a.watch.stop();
            setFilm(a, 'ended');
            say('ended');
        });
        on(video, 'waiting', () => { if (a.film === 'playing') { say('waiting at', video.currentTime.toFixed(2)); a.watch.waiting(); } });
        const url = video.dataset.hls!;
        // What the first frame needs is fetched now, beside the hls.js file, not one after the other.
        warm(url, HEIGHTS[wanted(video)]);
        // The size is chosen once, from the screen and the link, so the native player is given that
        // size's own playlist, not the master.
        const playNative = () => {
            video.src = url.replace(/master\.m3u8$/, `${HEIGHTS[wanted(video)]}p/index.m3u8`);
            say('native HLS,', video.src);
            video.play().catch(() => {});
        };
        const native = video.canPlayType('application/vnd.apple.mpegurl') !== '';
        // Safari, and every browser on an iPhone or iPad (all Apple's engine), play HLS themselves.
        // Chrome now does too, but it starts at the smallest size and picks no better, so hls.js plays it there.
        if (native && /Apple/.test(navigator.vendor)) return playNative();
        const HlsJs = await load();
        if (active !== a || !video.isConnected) return giveUp(a);
        if (!HlsJs) { say('hls.js unavailable', native ? '(native HLS instead)' : ''); return native ? playNative() : giveUp(a, 'no hls.js and no native HLS', true); }
        const hls = new HlsJs({
            autoStartLoad: false,
            enableWorker: false,                        // fragmented MP4 needs no transmuxing: no worker, no blob: worker
            // A first guess from the browser's own estimate of the link, when it has one.
            abrEwmaDefaultEstimate: (connection()?.downlink || 5) * 1_000_000 * 0.8,
            maxBufferLength: 12,                        // the whole film (5 s) is fetched at once
            backBufferLength: Infinity,                 // it stays buffered: a return to home fetches nothing
        });
        a.hls = hls;
        hls.on(HlsJs.Events.ERROR, (_, error) => { say('hls error', error.type, error.details, error.fatal ? '(fatal)' : ''); if (error.fatal) giveUp(a, `hls ${error.details}`, true); });
        hls.once(HlsJs.Events.MEDIA_ATTACHED, () => hls.loadSource(url));
        hls.once(HlsJs.Events.MANIFEST_PARSED, () => {
            // The size chosen from the screen and the link, in the playlist's own figures: the largest
            // that is no taller than the picture needs and averages less than the link can carry.
            const target = HEIGHTS[wanted(video)], kbps = usableKbps();
            let level = 0;
            hls.levels.forEach((l, i) => { if (l.height <= target && (l.averageBitrate || l.bitrate) / 1000 <= kbps) level = i; });
            say('level', hls.levels[level]?.height + 'p of', hls.levels.map(l => l.height + 'p').join(', '), 'for a', video.clientWidth + 'x' + video.clientHeight, 'box on about', Math.round(kbps * 2 / 100) / 10, 'Mbps');
            // It starts there and may only step DOWN if the link fails it: a film that moved up midway
            // would show a change of quality.
            hls.startLevel = level;
            hls.autoLevelCapping = level;
            hls.startLoad(0);
            if (!a.ended) video.play().catch(() => {});
        });
        hls.attachMedia(video);
    };
    a.begin = () => void start();

    // The home view is drawn, the page loaded, and the browser idle: src/app.ts waits for all three before
    // it hydrates, so the film starts now rather than later.
    if (debug) say('starting', HEIGHTS[wanted(video)] + 'p', 'for a', video.clientWidth + 'x' + video.clientHeight, 'box');
    ('requestIdleCallback' in window ? requestIdleCallback(() => void start(), { timeout: 1500 }) : setTimeout(() => void start(), 100));

    // Paused whenever it cannot be seen: off screen, or in a hidden tab. An ended film is never started again.
    let visible = true;
    const sync = () => {
        if (a.ended) return;
        if (!video.src && !a.hls) return;
        if (visible && !document.hidden && !still.matches) video.play().catch(() => {});
        else video.pause();
    };
    a.resume = () => { visible = true; sync(); };   // put back in the page: the observer then says what is true
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); });
    seen.observe(video);
    stopers.push(() => seen.disconnect());
    on(document, 'visibilitychange', sync);
    on(still, 'change', () => { if (still.matches) giveUp(a); });
}
