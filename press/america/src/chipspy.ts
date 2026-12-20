// The menu follows the reader (owner, 2026-12-20: one page, and the menu jumps about it): the stop whose
// books are passing just under the menu is marked in its words, and named by the phone's own menu.
import type { Route } from "../../src/types.ts";

let watched: Element[] = [];
let mark = (_id: string) => {};

// One line across the window, a third of the way down: below a head a jump has just landed on, so
// the stop pressed is the stop marked. Between two stops the last one keeps the mark.
const line = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting)
    mark(e.target.id || e.target.getAttribute("aria-labelledby") || "");
}, { rootMargin: "-33% 0px -66% 0px" });

/** After every draw: on the home page, watch the carousel and each section; anywhere else, nothing. */
export function bindChipSpy(app: HTMLElement, route: Route) {
  const stops = route.kind === "home" ? [...app.querySelectorAll("#featured, section.collection")] : [];
  if (stops.length === watched.length && stops.every((s, i) => s === watched[i])) return;
  line.disconnect();
  watched = stops;
  const links = [...app.querySelectorAll<HTMLAnchorElement>(".chips a")];
  const select = app.querySelector<HTMLSelectElement>(".filter-menu select");
  mark = id => {
    for (const a of links) {
      if (a.hash === `#${id}`) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
    }
    if (select) select.value = id;
  };
  for (const s of stops) line.observe(s);
}
