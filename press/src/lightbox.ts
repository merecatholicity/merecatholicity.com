// Front/back cover switcher and click/tap-to-zoom lightbox for title covers and publisher plates.
// Delegated on document once from src/app.ts so it works across initial SSR paint and every Lit hop.
import { fitCover } from "./cover.ts";

interface ZoomItem {
  src: string;
  alt: string;
  caption: string;
}

interface DialogParts {
  dialog: HTMLDialogElement;
  stage: HTMLElement;
  img: HTMLImageElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  caption: HTMLElement;
  counter: HTMLElement;
}

const ZOOM_SCALE = 1.75;
let bound = false;
let parts: DialogParts | undefined;
let items: ZoomItem[] = [];
let index = 0;
let opener: HTMLElement | null = null;

function unzoom(): void {
  if (!parts) return;
  parts.img.classList.remove("is-zoomed");
  parts.stage.classList.remove("is-zoomed");
  parts.img.style.width = "";
  parts.img.style.height = "";
  parts.stage.scrollTo(0, 0);
}

function showAt(nextIndex: number): void {
  if (!parts || !items.length) return;
  index = ((nextIndex % items.length) + items.length) % items.length;
  const item = items[index]!;
  unzoom();
  parts.img.src = item.src;
  parts.img.alt = item.alt;
  parts.caption.textContent = item.caption;
  parts.counter.textContent = `${index + 1} / ${items.length}`;
  const solo = items.length <= 1;
  parts.prev.hidden = solo;
  parts.next.hidden = solo;
}

function close(): void {
  if (!parts?.dialog.open) return;
  unzoom();
  parts.dialog.close();
}

function toggleZoom(e: MouseEvent): void {
  if (!parts) return;
  const { img, stage } = parts;
  if (img.classList.contains("is-zoomed")) {
    unzoom();
    return;
  }
  const rect = img.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const relX = e.clientX ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0.5;
  const relY = e.clientY ? Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)) : 0.5;
  img.style.width = `${Math.round(rect.width * ZOOM_SCALE)}px`;
  img.style.height = `${Math.round(rect.height * ZOOM_SCALE)}px`;
  img.classList.add("is-zoomed");
  stage.classList.add("is-zoomed");
  stage.scrollLeft = Math.max(0, relX * stage.scrollWidth - stage.clientWidth / 2);
  stage.scrollTop = Math.max(0, relY * stage.scrollHeight - stage.clientHeight / 2);
}

function ensureDialog(): DialogParts {
  if (parts) return parts;
  const dialog = document.createElement("dialog");
  dialog.className = "press-lightbox";
  dialog.setAttribute("aria-label", "Image viewer");
  dialog.innerHTML = `<div class="lb-bar"><button type="button" class="lb-close" data-lb-close aria-label="Close">×</button></div>
<div class="lb-body">
  <button type="button" class="lb-nav lb-prev" data-lb-step="-1" aria-label="Previous image">←</button>
  <div class="lb-stage"><img class="lb-img" alt="" decoding="async"></div>
  <button type="button" class="lb-nav lb-next" data-lb-step="1" aria-label="Next image">→</button>
</div>
<div class="lb-foot"><p class="lb-caption"></p><p class="lb-counter" aria-live="polite"></p></div>`;
  document.body.append(dialog);

  const stage = dialog.querySelector<HTMLElement>(".lb-stage")!;
  const img = dialog.querySelector<HTMLImageElement>(".lb-img")!;
  const prev = dialog.querySelector<HTMLButtonElement>(".lb-prev")!;
  const next = dialog.querySelector<HTMLButtonElement>(".lb-next")!;
  const caption = dialog.querySelector<HTMLElement>(".lb-caption")!;
  const counter = dialog.querySelector<HTMLElement>(".lb-counter")!;

  dialog.addEventListener("close", () => {
    document.documentElement.classList.remove("press-lightbox-open");
    unzoom();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  });

  dialog.addEventListener("click", e => {
    const target = e.target as Element | null;
    if (!target) return;
    if (target.closest("[data-lb-close]")) {
      close();
      return;
    }
    const stepBtn = target.closest<HTMLElement>("[data-lb-step]");
    if (stepBtn) {
      showAt(index + Number(stepBtn.dataset.lbStep || 0));
      return;
    }
    if (target === img) {
      toggleZoom(e);
      return;
    }
    if (target === dialog || (target === stage && !img.classList.contains("is-zoomed"))) {
      close();
    }
  });

  dialog.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft" && items.length > 1) {
      e.preventDefault();
      showAt(index - 1);
    } else if (e.key === "ArrowRight" && items.length > 1) {
      e.preventDefault();
      showAt(index + 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });

  parts = { dialog, stage, img, prev, next, caption, counter };
  return parts;
}

