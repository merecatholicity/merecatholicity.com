// The Natural Law floating publisher's slip, large desktop @handle homepage preview card,
// and cross-house link helper. Self-contained for American Paperbacks (press_split.test.ts).

const KEY = "america-nl-slip";
const DELAY = 1200;
const DESKTOP = "(min-width: 721px) and (hover: hover) and (pointer: fine)";

const readClosed = (): boolean => {
  try { return sessionStorage.getItem(KEY) === "closed"; } catch { return false; }
};
const writeClosed = () => {
  try { sessionStorage.setItem(KEY, "closed"); } catch { /* stay quiet */ }
};

/** Open sister-house links in a new tab on desktop, same tab on mobile; rewrite to sibling localhost ports locally. */
function syncHouseLinks(root: ParentNode) {
  const desktop = matchMedia(DESKTOP).matches;
  const local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const port = local ? Number(location.port) : 0;
  const base = port >= 100 ? port - 100 : 0;
  const map: Record<string, number> = base ? {
    "lerinspress.com": base,
    "americanpaperbacks.com": base + 100,
    "oldworldlibrary.com": base + 200,
  } : {};
  for (const a of root.querySelectorAll<HTMLAnchorElement>("a[data-house-link]")) {
    if (desktop) a.target = "_blank";
    else a.removeAttribute("target");
    if (!base) continue;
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
let state: "waiting" | "open" | "closed" = "waiting";
let bandInView = false;
let hidePreviewNow = () => {};

const sync = (kept = false) => {
  const el = slip();
  if (!el) return;
  const show = state === "open" && !bandInView;
  el.classList.toggle("is-open", show);
  if (kept && show) el.classList.add("is-kept");
  if (!show) hidePreviewNow();
};

const close = () => {
  state = "closed";
  writeClosed();
  hidePreviewNow();
  sync();
};

const open = () => {
  if (state !== "waiting") return;
  state = "open";
  sync();
};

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
        `<p class="nl-preview-hint">Click to open Volume 1 ↗</p>` +
      `</div>`;
    card.addEventListener("pointerenter", () => clearTimeout(hideTimer));
    card.addEventListener("pointerleave", e => {
      const to = e.relatedTarget as Element | null;
      if (to && active && active.contains(to)) return;
      scheduleHide();
    });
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

  const scheduleHide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(hide, 240);
  };

  const showFor = (el: HTMLAnchorElement) => {
    if (!matchMedia(DESKTOP).matches) return;
    const imgSrc = el.dataset.previewImg;
    if (!imgSrc) return;
    clearTimeout(hideTimer);
    const c = ensure();
    c.href = el.href;
    const shot = c.querySelector<HTMLElement>(".nl-preview-shot")!;
    shot.style.backgroundColor = el.dataset.previewBg ?? "";
    const img = c.querySelector<HTMLImageElement>("img")!;
    if (img.getAttribute("src") !== imgSrc) img.src = imgSrc;
    c.querySelector(".nl-preview-name")!.textContent = el.dataset.previewName ?? "";
    c.querySelector(".nl-preview-handle")!.textContent = el.dataset.previewHandle ?? "";
    c.querySelector(".nl-preview-tag")!.textContent = el.dataset.previewTag ?? "";
    c.classList.add("is-show");
    c.setAttribute("aria-hidden", "false");
  };

  document.addEventListener("pointerover", e => {
    const el = (e.target as Element).closest?.<HTMLAnchorElement>("a.nl-mention[data-preview-img]");
    if (!el) return;
    clearTimeout(hideTimer);
    if (el === active) return;
    active = el;
    clearTimeout(showTimer);
    showTimer = window.setTimeout(() => { if (active === el) showFor(el); }, 90);
  });
  document.addEventListener("pointerout", e => {
    if (!active) return;
    const from = (e.target as Element).closest?.("a.nl-mention");
    if (from !== active) return;
    const to = e.relatedTarget as Element | null;
    if (to && (active.contains(to) || card?.contains(to))) return;
    scheduleHide();
  });
  document.addEventListener("focusin", e => {
    const el = (e.target as Element).closest?.<HTMLAnchorElement>("a.nl-mention[data-preview-img]");
    if (!el) return;
    active = el;
    showFor(el);
  });
  document.addEventListener("focusout", e => {
    if (!active) return;
    const to = e.relatedTarget as Element | null;
    if (to && (active.contains(to) || card?.contains(to))) return;
    if ((e.target as Element).closest?.("a.nl-mention") === active) scheduleHide();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); });
}

export function bindBridge() {
  syncHouseLinks(document);
  matchMedia(DESKTOP).addEventListener("change", () => syncHouseLinks(document));
  bindMentionPreviews();
  document.addEventListener("click", e => {
    if (!(e.target as Element).closest?.(".nl-slip-close")) return;
    close();
  });
  document.addEventListener("keydown", e => {
    const el = slip();
    if (e.key === "Escape" && el?.classList.contains("is-open")) close();
  });

  // Hide the floating slip while the full in-page Natural Law bridge band is on screen.
  const io = new IntersectionObserver(entries => {
    bandInView = entries.some(e => e.isIntersecting);
    sync();
  }, { threshold: 0.15 });

  const observeBand = () => {
    io.disconnect();
    const band = document.querySelector(".nl-bridge");
    if (band) io.observe(band);
    else { bandInView = false; sync(true); }
  };
  observeBand();

  const app = document.getElementById("app");
  if (app) {
    new MutationObserver(() => {
      syncHouseLinks(app);
      observeBand();
      sync(true);
    }).observe(app, { childList: true, subtree: true });
  }
  if (readClosed()) { state = "closed"; return; }
  setTimeout(open, DELAY);
}
