// The search's door, the little that loads with every page: the masthead's button, "/" and Ctrl+K.
// No page carries the search's dialog or its styles (a first paint pays for nothing it does not
// show): the first press makes both from this file (src/search-shell.css, minified in by the build)
// and opens the dialog at once, inside the press, so the field takes the focus and a phone's
// keyboard rises with it. The search itself (src/search.ts) is a chunk of its own, fetched when a
// reader reaches for the button (a hover, a touch, a focus) or opens the dialog, never before.
//
// The open dialog is a step in the history, so a phone's back gesture closes it and leaves the
// reader on the page they searched from; a result REPLACES that step, so back from the book goes
// to the page the search was opened on, as a link would.
import { html, nothing, render } from "lit";
import type { Catalogue } from "../../src/types.ts";
import { nav, seriesLine } from "./views.ts";

/** The dialog's styles (src/search-shell.css), minified by the build into this bundle. */
declare const SEARCH_SHELL_CSS: string;

const ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg>`;
const DIALOG = `<div class="search-panel">
<div class="search-bar" role="search">${ICON}
<input id="search-q" type="search" role="combobox" aria-label="Search by title, author or collection"
  aria-autocomplete="list" aria-expanded="true" aria-controls="search-list" placeholder="Title, author or collection"
  autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
<button type="button" class="search-close" data-search-close aria-keyshortcuts="Escape"><span class="search-esc" aria-hidden="true">Esc</span><span class="search-cancel">Cancel</span></button>
</div>
<div class="search-body" id="search-body"></div>
<p class="search-keys" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> to choose <kbd>Enter</kbd> to open <kbd>Esc</kbd> to close</p>
</div>`;
const FAILED = '<p class="sr-empty">The search could not load. Check the connection and try again.</p>';

export function bindSearch(load: () => Promise<Catalogue | null>) {
  if (typeof HTMLDialogElement !== "function" || !("showModal" in HTMLDialogElement.prototype)) return;

  let chunk: Promise<typeof import("./search.ts")> | undefined;
  const warm = () => { chunk ??= import("./search.ts"); void load(); return chunk; };
  let parts: { dialog: HTMLDialogElement; input: HTMLInputElement; body: HTMLElement } | undefined;
  let open = false, attached = false;

  const hide = () => {
    if (!open || !parts) return;
    open = false;
    parts.dialog.close();
  };
  /** Close as the reader asked (Esc, Cancel, the backdrop): back off the dialog's own step. */
  const leave = () => (history.state?.mcSearch ? history.back() : hide());
  const select = (href: string) => {
    hide();
    nav.go(href, true);
  };

  /** The dialog and its styles, made at the first press. */
  const make = () => {
    const style = document.createElement("style");
    style.textContent = SEARCH_SHELL_CSS;
    document.head.append(style);
    const dialog = document.createElement("dialog");
    dialog.className = "search";
    dialog.id = "search";
    dialog.setAttribute("aria-label", "Search books");
    dialog.innerHTML = DIALOG;
    document.body.append(dialog);
    const input = dialog.querySelector<HTMLInputElement>("#search-q")!;
    const body = dialog.querySelector<HTMLElement>("#search-body")!;
    dialog.addEventListener("cancel", e => { e.preventDefault(); leave(); });
    // a search field spends its first Escape clearing itself: here one Escape always closes
    input.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); leave(); } });
    dialog.addEventListener("click", e => {
      if (e.target === dialog) leave();
      else if ((e.target as Element).closest?.("[data-search-close]")) leave();
    });
    return { dialog, input, body };
  };

  const show = () => {
    if (open) return;
    parts ??= make();
    const { dialog, input, body } = parts;
    open = true;
    dialog.showModal();
    input.focus();
    input.select();
    history.pushState({ mcSearch: 1 }, "", location.href);
    if (attached) return;
    attached = true;
    const slow = setTimeout(() => { if (!body.childElementCount) body.innerHTML = '<p class="sr-empty">Opening the catalogue…</p>'; }, 400);
    const failed = () => { clearTimeout(slow); attached = false; body.innerHTML = FAILED; };
    Promise.all([warm(), load()]).then(([m, cat]) => {
      if (!cat) return failed();
      clearTimeout(slow);
      body.replaceChildren();
      m.attach(input, body, cat, { html, render, nothing, seriesLine, select });
    }, () => { chunk = undefined; failed(); });
  };

  // before app.ts's own (registered later): a back that closes the dialog is not a hop
  addEventListener("popstate", e => {
    if (!open) return;
    hide();
    e.stopImmediatePropagation();
  });
  document.addEventListener("click", e => {
    if ((e.target as Element | null)?.closest?.("[data-search]")) { e.preventDefault(); show(); }
  });
  for (const type of ["pointerover", "focusin", "touchstart"])
    document.addEventListener(type, e => { if ((e.target as Element | null)?.closest?.("[data-search]")) warm(); }, { passive: true });
  document.addEventListener("keydown", e => {
    if (open || e.defaultPrevented || e.isComposing) return;
    const t = e.target as Element | null;
    const typing = !!t?.closest?.("input, textarea, select, [contenteditable]");
    if ((e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)
      || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k")) {
      e.preventDefault();
      show();
    }
  });
}
