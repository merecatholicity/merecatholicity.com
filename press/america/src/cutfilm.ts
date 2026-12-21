// The masthead's name, the footer's mark and the strip closing the home page (owner, 2026-12-20) are each
// inked once, from the pencil to the
// bold ink of the books, in five seconds, as the reader comes to them; every other drawing stays its pencil
// sketch (owner, the same day: "keep pencil sketches for everything else"). The pencil stays what the page
// draws (a mask over the ink), and is the film's own first frame: the film lies over it in the same box, so
// the swap is invisible, and it stays where the pencil stays when there is no film to play. Every pencil
// below the first screen (data-pencil) is fetched only as it nears the screen.
//
// A film is made only when its drawing nears the screen (nothing is fetched for a drawing the reader never
// goes near), starts when at least 60% of it is in view, pauses whenever it leaves view (scrolled past quickly
// too) or the tab is hidden, and goes on from that frame when it returns, and ends on its last frame, the
// ink: it never loops, never reverses and is never played again.
// It is the sibling after the drawing, never a child: the mask would cut the video too.
//
// A filmed drawing never goes back to pencil for the rest of the visit (owner, 2026-12-20): once it has inked, that
// drawing is ink everywhere it appears, on this page and on every page hopped to, one drawn anew included. It
// is drawn in ink from the film's own still (`<base>-ink.webp`, its last frame as a mask over the ink), and
// only a reload starts over. The inked drawings are kept by their data-film, in memory, for the page load.
//
// Every film comes in two sizes: the full one (`<base>.mp4`) and one half its width and height (
// `<base>-sm.mp4`). The drawing's data-film-w is the full film's pixel width, and the small one plays when the
// drawing needs no more than half of that on this screen, or the connection is slow. The still is fetched
// when the film is made, so it is here when the film ends.
//
// Anyone who asks for reduced motion, or whose connection asks to save data, gets the pencil alone, and no
// film at all. A phone (src/phone.ts) gets no film either: site.css draws each of these drawings in its ink
// still from the first paint. The site is a single page app and this runs after every draw: a drawing's film is kept when the
// page is drawn again, and one that has inked is drawn in ink and left as it is.
import { PHONE } from "./phone.ts";

interface Cut {
    /** The film's element; made when the drawing nears the screen. */
    video?: HTMLVideoElement;
    /** The film is over, or could not play: the drawing is never played again. */
    done: boolean;    /** The film has painted a frame (its first `playing`), and so may cover the pencil. */
    on: boolean;
    /** At least 60% of the drawing is in view, and the tab is not hidden: the film should run. */
    seen: boolean;
}

interface Connection { saveData?: boolean; effectiveType?: string; downlink?: number }
const connection = (): Connection | undefined => (navigator as Navigator & { connection?: Connection }).connection;

const cuts = new WeakMap<HTMLElement, Cut>();
/** The drawings that have inked this page load, by their data-film: they are ink wherever they are drawn. */
/** The drawings with a film: an element whose data-film names one. (The hero's .hero-art keeps its film's
 *  state in a data-film of its own, a word, never a file: src/hero.ts.) */
const FILMS = '[data-film$=".mp4"]';
const inked = new Set<string>();
const still = matchMedia("(prefers-reduced-motion: reduce)");
const phone = matchMedia(PHONE);
/** The films' small size: the slow links and the small drawings. */
const SLOW_TYPES = ["slow-2g", "2g", "3g"];
/** The smallest downlink below which the small film plays, whatever the screen. */
const SLOW_DOWNLINK = 1.5;
/** The still of a film (its last frame, the ink), as a mask for the ink. */
const ink = (src: string) => src.replace(/\.mp4$/, "-ink.webp");

/** Draw an element in its ink: the still masks the ink, in the drawing's own box. */
function inkNow(el: HTMLElement, src: string) {
    el.style.setProperty("--inked", `url("${ink(src)}")`);
    el.classList.add("inked");
    el.classList.remove("inking");
}

/** The drawing is near enough the screen to fetch its film. */
const near = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
        near.unobserve(e.target);
        make(e.target as HTMLElement, cuts.get(e.target as HTMLElement));
    }
}, { rootMargin: "300px 0px" });

/** The drawing's pencil (its CSS mask) is fetched only once it nears the screen: site.css withholds it until
 *  .near. Watched from the first moment the module runs, not after the page's hydration, so a drawing already
 *  near the first screen is not left blank for long; and again after every draw. */
const pencil = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
        pencil.unobserve(e.target);
        e.target.classList.add("near");
    }
}, { rootMargin: "600px 0px" });
const pencils = (root: ParentNode) => root.querySelectorAll<HTMLElement>("[data-pencil]").forEach(el => {
    if (!el.classList.contains("near")) pencil.observe(el);
});
pencils(document);

/** The drawing is in view enough to play its film, and stops playing when it goes. */
const inView = new IntersectionObserver(entries => {
    for (const e of entries) {
        const c = cuts.get(e.target as HTMLElement);
        if (!c) continue;
        c.seen = e.isIntersecting;
        run(c);
    }
}, { threshold: 0.6 });

/** Play the film when it may be seen, and pause it otherwise. An ended film is never started again. */
function run(c: Cut) {
    if (!c.video) return;
    if (c.seen && !c.done && !document.hidden) c.video.play().catch(() => {});
    else c.video.pause();
}

