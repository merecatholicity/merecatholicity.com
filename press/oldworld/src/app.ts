// The browser half for Old World Library: adopt the server-rendered Lit page and navigate without reloads.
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
let catalogue: Promise<Catalogue | null> | undefined;
const load = () => catalogue ??= src
  ? fetch(src).then(r => (r.ok ? r.json() as Promise<Catalogue> : null)).catch(() => null)
  : Promise.resolve(null);
bindSearch(load);

const idOf = (hash: string) => { try { return decodeURIComponent(hash.slice(1)); } catch { return ""; } };
const deep = () => !!idOf(location.hash) && !document.getElementById(idOf(location.hash));
if (document.readyState !== "complete") await new Promise(r => addEventListener("load", r, { once: true }));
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
  let shown = FIRST_SECTIONS;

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
    more.disconnect();
    const marker = root.querySelector("main > .more");
    if (marker) more.observe(marker);
  };

  const draw = () => {
    render(page(routeOf(path, cat), cat, shown), root);
    watch();
  };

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
    draw();
    head(routeOf(to, cat), hop && !hash);
    if (hash) reveal(hash);
  };

  const go = (href: string, replace = false) => {
    const url = new URL(href, location.href);
    if (replace) history.replaceState(null, "", url.pathname + url.hash);
    else if (url.pathname !== location.pathname || url.hash !== location.hash)
      history.pushState(null, "", url.pathname + url.hash);
    show(url.pathname, true, url.hash);
  };
  nav.go = go;

  const head = (route: Route, hop: boolean) => {
    const meta = metaOf(route, cat);
    document.title = meta.title;
    setMeta('link[rel="canonical"]', "href", new URL(meta.path, cat.press.url).href);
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

  const first = routeOf(location.pathname, cat);
  hydrate(page(first, cat), root);
  head(first, false);
  watch();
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
  window.addEventListener("hashchange", e => {
    if (new URL(e.oldURL).pathname === new URL(e.newURL).pathname) reveal(location.hash);
  });
}
