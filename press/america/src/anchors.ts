// The copy-link control beside every shelf head, part head and Contents group (views.ts
// `anchor`; owner, 2026-11-28: "each subheading a copy pastable anchor"). A press copies the
// head's address, origin + path + #id (never the query: a shared link carries no ?ref or utm),
// puts the #id in the bar without a jump or a new history entry, and says so in one polite line.
// Bound on the document at once, so it works from the first paint, before the client has the
// catalogue.

/** The one line that says what happened, read out politely, outside #app so no draw clears it. */
let note: HTMLElement | undefined;
let quiet: ReturnType<typeof setTimeout> | undefined;

function say(words: string) {
  if (!note) return;
  note.textContent = words;
  note.classList.add("on");
  clearTimeout(quiet);
  quiet = setTimeout(() => note?.classList.remove("on"), 2200);
}

/** The clipboard, or where it is refused (an older browser, a page not allowed it) the old
 *  copy command on a hidden field. False when neither would. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* refused or absent: the old road */ }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  // 16px, or iOS zooms the page to a field it focuses
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  document.body.append(field);
  field.focus({ preventScroll: true });
  field.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  field.remove();
  return ok;
}

/** The shelves' filter sticks at the top of the window (press.css .filter), so a head a link
 *  lands on must stand below it: its height (and the gap it sticks at) goes to --stick on <html>,
 *  which the heads' scroll-margin adds (press.css). Measured at once, so the browser's own jump to
 *  a head the server drew already counts it, then after every draw (app.ts) and on a resize. */
export function measureStick() {
  const f = document.querySelector<HTMLElement>("main > .filter");
  const h = f ? (parseFloat(getComputedStyle(f).top) || 0) + f.offsetHeight : 0;
  document.documentElement.style.setProperty("--stick", `${Math.ceil(h)}px`);
}

export function bindAnchors() {
  measureStick();
  let frame = 0;
  addEventListener("resize", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measureStick);
  }, { passive: true });
  note = document.createElement("p");
  note.className = "anchor-note";
  note.setAttribute("role", "status");
  note.setAttribute("aria-live", "polite");
  document.body.append(note);
  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a.anchor");
    if (!a) return;
    e.preventDefault();
    const hash = a.getAttribute("href") ?? "";
    if (location.hash !== hash) history.replaceState(history.state, "", hash);
    copy(location.origin + location.pathname + hash).then(ok => {
      a.focus({ preventScroll: true });
      say(ok ? "Link copied" : "Copy the link from the address bar");
      a.dataset.copied = "";
      setTimeout(() => delete a.dataset.copied, 2200);
    });
  });
}
