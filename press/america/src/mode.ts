// Dark or light, the reader's own choice: "Banner in the sky" unless they have pressed the switch after
// Search, then "Pamphleteer" on every page until they press it again. <html data-mode="light"> is the whole
// of it: the stylesheet draws each look from that. The choice is kept in this browser only, and
// look.ts's `head` line puts it back before the first paint, so a light reader never sees a dark flash.
import { MODE_KEY, DARK, LIGHT } from "./look.ts";

const root = document.documentElement;

export function bindMode() {
  document.addEventListener("click", e => {
    if (!(e.target as Element).closest?.("[data-mode-switch]")) return;
    const light = root.dataset.mode !== "light";
    if (light) root.dataset.mode = "light"; else delete root.dataset.mode;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? LIGHT : DARK);
    try { if (light) localStorage.setItem(MODE_KEY, "light"); else localStorage.removeItem(MODE_KEY); }
    catch { /* a browser that keeps nothing: the choice lasts the page */ }
  });
}