function openFrom(trigger: HTMLElement, focusTarget: HTMLElement): void {
  if (typeof HTMLDialogElement !== "function" || !("showModal" in HTMLDialogElement.prototype)) return;
  const scope = trigger.closest(".book") ?? document;
  const nodes = [...scope.querySelectorAll<HTMLElement>("[data-zoom-src]")];
  const collected: ZoomItem[] = [];
  let start = 0;
  for (const el of nodes) {
    const src = el.dataset.zoomSrc;
    if (!src) continue;
    if (el === trigger) start = collected.length;
    collected.push({
      src,
      alt: el.dataset.zoomAlt ?? "",
      caption: el.dataset.zoomCaption ?? "",
    });
  }
  if (!collected.length) return;
  items = collected;
  opener = focusTarget;
  const p = ensureDialog();
  document.documentElement.classList.add("press-lightbox-open");
  showAt(start);
  if (!p.dialog.open) p.dialog.showModal();
  p.dialog.querySelector<HTMLElement>("[data-lb-close]")?.focus({ preventScroll: true });
}

function switchSide(btn: HTMLElement): void {
  const coverBox = btn.closest(".book-cover");
  if (!coverBox) return;
  const side = btn.dataset.coverSide;
  if (side !== "front" && side !== "back") return;
  const frontBtn = coverBox.querySelector<HTMLElement>(".cover-zoom:not(.cover-zoom-back)");
  const backBtn = coverBox.querySelector<HTMLElement>(".cover-zoom-back");
  if (!frontBtn || !backBtn) return;
  frontBtn.hidden = side === "back";
  backBtn.hidden = side !== "back";
  for (const b of coverBox.querySelectorAll<HTMLElement>("[data-cover-side]")) {
    b.setAttribute("aria-pressed", String(b.dataset.coverSide === side));
  }
  fitCover();
}

/** Reset any active cover view back to Front and close the lightbox on route navigation. */
export function resetCoverView(): void {
  close();
  for (const coverBox of document.querySelectorAll<HTMLElement>(".book-cover")) {
    const frontBtn = coverBox.querySelector<HTMLElement>(".cover-zoom:not(.cover-zoom-back)");
    const backBtn = coverBox.querySelector<HTMLElement>(".cover-zoom-back");
    if (frontBtn) frontBtn.hidden = false;
    if (backBtn) backBtn.hidden = true;
    for (const b of coverBox.querySelectorAll<HTMLElement>("[data-cover-side]")) {
      b.setAttribute("aria-pressed", String(b.dataset.coverSide === "front"));
    }
  }
}

export function bindLightbox(): void {
  if (bound) return;
  bound = true;

  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target) return;

    const sideBtn = target.closest<HTMLElement>("[data-cover-side]");
    if (sideBtn) {
      e.preventDefault();
      switchSide(sideBtn);
      return;
    }

    const activeZoomBtn = target.closest<HTMLElement>('[data-cover-zoom="active"]');
    if (activeZoomBtn) {
      e.preventDefault();
      const coverBox = activeZoomBtn.closest(".book-cover");
      const activeCover = coverBox?.querySelector<HTMLElement>(".cover-zoom:not([hidden])[data-zoom-src]")
        ?? coverBox?.querySelector<HTMLElement>("[data-zoom-src]");
      if (activeCover) openFrom(activeCover, activeZoomBtn);
      return;
    }

    const zoomBtn = target.closest<HTMLElement>("[data-zoom-src]");
    if (zoomBtn) {
      e.preventDefault();
      openFrom(zoomBtn, zoomBtn);
    }
  });
}