/** The file to play: the small one where the drawing is small on this screen or the connection is slow. */
function fileFor(el: HTMLElement, src: string): string {
    const c = connection();
    const slow = SLOW_TYPES.includes(c?.effectiveType ?? "") || (c?.downlink !== undefined && c.downlink < SLOW_DOWNLINK);
    const needed = el.getBoundingClientRect().width * Math.min(devicePixelRatio || 1, 3);
    return slow || needed <= Number(el.dataset.filmW) / 2 ? src.replace(/\.mp4$/, "-sm.mp4") : src;
}

/** The film is over: the drawing is ink from now on. The film holds its last frame until the ink, the same
 *  picture, is decoded and painted under it, then fades out over it and goes: removed any sooner, the strip
 *  under the books showed a blank flash while its ink mask was still decoding (owner, 2026-12-20: "no
 *  flash"). An ink still that will not load leaves the film on its last frame, which is the ink too. */
function finish(el: HTMLElement, c: Cut) {
    const src = el.dataset.film;
    c.done = true;
    near.unobserve(el);
    inView.unobserve(el);
    if (!src) return;
    const pic = new Image();
    pic.src = ink(src);
    pic.decode().then(() => {
        inked.add(src);
        inkNow(el, src);
        // The other drawings of this film, on this page and not yet started, are ink from now too.
        for (const other of document.querySelectorAll<HTMLElement>(FILMS)) {
            const o = cuts.get(other);
            if (other !== el && other.dataset.film === src && !o?.video) {
                cuts.set(other, { done: true, on: false, seen: false });
                inkNow(other, src);
            }
        }
        // Two frames: the ink is painted under the film before the film starts to fade.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const video = c.video;
            if (!video) return;
            c.on = false;
            video.classList.remove("on");
            const gone = () => { video.remove(); if (c.video === video) c.video = undefined; };
            video.addEventListener("transitionend", gone, { once: true });
            setTimeout(gone, 600);                              // no transition (reduced motion, a hidden tab)
        }));
    }, () => {});
}

/** Make the drawing's film, beside it, and put it to the view's observer. */
function make(el: HTMLElement, c: Cut | undefined) {
    // not the page's any more (another drawn over it), or inked already, or made: no film
    if (!c || c.done || c.video) return;
    const src = el.dataset.film;
    if (!src) return;
    new Image().src = ink(src);                                 // the ink, fetched now, here when the film ends
    const video = document.createElement("video");
    video.className = "cut-film";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.disablePictureInPicture = true;
    video.setAttribute("disableremoteplayback", "");
    video.setAttribute("aria-hidden", "true");
    video.loop = false;
    video.src = fileFor(el, src);
    c.video = video;
    el.after(video);
    // The film is only shown once it has a frame: until then the pencil is what is there.
    video.addEventListener("playing", () => {
        if (c.on) return;
        c.on = true;
        video.classList.add("on");
        el.classList.add("inking");
    });
    video.addEventListener("ended", () => finish(el, c));
    // No film (a missing file, a codec the browser cannot play): the pencil stays, and the film goes. It is
    // not made again, and it is not inked: a drawing whose film is missing keeps its pencil.
    video.addEventListener("error", () => {
        c.done = true;
        near.unobserve(el);
        inView.unobserve(el);
        video.remove();
        c.video = undefined;
        c.on = false;
        el.classList.remove("inking");
    });
    inView.observe(el);
}

/** Every film now in the page, by its drawing. */
const each = (fn: (el: HTMLElement, c: Cut) => void) => {
    for (const el of document.querySelectorAll<HTMLElement>(FILMS)) {
        const c = cuts.get(el);
        if (c) fn(el, c);
    }
};

// A hidden tab pauses every film, and showing it again plays the ones in view, from where they stopped.
document.addEventListener("visibilitychange", () => each((_, c) => run(c)));

// The visitor asks for less motion midway: every film is let go, and the pencils are what stay.
still.addEventListener("change", () => {
    if (!still.matches) return;
    near.disconnect();
    inView.disconnect();
    each((el, c) => {
        c.done = true;
        c.video?.remove();
        c.video = undefined;
        el.classList.remove("inking");
    });
});

/** After every draw: watch each drawing now in the page (run by src/app.ts's watch, after the hero's film).
 *  One that has inked is drawn in its ink at once and watched no more; one drawn anew is paused, and taken
 *  along with its drawing when the drawing is back; the rest wait to near the screen. */
export function cutFilms(root: HTMLElement): void {
    pencils(root);
    if (still.matches || phone.matches || connection()?.saveData) return;
    near.disconnect();
    inView.disconnect();
    const here = new Set(root.querySelectorAll<HTMLElement>(FILMS));
    for (const el of document.querySelectorAll<HTMLElement>(FILMS)) {
        if (here.has(el)) continue;
        cuts.get(el)?.video?.pause();                           // drawn over: its film waits with it
    }
    for (const el of here) {
        const src = el.dataset.film;
        if (src && inked.has(src)) {                            // inked: ink at once, and left as it is
            cuts.set(el, { done: true, on: false, seen: false });
            inkNow(el, src);
            continue;
        }
        let c = cuts.get(el);
        if (!c) cuts.set(el, c = { done: false, on: false, seen: false });
        if (c.done) continue;
        if (c.video && !el.nextElementSibling) el.after(c.video);   // drawn again, its film follows it
        if (c.video) inView.observe(el);
        else near.observe(el);
    }
}
