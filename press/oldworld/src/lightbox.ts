// Front/back cover pager (swipeable scroll-snap track, zero autoscroll) and full-screen
// FLIP-morph lightbox modeled on adamschaefers.com/src/zoom.ts.
import { fitCover } from "./cover.ts";

interface ZoomItem {
  src: string;
  /** A sharper rendering (`-hd.webp`), swapped in once the reader zooms past 100%. */
  hd?: string;
  alt: string;
  caption: string;
  /** An A+ plate's words (titles.json `caption`), shown with the picture: under it, or beside it
   *  on a wide screen, never over it (owner, 2026-12-16). */
  text?: { head: string; dek: string; body: string };
  pillLabel: string;
  trigger: HTMLElement;
  thumbImg: HTMLImageElement | null;
  coverSide?: "front" | "back";
  /** Its place in the cover carousel, which follows the viewer back when it closes. */
  slide?: { box: HTMLElement; index: number };
}

interface DialogParts {
  dialog: HTMLDialogElement;
  frame: HTMLElement;
  img: HTMLImageElement;
  closeBtn: HTMLButtonElement;
  prev: HTMLButtonElement;
  next: HTMLButtonElement;
  footPrev: HTMLButtonElement;
  footNext: HTMLButtonElement;
  caption: HTMLElement;
  text: HTMLElement;
  textHead: HTMLElement;
  textDek: HTMLElement;
  textBody: HTMLElement;
  pills: HTMLElement;
  counter: HTMLElement;
  zoomRail: HTMLElement;
  zoomTrack: HTMLElement;
  zoomInBtn: HTMLButtonElement;
  zoomOutBtn: HTMLButtonElement;
  zoomReadout: HTMLButtonElement;
}

interface DragState {
  id: number;
  x: number;
  y: number;
  t: number;
  axis: "x" | "y" | "pan" | null;
  panStartX: number;
  panStartY: number;
  moved: boolean;
}

interface PinchState {
  startDist: number;
  startZoom: number;
  cx: number;
  cy: number;
  u: number;
  v: number;
}

const EASE = "cubic-bezier(.2, .9, .25, 1)";
const MORPH_MS = 380;
const FADE_MS = 220;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const CLICK_ZOOM = 2.4;
const boundTracks = new WeakSet<Element>();

let bound = false;
let parts: DialogParts | undefined;
let items: ZoomItem[] = [];
let index = 0;
let opener: HTMLElement | null = null;
let keyboard = false;
let openToken = 0;
let stepSeq = 0;
let activeAnim: Animation | null = null;
const activePointers = new Map<number, { x: number; y: number }>();
let pinch: PinchState | null = null;
let lastTap: { t: number; x: number; y: number } | null = null;
let drag: DragState | null = null;
let justDragged = false;
let zoom = MIN_ZOOM;
let panX = 0;
let panY = 0;
let railDragging = false;
let wheelPulseTimer: ReturnType<typeof setTimeout> | undefined;

const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const isFinePointer = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

function clampPan(): void {
  if (!parts || zoom <= MIN_ZOOM) {
    panX = 0;
    panY = 0;
    return;
  }
  const baseW = parts.img.offsetWidth || 1;
  const baseH = parts.img.offsetHeight || 1;
  const scaledW = baseW * zoom;
  const scaledH = baseH * zoom;
  const pad = isFinePointer() ? 144 : 24;
  const maxX = Math.max(0, (scaledW - Math.min(innerWidth - pad, baseW)) / 2);
  const maxY = Math.max(0, (scaledH - Math.min(innerHeight - pad, baseH)) / 2);
  panX = Math.max(-maxX, Math.min(maxX, panX));
  panY = Math.max(-maxY, Math.min(maxY, panY));
}

function zoomTransformString(): string {
  return zoom > MIN_ZOOM
    ? `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${zoom.toFixed(4)})`
    : "";
}

