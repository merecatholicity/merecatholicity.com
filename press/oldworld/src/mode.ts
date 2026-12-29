// Light or dark: what the reader's device asks for, until they press the switch after Search, and then
// what they chose, on every page from then on. <html data-mode="dark"> is the whole of it: the stylesheet
// reads each colour from that. The choice is kept in this browser only (localStorage). look.ts's `head`
// line asks the same two questions before the first paint, so no page flashes the other one first.
import { MODE_KEY, DARK, LIGHT } from "./look.ts";

const root = document.documentElement;
const show = (dark: boolean) => {
  if (dark) root.dataset.mode = "dark"; else delete root.dataset.mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? DARK : LIGHT);
};
const chosen = () => { try { return localStorage.getItem(MODE_KEY); } catch { return null; } };

export function bindMode() {
  document.addEventListener("click", e => {
    if (!(e.target as Element).closest?.("[data-mode-switch]")) return;
    const dark = root.dataset.mode !== "dark";
    show(dark);
    try { localStorage.setItem(MODE_KEY, dark ? "dark" : "light"); }
    catch { /* a browser that keeps nothing: the choice lasts the page */ }
  });
  // A device that turns dark at sunset turns the page with it, unless the reader has chosen.
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", e => { if (!chosen()) show(e.matches); });
}
