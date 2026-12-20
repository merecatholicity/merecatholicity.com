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
import { bindArt } from "./art.ts";
import { bindCorner, bindTheme } from "./theme.ts";
import { bindChipSpy } from "./chipspy.ts";
import { bindAnchors, measureStick } from "./anchors.ts";
import { bindCover, fitCover } from "./cover.ts";
import { bindLightbox, bindCoverPager, resetCoverView } from "./lightbox.ts";
import { bindSchedule } from "./schedule.ts";
import { bindSearch } from "./searchbox.ts";
import { SHELF_BATCH, headIndex, headTags, metaOf, nav, page, routeOf, shelfOrder } from "./views.ts";

const root = document.getElementById("app");
bindContact();
bindSignup();
bindAnchors();
bindCover();
bindLightbox();
bindSchedule();
const src = root?.dataset.catalogue;
// The catalogue, fetched once: by the wait below, or sooner when a reader opens the search.
let catalogue: Promise<Catalogue | null> | undefined;
const load = () => catalogue ??= src
  ? fetch(src).then(r => (r.ok ? r.json() as Promise<Catalogue> : null)).catch(() => null)
  : Promise.resolve(null);
bindSearch(load);
/** The id an address's #hash names ("" for none, or one that does not decode). */
const idOf = (hash: string) => { try { return decodeURIComponent(hash.slice(1)); } catch { return ""; } };
// A deep link to a head the server did not draw (a part further down the lazy shelf): the reader
// came for that head, so the client takes the catalogue as soon as the page has loaded, without
// the waits below, and then draws the shelf through it (reveal).
const deep = !!idOf(location.hash) && !document.getElementById(idOf(location.hash));
// Not before the load: the first paint (and its largest image) has the network to itself.
if (document.readyState !== "complete") await new Promise(r => addEventListener("load", r, { once: true }));
// and not before the frame after it has painted, then the browser's next idle moment: the load
// can come a frame before the largest paint, and the catalogue (120 KB) and the decoration fetched
// here must not share its moment (Safari, with no requestIdleCallback, waits a beat)
if (!deep) {
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise<void>(r => "requestIdleCallback" in window
    ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 100));
}
bindArt();
bindCorner();
const cat = await load();

if (cat && root) {

  const setMeta = (sel: string, attr: string, value: string) =>
    document.querySelector(sel)?.setAttribute(attr, value);

  // How many shelf cards each page draws (the home page, each collection's). It only grows,
  // and survives a hop, so coming back from a book finds the shelf as long as it was and the
  // browser can restore the scroll.
  const shown = new Map<string, number>();
  let path = location.pathname;
  const count = () => shown.get(path) ?? SHELF_BATCH;

  // The shelf grows as the reader nears its end: the marker after the last card is watched,
  // well before it is on screen, and each sighting adds a batch. No scroll listener runs.
  const more = new IntersectionObserver(entries => {
    const total = shelfOrder(routeOf(path, cat), cat).length;
    if (!entries.some(e => e.isIntersecting) || count() >= total) return;
    shown.set(path, Math.min(total, count() + SHELF_BATCH));
    draw();
  }, { rootMargin: "0px 0px 1200px 0px" });

  const watch = () => {
    bindCarousel(root);
    bindCoverPager(root);
    bindTheme(root, routeOf(path, cat));
    bindChipSpy(root, routeOf(path, cat));
    measureStick();
    fitCover();
    bindSchedule(root);
    more.disconnect();
    const marker = root.querySelector(".shelf-more");
    if (marker) more.observe(marker);
  };

  const draw = () => {
    render(page(routeOf(path, cat), cat, count()), root);
    watch();
  };

  /** Bring the head a #hash names into view. The shelf is lazy, so a head of a part not yet
   *  reached is not in the page: the shelf is drawn through it first (its first batch of cards
   *  after it), then the head is scrolled to, below the sticky filter (press.css, --stick). */
  const reveal = (hash: string) => {
    const id = idOf(hash);
    if (!id) return;
    if (!document.getElementById(id)) {
      const route = routeOf(path, cat);
      const at = headIndex(route, cat, id);
      if (at < 0) return;
      shown.set(path, Math.max(count(), Math.min(shelfOrder(route, cat).length, at + SHELF_BATCH)));
      draw();
    }
    document.getElementById(id)?.scrollIntoView();
  };

  const show = (to: string, hop: boolean, hash = "") => {
    path = to;
    resetCoverView();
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
  if (deep) reveal(location.hash);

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
  // A new #hash on the same page (typed, or a link to a head): land on it, drawing the shelf
  // through it if need be. Not when the page changed too (back to a shelf from a book): there
  // the browser restores where the reader was.
  window.addEventListener("hashchange", e => {
    if (new URL(e.oldURL).pathname === new URL(e.newURL).pathname) reveal(location.hash);
  });
}
