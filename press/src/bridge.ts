// The Natural Law floating publisher's slip, large desktop @handle homepage preview card,
// and cross-house link helper. Self-contained for Lérins Press (press_split.test.ts).

const DESKTOP = "(min-width: 721px) and (hover: hover) and (pointer: fine)";

/** Open sister-house links in a new tab on desktop, same tab on mobile; rewrite to sibling localhost ports locally. */
function syncHouseLinks(root: ParentNode) {
  const desktop = matchMedia(DESKTOP).matches;
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const port = local ? Number(location.port) : 0;
  const map: Record<string, number> = port ? {
    "lerinspress.com": port,
    "americanpaperbacks.com": port + 100,
    "oldworldlibrary.com": port + 200,
  } : {};
  for (const a of root.querySelectorAll<HTMLAnchorElement>("a[data-house-link]")) {
    if (desktop) a.target = "_blank";
    else a.removeAttribute("target");
    if (!port) continue;
    try {
      const u = new URL(a.href);
      const targetPort = map[u.hostname];
      if (!targetPort) continue;
      u.protocol = location.protocol;
      u.hostname = location.hostname;
      u.port = String(targetPort);
      a.href = u.href;
    } catch { /* keep static href */ }
  }
}

const slip = () => document.querySelector<HTMLElement>(".nl-slip");
const isNaturalLawPage = () => /^\/(?:titles\/natural-law-|collections\/natural-law(?:\/|$))/.test(location.pathname);
let state: "waiting" | "open" | "closed" = "waiting";
let hidePreviewNow = () => {};

const sync = (kept = false) => {
  if (isNaturalLawPage()) {
    state = "closed";
    hidePreviewNow();
  }
  const el = slip();
  if (!el) return;
  const show = state === "open" && !isNaturalLawPage();
  el.classList.toggle("is-open", show);
  if (kept && show) el.classList.add("is-kept");
  if (!show) hidePreviewNow();
};

const close = () => {
  state = "closed";
  hidePreviewNow();
  sync();
};

const open = () => {
  if (state !== "waiting") return;
  state = "open";
  sync();
};

/** Whether the reader has come to the shelves: their head stands in the upper two thirds of the window,
 *  or above it. */
export const atShelves = (headTop: number, windowHeight: number) => headTop < windowHeight * 0.66;

/** The slip waits for the front page's "The books of Lérins Press" (owner, 2027-01-02: it used to come up
 *  a second after any page opened, over the hero). Once up it stays until it is dismissed. */
function openAtShelves() {
  let asked = false;
  const look = () => {
    asked = false;
    if (state !== "waiting") { removeEventListener("scroll", ask); return; }
    const head = document.getElementById("books");
    if (head && atShelves(head.getBoundingClientRect().top, innerHeight)) open();
  };
  const ask = () => { if (!asked) { asked = true; requestAnimationFrame(look); } };
  addEventListener("scroll", ask, { passive: true });
  ask();
}

/** Large desktop hover popover showing a high-res screenshot of the sister storefront's homepage.
 *  Stays open while hovering either the @handle or the preview itself; closes on hover-away or slip ×. */