function syncZoomUI(): void {
  if (!parts) return;
  const pct = (zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
  const pctInt = Math.round(zoom * 100);
  parts.img.style.transform = zoomTransformString();
  parts.dialog.classList.toggle("is-zoomed", zoom > MIN_ZOOM);
  parts.zoomTrack.style.setProperty("--zoom-pct", `${(pct * 100).toFixed(2)}%`);
  parts.zoomTrack.setAttribute("aria-valuenow", String(pctInt));
  parts.zoomTrack.setAttribute("aria-valuetext", `${pctInt}%`);
  parts.zoomReadout.textContent = `${pctInt}%`;
  if (zoom > MIN_ZOOM) loadHd();
  parts.zoomOutBtn.disabled = zoom <= MIN_ZOOM + 0.001;
  parts.zoomInBtn.disabled = zoom >= MAX_ZOOM - 0.001;
}

function resetZoom(): void {
  zoom = MIN_ZOOM;
  panX = 0;
  panY = 0;
  pinch = null;
  if (parts) {
    parts.dialog.classList.remove("is-panning");
    syncZoomUI();
  }
}

function setZoom(nextZoom: number, clientX?: number, clientY?: number): void {
  if (!parts) return;
  activeAnim?.cancel();
  activeAnim = null;
  const z = nextZoom <= MIN_ZOOM + 0.03 ? MIN_ZOOM : Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
  if (z === MIN_ZOOM) {
    zoom = MIN_ZOOM;
    panX = 0;
    panY = 0;
    syncZoomUI();
    return;
  }
  const ratio = z / zoom;
  if (clientX !== undefined && clientY !== undefined) {
    // The image's own centre (its box less the pan), not the frame's: the frame also holds a
    // plate's words, so its centre is not the picture's.
    const ir = parts.img.getBoundingClientRect();
    const cx = ir.left + ir.width / 2 - panX;
    const cy = ir.top + ir.height / 2 - panY;
    const ox = clientX - cx;
    const oy = clientY - cy;
    panX = ox - (ox - panX) * ratio;
    panY = oy - (oy - panY) * ratio;
  } else {
    panX *= ratio;
    panY *= ratio;
  }
  zoom = z;
  clampPan();
  syncZoomUI();
}

function pulseZoomRail(): void {
  if (!parts) return;
  parts.zoomRail.classList.add("is-scrolling");
  clearTimeout(wheelPulseTimer);
  wheelPulseTimer = setTimeout(() => {
    parts?.zoomRail.classList.remove("is-scrolling");
  }, 360);
}

function setZoomFromRailY(clientY: number): void {
  if (!parts) return;
  const r = parts.zoomTrack.getBoundingClientRect();
  if (r.height <= 0) return;
  const frac = Math.max(0, Math.min(1, 1 - (clientY - r.top) / r.height));
  setZoom(MIN_ZOOM + frac * (MAX_ZOOM - MIN_ZOOM));
}

// The cover carousel (views.ts titlePage): the front, the back, then each spread and plate
// (owner, 2026-12-16: "it should still scroll and cycle through the images").
const slidesOf = (track: Element | null | undefined): HTMLElement[] =>
  track ? [...track.querySelectorAll<HTMLElement>(":scope > .cover-slide")] : [];

function coverIndexOf(track: HTMLElement): number {
  const w = track.clientWidth || 1;
  const last = Math.max(0, slidesOf(track).length - 1);
  return Math.max(0, Math.min(last, Math.round(track.scrollLeft / w)));
}

function syncCoverUI(coverBox: HTMLElement, activeIdx: number): void {
  const slides = slidesOf(coverBox.querySelector(".cover-track"));
  const n = Math.max(1, slides.length);
  const clamped = Math.max(0, Math.min(n - 1, activeIdx));
  const slide = slides[clamped];
  coverBox.dataset.activeSide = slide?.dataset.coverPanel ?? "front";
  for (const b of coverBox.querySelectorAll<HTMLElement>("[data-cover-go]")) {
    b.setAttribute("aria-pressed", String(Number(b.dataset.coverGo) === clamped));
  }
  const count = coverBox.querySelector<HTMLElement>(".cover-count");
  if (count) count.textContent = `${clamped + 1} / ${n}`;
  const label = coverBox.querySelector<HTMLElement>(".cover-label");
  if (label) label.textContent = slide?.dataset.coverLabel ?? "";
  fitCover();
}

function goToCoverSlide(coverBox: HTMLElement, nextIdx: number, instant = false): void {
  const track = coverBox.querySelector<HTMLElement>(".cover-track");
  const n = slidesOf(track).length;
  const clamped = Math.max(0, Math.min(Math.max(0, n - 1), nextIdx));
  syncCoverUI(coverBox, clamped);
  if (!track) return;
  const w = track.clientWidth || 1;
  if (instant || reducedMotion()) {
    track.style.scrollBehavior = "auto";
    track.scrollLeft = clamped * w;
    track.style.scrollBehavior = "";
  } else {
    track.scrollTo({ left: clamped * w, behavior: "smooth" });
  }
}

/** The arrows cycle: past the last picture comes the front again, before the front the last. */
function stepCover(coverBox: HTMLElement, delta: number): void {
  const track = coverBox.querySelector<HTMLElement>(".cover-track");
  const n = slidesOf(track).length;
  if (!track || n < 2) return;
  goToCoverSlide(coverBox, (((coverIndexOf(track) + delta) % n) + n) % n);
}

/** Bind swipeable Front/Back cover tracks inside `root` (once per track element). */
export function bindCoverPager(root: ParentNode = document): void {
  for (const track of root.querySelectorAll<HTMLElement>(".cover-track")) {
    if (boundTracks.has(track)) continue;
    boundTracks.add(track);

    const coverBox = track.closest<HTMLElement>(".book-cover");
    const slides = slidesOf(track);
    if (!coverBox || slides.length < 2) continue;

    syncCoverUI(coverBox, coverIndexOf(track));

    let quiet: ReturnType<typeof setTimeout> | undefined;
    const syncNow = () => syncCoverUI(coverBox, coverIndexOf(track));

    if (typeof IntersectionObserver === "function") {
      const seen = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = slides.indexOf(entry.target as HTMLElement);
          if (idx >= 0) syncCoverUI(coverBox, idx);
        }
      }, { root: track, threshold: 0.6 });
      for (const s of slides) seen.observe(s);
    }

    track.addEventListener("scroll", () => {
      clearTimeout(quiet);
      quiet = setTimeout(syncNow, 80);
    }, { passive: true });
    track.addEventListener("scrollend", syncNow);

    track.addEventListener("keydown", e => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepCover(coverBox, -1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepCover(coverBox, 1);
      }
    });

    // Desktop mouse drag (matches carousel.ts, without autoscroll).
    track.addEventListener("dragstart", e => e.preventDefault());
    let trackDrag: { x: number; left: number; t: number; moved: boolean } | undefined;

    track.addEventListener("pointerdown", e => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      trackDrag = { x: e.clientX, left: track.scrollLeft, t: e.timeStamp, moved: false };
    });

    track.addEventListener("pointermove", e => {
      if (!trackDrag) return;
      const dx = e.clientX - trackDrag.x;
      if (!trackDrag.moved && Math.abs(dx) < 6) return;
      if (!trackDrag.moved) {
        trackDrag.moved = true;
        try { track.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        track.classList.add("is-dragging");
      }
      track.scrollLeft = trackDrag.left - dx;
    });

    const releaseTrack = (e: PointerEvent) => {
      if (!trackDrag) return;
      const d = trackDrag;
      trackDrag = undefined;
      if (!d.moved) return;
      const dx = e.clientX - d.x;
      const w = track.clientWidth || 1;
      const from = Math.round(d.left / w);
      const far = Math.abs(dx) > w / 5 || (Math.abs(dx) > 35 && e.timeStamp - d.t < 300);
      const target = Math.max(0, Math.min(slides.length - 1, far ? from + (dx < 0 ? 1 : -1) : from));
      goToCoverSlide(coverBox, target);
      setTimeout(() => {
        track.classList.remove("is-dragging");
        syncCoverUI(coverBox, target);
      }, reducedMotion() ? 0 : 350);
      const swallow = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); };
      track.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => track.removeEventListener("click", swallow, { capture: true }), 0);
    };

    track.addEventListener("pointerup", releaseTrack);
    track.addEventListener("pointercancel", releaseTrack);
  }
}

