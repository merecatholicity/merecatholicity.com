// A shelf may dress the site in its own colour palette (America, Reformation, Classics) and set
// the right-side background slideshow or still portrait (src/art.ts). Both follow the reader on
// the shelf's page, on its books' pages, and on the home page while that shelf holds the middle
// band of the window. America's top-left flag (Our Banner in the Sky, press.css) is the one left
// corner accent, decoded once on demand so it never blocks first paint and fades cleanly on --flag.
import type { Route } from "../../src/types.ts";
import { artOf, themeOf } from "./views.ts";
import { setArt } from "./art.ts";

const root = document.documentElement;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let currentTheme = root.dataset.theme;
let currentArt = root.dataset.art;
let skyLoaded = false;

/** Decode America's top-left flag once, then mark data-sky so --flag fades it in smoothly. */
function ensureSky() {
  if (skyLoaded) return;
  skyLoaded = true;
  const img = new Image();
  img.src = `/american/art/am-sky-${matchMedia("(min-width: 900px)").matches ? "d" : "m"}.webp`;
  img.decode().catch(() => undefined).then(() => { root.dataset.sky = ""; });
}

/** After load: if the page opened on America or Schoolhouse, decode and fade in the flag. */
export function bindCorner() {
  if (currentTheme === "america") ensureSky();
}

function applyLook(theme?: string, art?: string) {
  if (theme !== currentTheme) {
    currentTheme = theme;
    if (theme) root.dataset.theme = theme;
    else delete root.dataset.theme;
    if (theme === "america") ensureSky();
  }
  if (art !== currentArt) {
    currentArt = art;
    // With reduced motion the ring never turns, so body::before changes directly via data-art.
    if (still) {
      if (art) root.dataset.art = art;
      else delete root.dataset.art;
    }
    setArt(art);
  }
}

/** Debounce scroll-driven shelf changes so up/down human scrolling skips transient boundary
 *  crossings without ping-ponging background transitions. */
let settleTimer = 0;
let firstShelf: Element | null = null;
let homeObserved = new WeakSet<Element>();
let onHome = false;

function scheduleLook(theme?: string, art?: string) {
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => applyLook(theme, art), 350);
}

/** The home page's shelves in the middle band of the window, newest sighting last. */
const seen = new Map<Element, { theme?: string; art?: string }>();
const band = new IntersectionObserver(entries => {
  for (const e of entries) {
    const el = e.target as HTMLElement;
    if (e.isIntersecting) seen.set(el, { theme: el.dataset.theme, art: el.dataset.art });
    else seen.delete(el);
  }
  if (seen.size) {
    const active = [...seen.values()].pop()!;
    scheduleLook(active.theme, active.art);
  } else if (firstShelf && firstShelf.getBoundingClientRect().top > window.innerHeight * 0.55) {
    // Scrolled back above the first shelf (hero / Featured carousel): return to press default.
    scheduleLook(undefined, undefined);
  }
  // In the margin gap between two shelves, hold the current look so scrolling never flickers.
}, { rootMargin: "-45% 0px -45% 0px" });

/** After every draw: the page's own theme and art, or on the home page whichever shelf is in view.
 *  When lazy-loading additional batches on the home page, keep existing observations intact so
 *  scrolling never triggers an observer reset flicker. */
export function bindTheme(app: HTMLElement, route: Route) {
  if (route.kind !== "home") {
    clearTimeout(settleTimer);
    band.disconnect();
    seen.clear();
    homeObserved = new WeakSet();
    onHome = false;
    firstShelf = null;
    return applyLook(themeOf(route), artOf(route));
  }
  const shelves = app.querySelectorAll("section.collection");
  firstShelf = shelves[0] ?? null;
  if (!shelves.length) return applyLook(undefined, undefined);
  if (!onHome) {
    clearTimeout(settleTimer);
    band.disconnect();
    seen.clear();
    homeObserved = new WeakSet();
    onHome = true;
  }
  for (const s of shelves) {
    if (!homeObserved.has(s)) {
      homeObserved.add(s);
      band.observe(s);
    }
  }
}