function bindMentionPreviews() {
  let card: HTMLAnchorElement | null = null;
  let showTimer: number | undefined;
  let hideTimer: number | undefined;
  let active: HTMLAnchorElement | null = null;

  const ensure = () => {
    if (card) return card;
    card = document.createElement("a");
    card.className = "nl-preview";
    card.target = "_blank";
    card.rel = "noopener";
    card.setAttribute("aria-hidden", "true");
    card.innerHTML =
      `<div class="nl-preview-shot"><img alt="" width="1217" height="707" decoding="async"></div>` +
      `<div class="nl-preview-meta">` +
        `<p class="nl-preview-top"><span class="nl-preview-name"></span><span class="nl-preview-handle"></span></p>` +
        `<p class="nl-preview-tag"></p>` +
        `<p class="nl-preview-hint">Click to open the front page ↗</p>` +
      `</div>`;
    document.body.append(card);
    return card;
  };

  const hide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    active = null;
    if (!card) return;
    card.classList.remove("is-show");
    card.setAttribute("aria-hidden", "true");
  };
  hidePreviewNow = hide;

  /** The zone that keeps the preview alive: the preview itself plus the card/group containing the active link. */
  const inKeepZone = (node: EventTarget | null) => {
    if (!(node instanceof Element)) return false;
    if (card?.contains(node)) return true;
    const owner = active?.closest(".nl-slip, .nl-also") ?? active;
    return !!(owner && owner.contains(node));
  };

  const scheduleHide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 450);
  };

  const showFor = (el: HTMLAnchorElement) => {
    if (!matchMedia(DESKTOP).matches) return;
    const imgSrc = el.dataset.previewImg;
    if (!imgSrc) return;
    clearTimeout(hideTimer);
    const c = ensure();
    const compact = !!el.closest(".nl-bridge");
    c.classList.toggle("is-compact", compact);
    c.dataset.site = el.dataset.previewSite ?? "";
    // The button opens Volume 1 there; the preview shows the front page, so it opens the front page.
    c.href = new URL("/", el.href).href;
    const shot = c.querySelector<HTMLElement>(".nl-preview-shot")!;
    shot.style.backgroundColor = el.dataset.previewBg ?? "";
    const img = c.querySelector<HTMLImageElement>("img")!;
    if (img.getAttribute("src") !== imgSrc) img.src = imgSrc;
    c.querySelector(".nl-preview-name")!.textContent = el.dataset.previewName ?? "";
    c.querySelector(".nl-preview-handle")!.textContent = el.dataset.previewHandle ?? "";
    c.querySelector(".nl-preview-tag")!.textContent = el.dataset.previewTag ?? "";
    c.classList.add("is-show");
    c.setAttribute("aria-hidden", "false");
    if (compact) {
      const r = el.getBoundingClientRect();
      const cw = c.offsetWidth || Math.round(window.innerWidth * 0.35);
      const ch = c.offsetHeight || Math.round(cw * 0.68);
      const pad = 16;
      const left = Math.max(pad, Math.min(window.innerWidth - cw - pad, Math.round(r.left)));
      let top = r.bottom + 10;
      if (top + ch > window.innerHeight - pad && r.top - ch - 10 >= pad) top = r.top - ch - 10;
      c.style.left = `${left}px`;
      c.style.top = `${Math.max(pad, Math.round(top))}px`;
    } else {
      c.style.left = "";
      c.style.top = "";
    }
  };

  document.addEventListener("pointerover", e => {
    const el = (e.target as Element).closest?.<HTMLAnchorElement>("a.nl-mention[data-preview-img]");
    if (el) {
      clearTimeout(hideTimer);
      if (el === active && card?.classList.contains("is-show")) return;
      active = el;
      clearTimeout(showTimer);
      // Swap immediately if already open, slight 90ms intent delay on first open
      const delay = card?.classList.contains("is-show") ? 0 : 90;
      showTimer = window.setTimeout(() => { if (active === el) showFor(el); }, delay);
      return;
    }
    if (!active) return;
    if (inKeepZone(e.target)) {
      clearTimeout(hideTimer);
    } else if (card?.classList.contains("is-show")) {
      scheduleHide();
    } else {
      clearTimeout(showTimer);
      active = null;
    }
  });
  document.addEventListener("pointerout", e => {
    if (!active) return;
    const to = e.relatedTarget;
    if (to && inKeepZone(to)) { clearTimeout(hideTimer); return; }
    if (!to) scheduleHide();
  });
  document.addEventListener("click", e => {
    if (!card?.classList.contains("is-show")) return;
    if (!inKeepZone(e.target)) hide();
  });
  document.addEventListener("focusin", e => {
    const el = (e.target as Element).closest?.<HTMLAnchorElement>("a.nl-mention[data-preview-img]");
    if (!el) return;
    active = el;
    showFor(el);
  });
  document.addEventListener("focusout", e => {
    if (!active) return;
    if (inKeepZone(e.relatedTarget)) return;
    if ((e.target as Element).closest?.("a.nl-mention") === active) scheduleHide();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
}

export function bindBridge() {
  syncHouseLinks(document);
  matchMedia(DESKTOP).addEventListener("change", () => syncHouseLinks(document));
  bindMentionPreviews();
  document.addEventListener("click", e => {
    const target = e.target as Element;
    if (target.closest?.(".nl-slip-close, .nl-slip-title a, .nl-slip-fan")) {
      close();
      return;
    }
    const link = target.closest?.<HTMLAnchorElement>("a[href]");
    if (link && link.origin === location.origin && /^\/(?:titles\/natural-law-|collections\/natural-law(?:\/|$))/.test(link.pathname)) {
      close();
    }
  });
  window.addEventListener("popstate", () => sync(true));
  document.addEventListener("keydown", e => {
    const el = slip();
    if (e.key === "Escape" && el?.classList.contains("is-open")) close();
  });

  const app = document.getElementById("app");
  if (app) {
    new MutationObserver(() => {
      syncHouseLinks(app);
      sync(true);
    }).observe(app, { childList: true, subtree: true });
  }
  if (isNaturalLawPage()) {
    close();
    return;
  }
  openAtShelves();
}
