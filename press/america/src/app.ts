// The browser half: take over the server-rendered page and navigate without reloads.
// The catalogue is a file of its own, named by a hash of its bytes (scripts/build.ts, the
// #app element's data-catalogue): fetched once the page has loaded, then kept by the browser for
// every later page and hop, so no page's first paint carries it. Until it comes (or if it never
// does) the links are plain links and the forms work as ever.
import { render } from "lit";
import { hydrate } from "@lit-labs/ssr-client";
import type { Catalogue, Route } from "../../src/types.ts";
import { bindContact } from "./contact.ts";
import { bindSignup } from "./signup.ts";
import { bindCarousel } from "./carousel.ts";
import { bindMode } from "./mode.ts";
import { bindChipSpy } from "./chipspy.ts";
import { bindAnchors, measureStick } from "./anchors.ts";
import { bindCover, fitCover } from "./cover.ts";
import { bindLightbox, bindCoverPager, resetCoverView } from "./lightbox.ts";
import { bindSchedule } from "./schedule.ts";
import { bindSearch } from "./searchbox.ts";
import { cutFilms } from "./cutfilm.ts";
import { heroFilm, parkHero } from "./hero.ts";
import { FIRST_SECTIONS, headTags, metaOf, nav, page, routeOf, sections, sectionsThrough } from "./views.ts";

const root = document.getElementById("app");
bindContact();
bindSignup();
bindAnchors();
bindCover();
bindLightbox();
bindSchedule();
bindMode();
const src = root?.dataset.catalogue;
// The catalogue, fetched once: by the wait below, or sooner when a reader opens the search.
let catalogue: Promise<Catalogue | null> | undefined;
const load = () => catalogue ??= src
  ? fetch(src).then(r => (r.ok ? r.json() as Promise<Catalogue> : null)).catch(() => null)
  : Promise.resolve(null);
bindSearch(load);
/** The id an address's #hash names ("" for none, or one that does not decode). */
const idOf = (hash: string) => { try { return decodeURIComponent(hash.slice(1)); } catch { return ""; } };
/** Whether the address names a place the server did not draw (a section further down the page): the reader
 *  came for it, so the client takes the catalogue without the idle waits below, and draws through it. */
const deep = () => !!idOf(location.hash) && !document.getElementById(idOf(location.hash));
// Not before the load: the first paint (and its largest image) has the network to itself.
if (document.readyState !== "complete") await new Promise(r => addEventListener("load", r, { once: true }));
// and not before the frame after it has painted, then the browser's next idle moment: the load
// can come a frame before the largest paint, and the catalogue (120 KB) and the decoration fetched
// here must not share its moment (Safari, with no requestIdleCallback, waits a beat)
if (!deep()) {
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise<void>(r => "requestIdleCallback" in window
    ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 100));
}
const cat = await load();

if (cat && root) {

  const setMeta = (sel: string, attr: string, value: string) =>
    document.querySelector(sel)?.setAttribute(attr, value);

  let path = location.pathname;

  // How many sections the home page draws. It only grows, and survives a hop, so coming back from a
  // book finds the page as long as it was and the browser can restore the scroll.
  let shown = FIRST_SECTIONS;

  // The page grows as the reader nears its end: the marker after the last section is watched, well
  // before it is on screen, and each sighting adds a section. No scroll listener runs.
  const more = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting) || shown >= sections(cat).length) return;
    shown++;
    draw();
  }, { rootMargin: "0px 0px 1200px 0px" });

  const watch = () => {
    bindCarousel(root);
    bindCoverPager(root);
    bindChipSpy(root, routeOf(path, cat));
    measureStick();
    fitCover();
    bindSchedule(root);
    heroFilm(root);
    cutFilms(root);
    more.disconnect();
    const marker = root.querySelector("main > .more");
    if (marker) more.observe(marker);
  };

  const draw = () => {
    render(page(routeOf(path, cat), cat, shown), root);
    watch();
  };

  /** Bring the place a #hash names into view, below the menu (site.css, --stick). A section the reader
   *  has not reached is not in the page yet: the page is drawn through it first. */
  const reveal = (hash: string) => {
    const id = idOf(hash);
    if (!id) return;
    const need = document.getElementById(id) || routeOf(path, cat).kind !== "home" ? 0 : sectionsThrough(cat, id);
    if (need > shown) {
      shown = need;
      draw();
    }
    document.getElementById(id)?.scrollIntoView();
  };

  const show = (to: string, hop: boolean, hash = "") => {
    path = to;
    resetCoverView();
    // leaving home takes the film out of the page first, paused (src/hero.ts); coming back, watch() puts it back
    if (routeOf(to, cat).kind !== "home") parkHero(root);
    draw();
    head(routeOf(to, cat), hop && !hash);
    if (hash) reveal(hash);
  };

  /** A hop, as a link press makes one: the collection menu uses it too. `replace` takes the
   *  place of the current step in the history (a search result replaces the open search). */
  const go = (href: string, replace = false) => {
    const url = new URL(href, location.href);
    if (replace) history.replaceState(null, "", url.pathname + url.hash);
    else if (url.pathname !== location.pathname || url.hash !== location.hash)
      history.pushState(null, "", url.pathname + url.hash);
    show(url.pathname, true, url.hash);
  };
  nav.go = go;

  /** The head and the focus follow the page: title, description, canonical, link preview. */
  const head = (route: Route, hop: boolean) => {
    const meta = metaOf(route, cat);
    document.title = meta.title;
    setMeta('link[rel="canonical"]', "href", new URL(meta.path, cat.press.url).href);
    // The tags the build wrote, rewritten for this page: one added where the page has a
    // tag the last did not (book:author), one dropped where it has fewer. The JSON-LD stays
    // as the server wrote it: crawlers read the served page, not a hop.
    const tags = headTags(meta, cat);
    const keep = new Set(tags.map(([a, k]) => `${a}=${k}`));
    for (const el of document.head.querySelectorAll("meta[property], meta[name]")) {
      const a = el.hasAttribute("property") ? "property" : "name";
      const k = el.getAttribute(a) ?? "";
      if ((k.includes(":") || k === "description") && !keep.has(`${a}=${k}`)) el.remove();
    }
    for (const [a, k, v] of tags) {
      let el = document.head.querySelector(`meta[${a}="${k}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute(a, k);
        document.head.append(el);
      }
      el.setAttribute("content", v);
    }
    if (hop) {
      window.scrollTo(0, 0);
      root.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    }
  };

  // The server's markup is this same template: adopt it in place rather than redraw it, so
  // nothing the first paint showed (a cover mid-load) is thrown away and fetched again.
  const first = routeOf(location.pathname, cat);
  hydrate(page(first, cat), root);
  head(first, false);
  watch();
  // the address came with a place further down, or the menu was pressed before the client was here
  if (deep()) reveal(location.hash);

  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a");
    if (!a || a.target || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || /\.[a-z0-9]+$/i.test(url.pathname)) return;
    if (url.hash && url.pathname === location.pathname) return;
    e.preventDefault();
    go(url.href);
  });

  window.addEventListener("popstate", () => show(location.pathname, false));
  // A new #hash on the same page (typed, or a link to a head): land on it. Not when the page changed too (back to the books from one): there
  // the browser restores where the reader was.
  window.addEventListener("hashchange", e => {
    if (new URL(e.oldURL).pathname === new URL(e.newURL).pathname) reveal(location.hash);
  });
}