function renderPills(): void {
  if (!parts) return;
  const solo = items.length <= 1;
  parts.pills.hidden = solo;
  if (solo) {
    parts.pills.replaceChildren();
    return;
  }
  const buttons = items.map((item, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lb-pill";
    b.dataset.lbIndex = String(i);
    b.textContent = item.pillLabel;
    b.setAttribute("aria-label", item.text?.head || item.caption || `Image ${item.pillLabel}`);
    b.setAttribute("aria-current", i === index ? "true" : "false");
    return b;
  });
  parts.pills.replaceChildren(...buttons);
}

function updatePillsActive(): void {
  if (!parts) return;
  for (const pill of parts.pills.querySelectorAll<HTMLElement>("[data-lb-index]")) {
    pill.setAttribute("aria-current", String(Number(pill.dataset.lbIndex) === index));
  }
}

// The page's image is sized for the screen, so at 200-400% its type went soft (owner,
// 2026-12-15). The first zoom fetches the item's sharper `-hd.webp` and swaps it in once it has
// decoded, pinning the image's laid-out size first so the larger file never grows its box.
let hdSeq = 0;
function loadHd(): void {
  if (!parts) return;
  const item = items[index];
  const img = parts.img;
  if (!item?.hd || img.dataset.hd === item.hd) return;
  img.dataset.hd = item.hd;
  const seq = ++hdSeq;
  const pre = new Image();
  pre.decoding = "async";
  pre.src = item.hd;
  pre.decode().then(() => {
    if (seq !== hdSeq || !parts || parts.img.dataset.hd !== item.hd) return;
    if (img.offsetWidth && img.offsetHeight) {
      img.style.width = `${img.offsetWidth}px`;
      img.style.height = `${img.offsetHeight}px`;
    }
    img.src = item.hd!;
  }, () => { /* the screen-sized image stays */ });
}

function showAt(nextIndex: number): void {
  if (!parts || !items.length) return;
  resetZoom();
  index = ((nextIndex % items.length) + items.length) % items.length;
  const item = items[index]!;
  hdSeq += 1;
  delete parts.img.dataset.hd;
  parts.img.style.width = "";
  parts.img.style.height = "";
  parts.img.src = item.src;
  parts.img.alt = item.alt;
  parts.caption.textContent = item.caption;
  const text = item.text;
  parts.dialog.classList.toggle("has-text", !!text);
  parts.text.hidden = !text;
  parts.textHead.textContent = text?.head ?? "";
  parts.textDek.textContent = text?.dek ?? "";
  parts.textDek.hidden = !text?.dek;
  parts.textBody.textContent = text?.body ?? "";
  parts.text.scrollTop = 0;
  requestAnimationFrame(fitText);
  if (text) parts.img.setAttribute("aria-describedby", "lb-text");
  else parts.img.removeAttribute("aria-describedby");
  parts.counter.textContent = `${index + 1} / ${items.length}`;
  const solo = items.length <= 1;
  parts.dialog.classList.toggle("is-solo", solo);
  parts.prev.hidden = solo;
  parts.next.hidden = solo;
  parts.footPrev.hidden = solo;
  parts.footNext.hidden = solo;
  updatePillsActive();
  prewarmAdjacent();
}

/** Quietly warm the previous and next images so stepping with arrows or swipes is immediate. */
function prewarmAdjacent(): void {
  if (items.length <= 1) return;
  for (const d of [-1, 1]) {
    const it = items[((index + d) % items.length + items.length) % items.length];
    if (!it) continue;
    const pre = new Image();
    pre.decoding = "async";
    pre.src = it.src;
  }
}

// The words' box leaves room for the foot (its real height: on a phone the pills may wrap) and
// fades its last lines while more lie below.
function syncMore(): void {
  if (!parts) return;
  const t = parts.text;
  t.classList.toggle("is-more", !t.hidden && t.scrollTop + t.clientHeight < t.scrollHeight - 2);
}

function fitText(): void {
  if (!parts) return;
  const foot = parts.dialog.querySelector<HTMLElement>(".lb-foot");
  if (foot) parts.dialog.style.setProperty("--lb-foot-h", `${foot.offsetHeight}px`);
  syncMore();
}

function isRectVisible(rect: DOMRect): boolean {
  return rect.width > 0 && rect.height > 0
    && rect.bottom > 0 && rect.top < innerHeight
    && rect.right > 0 && rect.left < innerWidth;
}

