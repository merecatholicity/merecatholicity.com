// The Featured view's filter follows the reader (owner, 2026-12-16): while a shelf's run of covers
// holds the middle of the window, its chip lights as a hovered one does, so a reader scrolling by
// sees where they are. The chips stand on a desktop only (a phone has the menu), and only on the
// home page; a shelf's own page marks its chip already (aria-current).
import type { Route } from "../../src/types.ts";

const seen = new Map<Element, string>();
let observed = new WeakSet<Element>();
let onHome = false;
let chips: HTMLAnchorElement[] = [];

function light() {
  const href = [...seen.values()].pop();
  for (const a of chips) a.toggleAttribute("data-near", a.getAttribute("href") === href);
}

const band = new IntersectionObserver(entries => {
  for (const e of entries) {
    const href = e.target.querySelector<HTMLAnchorElement>(".collection-head a")?.getAttribute("href");
    if (e.isIntersecting && href) seen.set(e.target, href);
    else seen.delete(e.target);
  }
  light();
}, { rootMargin: "-45% 0px -45% 0px" });

/** After every draw: on the home page, watch each shelf without resetting existing observations
 *  when lazy-loading additional batches; anywhere else, light nothing. */
export function bindChipSpy(app: HTMLElement, route: Route) {
  if (route.kind !== "home") {
    band.disconnect();
    seen.clear();
    observed = new WeakSet();
    onHome = false;
    chips = [];
    light();
    return;
  }
  chips = [...app.querySelectorAll<HTMLAnchorElement>(".chips a")];
  if (!onHome) {
    band.disconnect();
    seen.clear();
    observed = new WeakSet();
    onHome = true;
    light();
  }
  for (const s of app.querySelectorAll("section.collection")) {
    if (!observed.has(s)) {
      observed.add(s);
      band.observe(s);
    }
  }
}
