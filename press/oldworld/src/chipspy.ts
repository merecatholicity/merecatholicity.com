// The menu follows the reader (owner, 2026-12-20: one page, and the menu jumps about it). It is a snake in
// pieces, one to a section: the piece whose books are passing just under the menu is marked, and every
// piece up to it is joined to the one before and takes the second ink, so the snake is whole at the end.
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
  const list = app.querySelector<HTMLElement>(".chips");
  const links = [...app.querySelectorAll<HTMLAnchorElement>(".chips a")];
  mark = id => {
    const at = links.findIndex(a => a.hash === `#${id}`);
    if (at < 0 || !list) return;
    links.forEach((a, i) => {
      if (i === at) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
      a.parentElement!.classList.toggle("is-joined", i <= at);
    });
    const li = links[at].parentElement!, strip = list.parentElement!;
    list.style.setProperty("--read", `${((li.offsetLeft + li.offsetWidth) / list.offsetWidth) * 100}%`);
    // where the snake is longer than the window, the marked piece is kept in the middle of it
    if (strip.scrollWidth > strip.clientWidth)
      strip.scrollTo({ left: li.offsetLeft + li.offsetWidth / 2 - strip.clientWidth / 2,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  };
  for (const s of stops) line.observe(s);
}
