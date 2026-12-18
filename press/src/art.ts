// The painting behind every page (unified still-per-shelf engine, owner 2026-12-18).
// No slideshows and no timers: each category holds one curated painting on the right (with
// America/Schoolhouse keeping its top-left flag in press.css). The first painting is drawn by
// body::before so first paint needs no script; scrolling across shelves or navigating to a
// category decodes the target painting and crossfades a fresh fixed layer over the outgoing one,
// retiring the outgoing layer once its opacity reaches 0 so an in-flight fade is never snapped or
// overwritten. Under prefers-reduced-motion, body::before swaps directly via data-art.

type Still = [name: string, wide: boolean];

/** One curated, non-sectarian still per shelf (name under static/art/, and whether wide -> bottom-right). */
const STILLS: Record<string, Still> = {
  "": ["merecat", true],               // Featured top & non-shelf pages: Carpaccio's scholar's study
  newman: ["pt-newman", false],        // Lérins Newman: Millais portrait
  fathers: ["augustine", false],       // Lérins Fathers: St. Augustine
  devotions: ["cl-quiet-abode", true], // Lérins Devotions: Levitan's Quiet Abode
  reformation: ["stgiles", true],      // Lérins Reformation: St Giles', Edinburgh
  america: ["am-meetinghouse", false], // Lérins America & Schoolhouse (+ top-left am-sky flag)
  chesterton: ["pt-chesterton", false],// Lérins Chesterton: E. H. Mills portrait
  macdonald: ["pt-macdonald", false],  // Lérins MacDonald: William Jeffrey portrait
  classics: ["cl-athens", true],       // Lérins Classics & Originals: Raphael's School of Athens
  hidden: ["lexorandi", false],        // Hidden Books, Sacred Music, Catechisms: illuminated manuscript leaf
};

const desk = matchMedia("(min-width: 900px)");
const url = (name: string) => `/art/${name}-${desk.matches ? "d" : "m"}.webp`;

/** Decode the target painting before mounting its layer so a fade never shows it arriving. */
function ready(name: string): Promise<void> {
  const img = new Image();
  img.src = url(name);
  return img.decode().catch(() => undefined);
}

const painted = STILLS[document.documentElement.dataset.art ?? ""] ?? STILLS[""];
let target: Still = painted;
let shownName = painted[0];
let activeEl: HTMLElement | null = null;
let bound = false;
let lap = 0;       // bumped on each switch so an older pending decode is dropped
const liveByName = new Map<string, HTMLElement>();
const retireTimers = new WeakMap<HTMLElement, number>();

function cancelRetire(el: HTMLElement) {
  const t = retireTimers.get(el);
  if (t !== undefined) {
    clearTimeout(t);
    retireTimers.delete(el);
  }
  delete el.dataset.out;
}

/** Fade an outgoing layer smoothly to 0 without ever mutating its image, then remove it. */
function retire(el: HTMLElement) {
  if (el.dataset.out) return;
  el.dataset.out = "1";
  el.classList.remove("on");
  const name = el.dataset.name ?? "";
  const drop = () => {
    if (!el.dataset.out) return;
    retireTimers.delete(el);
    if (liveByName.get(name) === el) liveByName.delete(name);
    el.remove();
  };
  el.addEventListener("transitionend", e => { if (e.propertyName === "opacity") drop(); }, { once: true });
  retireTimers.set(el, window.setTimeout(drop, 2200));
}

/** Crossfade to `still` without stacking duplicate layers during up/down scrolling:
 *  returning to the first-paint image fades body::before back in, and returning to a still-fading
 *  painting reclaims its live layer instead of mounting a second copy on top of it. */
function show([name, wide]: Still) {
  if (name === painted[0]) {
    activeEl = null;
    shownName = name;
    requestAnimationFrame(() => {
      if (shownName !== name || activeEl !== null) return;
      document.body.classList.remove("art-turns");
      for (const el of document.querySelectorAll<HTMLElement>("body > .art")) retire(el);
    });
    return;
  }
  const existing = liveByName.get(name);
  let next: HTMLElement;
  if (existing && existing.isConnected) {
    cancelRetire(existing);
    next = existing;
  } else {
    next = document.createElement("div");
    next.className = "art";
    next.setAttribute("aria-hidden", "true");
    next.style.setProperty("--art-m", `url(/art/${name}-m.webp)`);
    next.style.setProperty("--art-d", `url(/art/${name}-d.webp)`);
    next.toggleAttribute("data-wide", wide);
    next.dataset.name = name;
    document.body.append(next);
    liveByName.set(name, next);
    // Commit opacity: 0 before adding .on so every browser animates the crossfade.
    void getComputedStyle(next).opacity;
  }
  activeEl = next;
  shownName = name;
  requestAnimationFrame(() => {
    if (activeEl !== next) {
      if (!next.classList.contains("on")) retire(next);
      return;
    }
    next.classList.add("on");
    document.body.classList.add("art-turns");
    for (const el of document.querySelectorAll<HTMLElement>("body > .art")) {
      if (el !== next) retire(el);
    }
  });
}

/** Crossfade smoothly to a shelf's still painting (or back to the press default with no key). */
export function setArt(key?: string) {
  const next = STILLS[key ?? ""] ?? STILLS[""];
  target = next;
  const mine = ++lap;
  if (!bound || next[0] === shownName) return;
  if (next[0] === painted[0]) { show(next); return; }
  ready(next[0]).then(() => {
    if (mine !== lap || next[0] === shownName) return;
    show(next);
  });
}

export function bindArt() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || bound) return;
  bound = true;
  if (target[0] !== shownName) {
    const want = target;
    const mine = ++lap;
    ready(want[0]).then(() => {
      if (mine !== lap || want[0] === shownName) return;
      show(want);
    });
  }
}