function morph(
  big: HTMLImageElement,
  small: HTMLImageElement,
  reverse: boolean,
  from = "none",
): Animation | null {
  big.style.transform = "";
  const a = small.getBoundingClientRect();
  const b = big.getBoundingClientRect();
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return null;
  if (reverse && !isRectVisible(a)) return null;

  const style = getComputedStyle(small);
  const pos = style.objectPosition.split(" ").map(v => parseFloat(v) / 100);
  const px = Number.isFinite(pos[0]) ? pos[0]! : 0.5;
  const py = Number.isFinite(pos[1]) ? pos[1]! : 0.5;
  const wide = b.width / b.height > a.width / a.height;
  const w = wide ? b.height * a.width / a.height : b.width;
  const h = wide ? b.height : b.width * a.height / a.width;
  const left = (b.width - w) * px;
  const top = (b.height - h) * py;
  const right = b.width - w - left;
  const bottom = b.height - h - top;
  const s = a.width / w;
  const rawRadius = parseFloat(style.borderTopLeftRadius) || 0;
  const radius = style.borderTopLeftRadius.endsWith("%") ? rawRadius / 100 * w : rawRadius / s;
  const dx = a.left + a.width / 2 - (b.left + b.width / 2) - s * (left + w / 2 - b.width / 2);
  const dy = a.top + a.height / 2 - (b.top + b.height / 2) - s * (top + h / 2 - b.height / 2);

  const frames: Keyframe[] = [
    { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)` },
    { transform: from, clipPath: "inset(-120px -120px -120px -120px round 0px)" },
  ];
  if (reverse) frames.reverse();
  return big.animate(frames, { duration: reducedMotion() ? 0 : MORPH_MS, easing: EASE });
}

function animateStep(): void {
  if (!parts || reducedMotion()) return;
  activeAnim?.cancel();
  activeAnim = parts.img.animate(
    [{ opacity: 0.35 }, { opacity: 1 }],
    { duration: 160, easing: "ease-out" },
  );
  if (!parts.text.hidden) {
    parts.text.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
  }
}

function goToIndex(nextIndex: number): void {
  if (!items.length || !parts) return;
  const resolved = ((nextIndex % items.length) + items.length) % items.length;
  if (resolved === index) return;
  const seq = ++stepSeq;
  const target = items[resolved]!;
  // Update index and footer immediately so rapid arrow clicks advance smoothly.
  index = resolved;
  updatePillsActive();
  parts.counter.textContent = `${index + 1} / ${items.length}`;
  parts.caption.textContent = target.caption;
  // Decode the incoming image off-screen before swapping img.src so the old image never jerks
  // sideways or snaps dimensions mid-animation while the next picture decodes.
  const pre = new Image();
  pre.decoding = "async";
  pre.src = target.src;
  const commit = () => {
    if (seq !== stepSeq || !parts?.dialog.open || parts.dialog.classList.contains("is-closing")) return;
    parts.img.style.transform = "";
    showAt(resolved);
    animateStep();
  };
  if (pre.complete && pre.naturalWidth > 0) commit();
  else pre.decode().then(commit, commit);
}

function stepBy(delta: number): void {
  if (items.length <= 1) return;
  goToIndex(index + delta);
}

// A new opening stops every animation on the big image, its handlers first. A close still
// running when the reader reopens would otherwise fire its oncancel a frame later (animation
// events are queued) and shut the new view; and a fade's `fill: forwards` (opacity 0) left on
// the image would keep it dark (owner, 2026-12-16: "the image does not load").
function stopImgAnimations(): void {
  if (!parts) return;
  const img = parts.img;
  const anims = typeof img.getAnimations === "function" ? img.getAnimations() : activeAnim ? [activeAnim] : [];
  for (const a of anims) {
    a.onfinish = null;
    a.oncancel = null;
    a.cancel();
  }
  activeAnim = null;
}

function finishClose(): void {
  if (!parts) return;
  // The fade-out close holds its last frame (fill: "forwards"): left on the image it kept the NEXT
  // opening at opacity 0 once that opening's own animation ended (a spread opened after closing
  // on a cover scrolled off screen showed nothing).
  for (const a of parts.img.getAnimations()) a.cancel();
  activeAnim = null;
  zoom = MIN_ZOOM;
  panX = 0;
  panY = 0;
  railDragging = false;
  parts.img.style.transform = "";
  parts.img.style.opacity = "";
  parts.dialog.style.removeProperty("--drag");
  parts.dialog.classList.remove("is-closing", "is-zoomed", "is-panning");
  parts.zoomRail.classList.remove("is-scrolling");
  if (parts.dialog.open) parts.dialog.close();
}

function close(fromTransform?: string, immediate = false): void {
  if (!parts?.dialog.open) return;
  stepSeq += 1;
  activePointers.clear();
  pinch = null;
  lastTap = null;
  drag = null;
  justDragged = false;
  railDragging = false;
  const startTransform = fromTransform ?? (zoom > MIN_ZOOM ? zoomTransformString() : undefined);

  if (immediate) {
    activeAnim?.cancel();
    finishClose();
    return;
  }

  if (parts.dialog.classList.contains("is-closing")) return;
  parts.dialog.classList.add("is-closing");
  activeAnim?.cancel();
  activeAnim = null;

  // The cover carousel follows the viewer: it shows the picture the reader closed on.
  const current = items[index];
  if (current?.slide?.box.isConnected) goToCoverSlide(current.slide.box, current.slide.index, true);

  const small = current?.thumbImg?.isConnected ? current.thumbImg : null;
  let anim = small ? morph(parts.img, small, true, startTransform || "none") : null;
  if (!anim) {
    const start = startTransform || "none";
    const endTransform = start === "none" ? "scale(0.92)" : `${start} scale(0.92)`;
    anim = parts.img.animate(
      [{ opacity: 1, transform: start }, { opacity: 0, transform: endTransform }],
      { duration: reducedMotion() ? 0 : FADE_MS, easing: EASE, fill: "forwards" },
    );
  }
  activeAnim = anim;
  let done = false;
  const settle = () => {
    if (done) return;
    done = true;
    finishClose();
  };
  anim.onfinish = settle;
  anim.oncancel = settle;
}

function springBack(): void {
  if (!parts) return;
  const from = parts.img.style.transform || "none";
  parts.img.style.transform = "";
  parts.dialog.style.removeProperty("--drag");
  activeAnim?.cancel();
  activeAnim = parts.img.animate(
    [{ transform: from }, { transform: "none" }],
    { duration: reducedMotion() ? 0 : 250, easing: EASE },
  );
}

function ensureDialog(): DialogParts {
  if (parts) return parts;
  const dialog = document.createElement("dialog");
  dialog.className = "press-lightbox";
  dialog.tabIndex = -1;
  dialog.setAttribute("aria-label", "Image viewer");
  dialog.innerHTML = `<button type="button" class="lb-close" data-lb-close aria-label="Close">×</button>
<button type="button" class="lb-nav lb-prev" data-lb-step="-1" aria-label="Previous image">‹</button>
<figure class="lb-frame"><img class="lb-img" alt="" decoding="async" draggable="false"><figcaption class="lb-text" id="lb-text" hidden>
  <p class="lb-head"></p><p class="lb-dek"></p><p class="lb-body"></p>
</figcaption></figure>
<button type="button" class="lb-nav lb-next" data-lb-step="1" aria-label="Next image">›</button>
<div class="lb-zoom-rail" aria-label="Zoom controls">
  <div class="lb-zoom-hint" aria-hidden="true" title="Scroll mouse wheel to zoom">
    <svg class="lb-mouse-ico" viewBox="0 0 24 34" width="22" height="31" fill="none" stroke="currentColor" stroke-width="1.7">
      <rect x="2" y="2" width="20" height="30" rx="10"/>
      <line class="lb-mouse-wheel" x1="12" y1="7.5" x2="12" y2="14.5" stroke-width="2.6" stroke-linecap="round"/>
    </svg>
    <span class="lb-zoom-hint-text">Scroll</span>
  </div>
  <button type="button" class="lb-zoom-btn" data-lb-zoom="in" aria-label="Zoom in" title="Zoom in (+)">+</button>
  <div class="lb-zoom-track" role="slider" tabindex="0" aria-label="Zoom level" aria-orientation="vertical" aria-valuemin="100" aria-valuemax="400" aria-valuenow="100" aria-valuetext="100%">
    <div class="lb-zoom-ticks" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
    <div class="lb-zoom-fill"></div>
    <div class="lb-zoom-thumb"></div>
  </div>
  <button type="button" class="lb-zoom-btn" data-lb-zoom="out" aria-label="Zoom out" title="Zoom out (−)">−</button>
  <button type="button" class="lb-zoom-readout" data-lb-zoom="reset" aria-label="Reset zoom to 100%" title="Click to reset zoom">100%</button>
</div>
<div class="lb-foot">
  <button type="button" class="lb-foot-step" data-lb-step="-1" aria-label="Previous image">‹</button>
  <p class="lb-caption"></p>
  <div class="lb-pills" role="group" aria-label="Images"></div>
  <p class="lb-counter" aria-live="polite"></p>
  <button type="button" class="lb-foot-step" data-lb-step="1" aria-label="Next image">›</button>
</div>`;
  document.body.append(dialog);

  const frame = dialog.querySelector<HTMLElement>(".lb-frame")!;
  const img = dialog.querySelector<HTMLImageElement>(".lb-img")!;
  const closeBtn = dialog.querySelector<HTMLButtonElement>(".lb-close")!;
  const prev = dialog.querySelector<HTMLButtonElement>(".lb-prev")!;
  const next = dialog.querySelector<HTMLButtonElement>(".lb-next")!;
  const footSteps = dialog.querySelectorAll<HTMLButtonElement>(".lb-foot-step");
  const footPrev = footSteps[0]!;
  const footNext = footSteps[1]!;
  const caption = dialog.querySelector<HTMLElement>(".lb-caption")!;
  const text = dialog.querySelector<HTMLElement>(".lb-text")!;
  const textHead = text.querySelector<HTMLElement>(".lb-head")!;
  const textDek = text.querySelector<HTMLElement>(".lb-dek")!;
  const textBody = text.querySelector<HTMLElement>(".lb-body")!;
  const pills = dialog.querySelector<HTMLElement>(".lb-pills")!;
  const counter = dialog.querySelector<HTMLElement>(".lb-counter")!;
  const zoomRail = dialog.querySelector<HTMLElement>(".lb-zoom-rail")!;
  const zoomTrack = dialog.querySelector<HTMLElement>(".lb-zoom-track")!;
  const zoomInBtn = dialog.querySelector<HTMLButtonElement>('[data-lb-zoom="in"]')!;
  const zoomOutBtn = dialog.querySelector<HTMLButtonElement>('[data-lb-zoom="out"]')!;
  const zoomReadout = dialog.querySelector<HTMLButtonElement>('[data-lb-zoom="reset"]')!;

  dialog.addEventListener("close", () => {
    document.documentElement.classList.remove("press-lightbox-open");
    dialog.classList.remove("is-closing", "is-zoomed", "is-panning");
    zoomRail.classList.remove("is-scrolling");
    dialog.style.removeProperty("--drag");
    zoom = MIN_ZOOM;
    panX = 0;
    panY = 0;
    railDragging = false;
    img.style.transform = "";
    img.style.opacity = "";
    activePointers.clear();
    pinch = null;
    lastTap = null;
    drag = null;
    const targetOpener = opener;
    const shouldFocus = keyboard;
    opener = null;
    keyboard = false;
    if (targetOpener?.isConnected) {
      if (shouldFocus) {
        targetOpener.focus({ preventScroll: true });
      } else {
        if (document.activeElement === targetOpener) targetOpener.blur();
        queueMicrotask(() => {
          if (document.activeElement === targetOpener) targetOpener.blur();
        });
      }
    }
  });

  dialog.addEventListener("cancel", e => {
    e.preventDefault();
    keyboard = true;
    close();
  });

  // Desktop mouse-wheel zoom (anchored at cursor; never alters mobile touch pinch-zoom).
  dialog.addEventListener("wheel", e => {
    if (!dialog.open || dialog.classList.contains("is-closing")) return;
    // Over a plate's words the wheel scrolls them (when they overflow), never zooms.
    if ((e.target as Element | null)?.closest(".lb-text") && zoom <= MIN_ZOOM) return;
    e.preventDefault();
    const scale = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 240 : 1;
    const dy = e.deltaY * scale;
    if (!dy) return;
    const factor = Math.exp(-dy * 0.0024);
    setZoom(zoom * factor, e.clientX, e.clientY);
    pulseZoomRail();
  }, { passive: false });

  // Interactive drag/click scrubbing on the right-side vertical zoom rail.
  zoomTrack.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    railDragging = true;
    try { zoomTrack.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setZoomFromRailY(e.clientY);
  });
  zoomTrack.addEventListener("pointermove", e => {
    if (!railDragging) return;
    e.preventDefault();
    e.stopPropagation();
    setZoomFromRailY(e.clientY);
  });
  const endRailDrag = (e: PointerEvent) => {
    if (!railDragging) return;
    e.stopPropagation();
    railDragging = false;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
  };
  zoomTrack.addEventListener("pointerup", endRailDrag);
  zoomTrack.addEventListener("pointercancel", endRailDrag);
  zoomTrack.addEventListener("keydown", e => {
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      setZoom(zoom + 0.35);
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      setZoom(zoom - 0.35);
    } else if (e.key === "Home") {
      e.preventDefault();
      resetZoom();
    } else if (e.key === "End") {
      e.preventDefault();
      setZoom(MAX_ZOOM);
    }
  });

  // Prevent iOS Safari legacy gesture events from scaling the dialog chrome instead of the image,
  // and prevent native browser image drag-and-drop from hijacking desktop click-and-drag panning.
  dialog.addEventListener("gesturestart", e => e.preventDefault());
  dialog.addEventListener("gesturechange", e => e.preventDefault());
  dialog.addEventListener("dragstart", e => e.preventDefault());

  function beginPinch(): void {
    if (activePointers.size !== 2) return;
    const [p1, p2] = [...activePointers.values()];
    const startDist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y);
    if (startDist < 4) return;
    activeAnim?.cancel();
    activeAnim = null;
    const midX = (p1!.x + p2!.x) / 2;
    const midY = (p1!.y + p2!.y) / 2;
    const ir = img.getBoundingClientRect();
    const cx = ir.left + ir.width / 2 - panX;
    const cy = ir.top + ir.height / 2 - panY;
    pinch = {
      startDist,
      startZoom: zoom,
      cx,
      cy,
      u: (midX - cx - panX) / zoom,
      v: (midY - cy - panY) / zoom,
    };
    dialog.classList.add("is-panning");
  }

  dialog.addEventListener("pointerdown", e => {
    if (dialog.classList.contains("is-closing")) return;
    const target = e.target as Element | null;
    // The words scroll natively under a finger: no swipe, pull, or pinch starts on controls/text.
    if (target?.closest("button, .lb-zoom-rail, .lb-foot, .lb-text")) return;
    if (e.pointerType !== "mouse") {
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // Two-finger pinch-zoom anchored directly between the fingertips.
      if (activePointers.size === 2) {
        if (drag?.moved && drag.axis !== "pan") {
          img.style.transform = "";
          dialog.style.removeProperty("--drag");
        }
        drag = null;
        lastTap = null;
        beginPinch();
        return;
      }
      if (activePointers.size > 2) return;
    }
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    // Pan when zoomed in (both desktop mouse and mobile touch).
    if (zoom > MIN_ZOOM) {
      if (e.pointerType === "mouse") e.preventDefault();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, axis: "pan", panStartX: panX, panStartY: panY, moved: false };
      return;
    }
    // Desktop mouse at 1x: don't hijack click-to-zoom with vertical pull-to-close drag.
    if (e.pointerType === "mouse" && isFinePointer()) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, axis: null, panStartX: 0, panStartY: 0, moved: false };
  });

  dialog.addEventListener("pointermove", e => {
    const pt = activePointers.get(e.pointerId);
    if (pt) {
      pt.x = e.clientX;
      pt.y = e.clientY;
    }
    if (pinch && activePointers.size >= 2) {
      const [p1, p2] = [...activePointers.values()];
      const dist = Math.hypot(p2!.x - p1!.x, p2!.y - p1!.y);
      const midX = (p1!.x + p2!.x) / 2;
      const midY = (p1!.y + p2!.y) / 2;
      const raw = pinch.startZoom * (dist / pinch.startDist);
      const nextZoom = raw <= MIN_ZOOM + 0.02 ? MIN_ZOOM : Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, raw));
      zoom = nextZoom;
      if (zoom <= MIN_ZOOM) {
        panX = 0;
        panY = 0;
      } else {
        panX = midX - pinch.cx - pinch.u * zoom;
        panY = midY - pinch.cy - pinch.v * zoom;
        clampPan();
      }
      syncZoomUI();
      return;
    }
    if (!drag || e.pointerId !== drag.id || (e.pointerType !== "mouse" && activePointers.size > 1)) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.axis === "pan") {
      if (!drag.moved && Math.hypot(dx, dy) <= 3) return;
      if (!drag.moved) {
        drag.moved = true;
        dialog.classList.add("is-panning");
        try { dialog.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
      e.preventDefault();
      panX = drag.panStartX + dx;
      panY = drag.panStartY + dy;
      clampPan();
      syncZoomUI();
      return;
    }
    if (!drag.axis) {
      if (Math.hypot(dx, dy) <= 10) return;
      drag.axis = Math.abs(dx) > Math.abs(dy) && items.length > 1 ? "x" : "y";
      drag.moved = true;
      try { dialog.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (drag.axis === "x") {
      img.style.transform = `translateX(${dx}px)`;
    } else {
      const far = Math.min(Math.hypot(dx, dy) / 300, 1);
      img.style.transform = `translate(${dx}px, ${dy}px) scale(${1 - far * 0.25})`;
      dialog.style.setProperty("--drag", String(far));
    }
  });

  const releasePointer = (e: PointerEvent) => {
    activePointers.delete(e.pointerId);
    if (pinch) {
      if (activePointers.size < 2) {
        pinch = null;
        dialog.classList.remove("is-panning");
        justDragged = true;
        setTimeout(() => { justDragged = false; }, 120);
        if (zoom <= MIN_ZOOM + 0.04) {
          resetZoom();
        } else if (activePointers.size === 1) {
          // Seamless handoff from 2-finger pinch to 1-finger pan with the remaining finger.
          const [[remId, remPt]] = [...activePointers.entries()];
          drag = { id: remId, x: remPt.x, y: remPt.y, t: e.timeStamp, axis: "pan", panStartX: panX, panStartY: panY, moved: true };
          dialog.classList.add("is-panning");
        }
      }
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    dialog.classList.remove("is-panning");
    if (!d.moved) {
      // Touch double-tap on the image toggles 1x <-> 2.4x anchored at the tap point.
      if (e.type === "pointerup" && e.pointerType !== "mouse" && (e.target as Element | null)?.closest(".lb-img")) {
        const now = e.timeStamp;
        if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 36) {
          lastTap = null;
          justDragged = true;
          setTimeout(() => { justDragged = false; }, 120);
          if (zoom > MIN_ZOOM) resetZoom();
          else setZoom(CLICK_ZOOM, e.clientX, e.clientY);
        } else {
          lastTap = { t: now, x: e.clientX, y: e.clientY };
        }
      }
      return;
    }

    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);

    if (d.axis === "pan") return;

    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const dt = Math.max(1, e.timeStamp - d.t);

    if (d.axis === "x") {
      const dist = Math.abs(dx);
      const fast = dist > 20 && dist / dt > 0.45;
      if (e.type === "pointerup" && (dist > 60 || fast)) {
        stepBy(dx < 0 ? 1 : -1);
      } else {
        springBack();
      }
    } else {
      const far = Math.hypot(dx, dy);
      const from = img.style.transform;
      if (e.type === "pointerup" && (far > 90 || (far > 20 && far / dt > 0.5))) {
        close(from);
      } else {
        springBack();
      }
    }
  };

  dialog.addEventListener("pointerup", releasePointer);
  dialog.addEventListener("pointercancel", releasePointer);

  // Desktop double-click on image toggles 1x <-> 2.4x cleanly anchored at the cursor.
  img.addEventListener("dblclick", e => {
    if (!isFinePointer()) return;
    e.preventDefault();
    e.stopPropagation();
    if (zoom > MIN_ZOOM) resetZoom();
    else setZoom(CLICK_ZOOM, e.clientX, e.clientY);
  });

  dialog.addEventListener("click", e => {
    if (justDragged) {
      justDragged = false;
      return;
    }
    const target = e.target as Element | null;
    if (!target) return;
    if (target.closest("[data-lb-close]")) {
      if (e.detail === 0) keyboard = true;
      close();
      return;
    }
    const zoomBtn = target.closest<HTMLElement>("[data-lb-zoom]");
    if (zoomBtn) {
      const act = zoomBtn.dataset.lbZoom;
      if (act === "in") setZoom(zoom * 1.35);
      else if (act === "out") setZoom(zoom / 1.35);
      else if (act === "reset") resetZoom();
      return;
    }
    // The page buttons (‹ › and the Front/Back/1-6 pills) live INSIDE .lb-foot: they are read
    // before the rail-and-foot guard, which used to swallow every one of them (owner, 2026-12-15).
    const stepBtn = target.closest<HTMLElement>("[data-lb-step]");
    if (stepBtn) {
      stepBy(Number(stepBtn.dataset.lbStep || 0));
      return;
    }
    const pillBtn = target.closest<HTMLElement>("[data-lb-index]");
    if (pillBtn) {
      goToIndex(Number(pillBtn.dataset.lbIndex || 0));
      return;
    }
    if (target.closest(".lb-zoom-rail, .lb-foot, .lb-text")) return;
    // Clicking/tapping the image itself never closes the viewer (use backdrop, x, swipe down, or
    // Esc). On desktop fine pointer at 1x, clicking zooms in; on mobile, double-tap or pinch zooms.
    if (target.closest(".lb-img")) {
      if (isFinePointer() && zoom <= MIN_ZOOM) setZoom(CLICK_ZOOM, e.clientX, e.clientY);
      return;
    }
    if (!target.closest("button")) {
      if (e.detail === 0) keyboard = true;
      close();
    }
  });

  dialog.addEventListener("keydown", e => {
    if (e.key === "ArrowLeft" && items.length > 1) {
      e.preventDefault();
      stepBy(-1);
    } else if (e.key === "ArrowRight" && items.length > 1) {
      e.preventDefault();
      stepBy(1);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      setZoom(zoom * 1.3);
      pulseZoomRail();
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      setZoom(zoom / 1.3);
      pulseZoomRail();
    } else if (e.key === "0") {
      e.preventDefault();
      resetZoom();
    } else if (e.key === "Escape") {
      e.preventDefault();
      keyboard = true;
      close();
    }
  });

  text.addEventListener("scroll", syncMore, { passive: true });

  window.addEventListener("resize", () => {
    if (dialog.open) fitText();
    if (dialog.open && zoom > MIN_ZOOM) {
      clampPan();
      syncZoomUI();
    }
  });

  parts = { dialog, frame, img, closeBtn, prev, next, footPrev, footNext, caption, text, textHead, textDek, textBody, pills, counter,
    zoomRail, zoomTrack, zoomInBtn, zoomOutBtn, zoomReadout };
  syncZoomUI();
  return parts;
}

function runOpenAnimation(token: number, small: HTMLImageElement | null): void {
  if (!parts || token !== openToken || !parts.dialog.open || parts.dialog.classList.contains("is-closing")) return;
  parts.img.style.opacity = "";
  activeAnim?.cancel();
  const anim = small ? morph(parts.img, small, false) : null;
  activeAnim = anim ?? parts.img.animate(
    [{ opacity: 0, transform: "scale(0.94)" }, { opacity: 1, transform: "none" }],
    { duration: reducedMotion() ? 0 : FADE_MS, easing: EASE },
  );
}

function openFrom(trigger: HTMLElement, focusTarget: HTMLElement, fromKeyboard: boolean): void {
  if (typeof HTMLDialogElement !== "function" || !("showModal" in HTMLDialogElement.prototype)) return;
  const scope = trigger.closest(".book") ?? document;
  const nodes = [...scope.querySelectorAll<HTMLElement>("[data-zoom-src]")];
  const collected: ZoomItem[] = [];
  let start = 0;
  let plateNo = 0;

  // The carousel and the "From the publisher" grid show the same pictures: each is one item, the
  // carousel's (so closing returns the carousel to it), opened from whichever was pressed.
  const at = new Map<string, number>();
  for (const el of nodes) {
    const src = el.dataset.zoomSrc;
    if (!src) continue;
    const seen = at.get(src);
    if (seen !== undefined) {
      if (el === trigger) {
        start = seen;
        collected[seen]!.trigger = el;
        collected[seen]!.thumbImg = el.querySelector<HTMLImageElement>("img");
      }
      continue;
    }
    at.set(src, collected.length);
    if (el === trigger) start = collected.length;
    const track = el.closest<HTMLElement>(".cover-track");
    const box = track?.closest<HTMLElement>(".book-cover");
    const slideIdx = track ? slidesOf(track).indexOf(el) : -1;
    const caption = el.dataset.zoomCaption ?? "";
    const head = el.dataset.zoomHead;
    const body = el.dataset.zoomBody;
    const coverSide = el.dataset.coverPanel === "front" ? "front"
      : el.dataset.coverPanel === "back" ? "back"
      : undefined;
    let pillLabel: string;
    if (coverSide === "front" || caption === "Front cover") pillLabel = "Front";
    else if (coverSide === "back" || caption === "Back cover") pillLabel = "Back";
    else {
      plateNo += 1;
      pillLabel = String(plateNo);
    }
    collected.push({
      src,
      hd: el.dataset.zoomHd || undefined,
      alt: el.dataset.zoomAlt ?? "",
      caption,
      text: head && body ? { head, dek: el.dataset.zoomDek ?? "", body } : undefined,
      pillLabel,
      trigger: el,
      thumbImg: el.querySelector<HTMLImageElement>("img"),
      coverSide,
      slide: box && slideIdx >= 0 ? { box, index: slideIdx } : undefined,
    });
  }
  if (!collected.length) return;

  items = collected;
  opener = focusTarget;
  keyboard = fromKeyboard;
  const token = ++openToken;

  const p = ensureDialog();
  stopImgAnimations();
  stepSeq += 1;
  activePointers.clear();
  pinch = null;
  lastTap = null;
  drag = null;
  justDragged = false;
  p.dialog.classList.remove("is-closing");
  p.dialog.style.removeProperty("--drag");
  p.img.style.transform = "";
  document.documentElement.classList.add("press-lightbox-open");

  index = start;
  renderPills();
  showAt(start);
  if (!p.dialog.open) p.dialog.showModal();

  if (fromKeyboard) p.closeBtn.focus({ preventScroll: true });
  else p.dialog.focus({ preventScroll: true });

  const small = items[start]?.thumbImg ?? null;
  if (p.img.complete && p.img.naturalWidth > 0) {
    runOpenAnimation(token, small);
  } else {
    p.img.style.opacity = "0";
    let settled = false;
    const onReady = () => {
      if (settled) return;
      settled = true;
      runOpenAnimation(token, small);
    };
    p.img.addEventListener("load", onReady, { once: true });
    p.img.addEventListener("error", onReady, { once: true });
    setTimeout(onReady, 220);
  }
}

/** Reset any active cover view back to Front and close the lightbox on route navigation. */
export function resetCoverView(): void {
  close(undefined, true);
  for (const coverBox of document.querySelectorAll<HTMLElement>(".book-cover")) {
    if (coverBox.querySelector(".cover-track")) {
      goToCoverSlide(coverBox, 0, true);
    }
  }
}

export function bindLightbox(): void {
  bindCoverPager(document);
  if (bound) return;
  bound = true;

  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target) return;

    const goBtn = target.closest<HTMLElement>("[data-cover-go]");
    if (goBtn) {
      e.preventDefault();
      const coverBox = goBtn.closest<HTMLElement>(".book-cover");
      if (coverBox) goToCoverSlide(coverBox, Number(goBtn.dataset.coverGo || 0));
      return;
    }

    // "Look inside": the viewer, open on the book's first spread.
    const lookBtn = target.closest<HTMLElement>("[data-cover-look]");
    if (lookBtn) {
      e.preventDefault();
      const coverBox = lookBtn.closest<HTMLElement>(".book-cover");
      const slide = slidesOf(coverBox?.querySelector(".cover-track"))[Number(lookBtn.dataset.coverLook || 0)];
      if (coverBox && slide) {
        goToCoverSlide(coverBox, Number(lookBtn.dataset.coverLook || 0), true);
        openFrom(slide, lookBtn, e.detail === 0);
      }
      return;
    }

    const stepBtn = target.closest<HTMLElement>("[data-cover-step]");
    if (stepBtn) {
      e.preventDefault();
      const coverBox = stepBtn.closest<HTMLElement>(".book-cover");
      if (coverBox) stepCover(coverBox, Number(stepBtn.dataset.coverStep || 0));
      return;
    }

    const activeZoomBtn = target.closest<HTMLElement>('[data-cover-zoom="active"]');
    if (activeZoomBtn) {
      e.preventDefault();
      const coverBox = activeZoomBtn.closest<HTMLElement>(".book-cover");
      const track = coverBox?.querySelector<HTMLElement>(".cover-track");
      const activeCover = (track ? slidesOf(track)[coverIndexOf(track)] : undefined)
        ?? coverBox?.querySelector<HTMLElement>("[data-zoom-src]");
      if (activeCover) openFrom(activeCover, activeZoomBtn, e.detail === 0);
      return;
    }

    const zoomBtn = target.closest<HTMLElement>("[data-zoom-src]");
    if (zoomBtn) {
      e.preventDefault();
      openFrom(zoomBtn, zoomBtn, e.detail === 0);
    }
  });
}
