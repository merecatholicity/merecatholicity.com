// Featured reads on a desktop (owner, 2027-01-02): the books stand in a ring round the featured one.
// The ring is the carousel's own dots, each grown into its book's cover, so a press on one shows that
// book as a dot always did. It is drawn as a ring seen from a little above: the book at the front (the
// foot of the oval, over the card's edge) is large and bright, and the ones at the back pass behind the
// card, small and dim. src/carousel.ts says when it turns; this file says where each book stands, and
// carries the one that reaches the front up into the card.
// A phone, a tablet and a narrow window keep the row that swipes, with its dots.

/** Where the ring stands in for the dots. The stylesheet's "The ring" block asks the same question. */
export const RING_MEDIA = "(min-width: 1180px) and (hover: hover) and (pointer: fine)";
/** One place round, and how far into it the card changes: as the book reaches the front. */
const STEP_MS = 950;
const LIFT_AT = 430;
/** The ring clears the card's top and foot by this much (the stylesheet's margins allow for it). */
const GAP = 60;
/** A cover's width at the front, in CSS pixels (.featured-dot's width on the ring). */
const FRONT = 84;

/** Book `k` of `n` with book `pos` at the front (`pos` may stand between two): x and y from the card's
 *  middle as shares of the oval's half-width and half-height, and `near`, 0 at the back to 1 in front.
 *  The next book waits to the right. */
export function place(k: number, pos: number, n: number): { x: number; y: number; near: number } {
  const a = ((k - pos) / n) * 2 * Math.PI;
  return { x: Math.sin(a), y: Math.cos(a), near: (1 + Math.cos(a)) / 2 };
}

/** The short way round from `from` to book `to`: a whole number of places, either direction. */
export function shortWay(from: number, to: number, n: number): number {
  const d = (((to - from) % n) + n) % n;
  return d > n / 2 ? d - n : d;
}

/** Past the mark a little and back: the ring has weight. */
const ease = (t: number) => { const s = 1.1, u = t - 1; return 1 + (s + 1) * u ** 3 + s * u ** 2; };

/** The place a let-go ring settles at: the nearest book, or the one a throw was heading for.
 *  `speed` is in places per millisecond. */
export function restAt(pos: number, speed: number): number {
  return Math.round(pos + Math.max(-1, Math.min(1, speed * 180)));
}

export interface Orbit {
  /** To book `to`, the short way; `show` changes the card as it arrives. Without `show` it only settles. */
  turn(to: number, show?: () => void): void;
  /** Where the ring stands now, stopped there for a hand to take. */
  grab(): number;
  /** To stand at `p` at once, under the hand. */
  move(p: number): void;
  /** How many pixels at the front make one place. */
  span(): number;
  start(at: number): void;
  stop(): void;
}

export function makeOrbit(section: HTMLElement, track: HTMLElement, slides: HTMLElement[], dots: HTMLElement[], still: boolean): Orbit {
  const n = dots.length;
  let pos = 0;
  let on = false;
  let frame = 0;
  let lift: ReturnType<typeof setTimeout> | undefined;
  let rx = 0, ry = 0, cx = 0, cy = 0;

  const draw = () => dots.forEach((d, k) => {
    const p = place(k, pos, n);
    d.style.transform = `translate(-50%, -50%) translate(${(cx + p.x * rx).toFixed(1)}px, ${(cy + p.y * ry).toFixed(1)}px) scale(${(0.56 + 0.44 * p.near).toFixed(3)})`;
    d.style.setProperty("--near", p.near.toFixed(3));
    // The card stands at 10: the near half passes in front of it, the far half behind.
    d.style.zIndex = String(p.near > 0.5 ? 11 + Math.round(p.near * 8) : Math.round(p.near * 8));
  });
  const measure = () => {
    if (!on) return;
    cx = track.offsetLeft + track.offsetWidth / 2;
    cy = track.offsetTop + track.offsetHeight / 2;
    rx = Math.min(545, document.documentElement.clientWidth / 2 - 62);
    ry = track.offsetHeight / 2 + GAP;
    // The card's upper right corner, where the stylesheet stands the arrows and the pause: the books
    // that pass there pass behind the card.
    section.style.setProperty("--card-right", `${cx + track.offsetWidth / 2}px`);
    section.style.setProperty("--card-top", `${cy - track.offsetHeight / 2}px`);
    draw();
  };
  const sized = new ResizeObserver(measure);

  /** The cover rises out of the ring's front into its place on the card, turning to face the reader. */
  const rise = (s: HTMLElement) => {
    const cover = s.querySelector<HTMLElement>(".slide-cover");
    if (!cover || still) return;
    const c = cover.getBoundingClientRect(), t = track.getBoundingClientRect();
    const dx = t.left + t.width / 2 - (c.left + c.width / 2);
    const dy = t.top + t.height / 2 + ry - (c.top + c.height / 2);
    const at = (x: number, y: number, size: number, turn: number) =>
      `perspective(1100px) translate(${x}px, ${y}px) scale(${size}) rotateY(${turn}deg)`;
    cover.animate([
      { transform: at(dx, dy, FRONT / c.width, 0), opacity: 0.3 },
      { transform: at(dx * 0.45, dy * 0.35, 0.72, -38), opacity: 1, offset: 0.5 },
      { transform: at(0, 0, 1, 0), opacity: 1 },
    ], { duration: 720, easing: "cubic-bezier(.25, .7, .25, 1)" });
  };

  return {
    turn(to, show) {
      cancelAnimationFrame(frame);
      clearTimeout(lift);
      const from = pos, by = shortWay(from, to, n);
      const end = () => { pos = ((to % n) + n) % n; draw(); };
      if (still) { end(); show?.(); return; }
      const ms = !show ? 480 : STEP_MS * Math.min(1.9, 1 + Math.max(0, Math.abs(by) - 1) * 0.18);
      const began = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - began) / ms));
        if (t >= 1) { end(); return; }
        pos = from + by * ease(t);
        draw();
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      if (show) lift = setTimeout(() => { show(); rise(slides[((to % n) + n) % n]!); }, LIFT_AT * (ms / STEP_MS));
    },
    grab() {
      cancelAnimationFrame(frame);
      clearTimeout(lift);
      return pos;
    },
    move(p) { pos = p; draw(); },
    span: () => Math.max(60, rx * Math.sin((2 * Math.PI) / n)),
    start(at) {
      on = true;
      pos = at;
      for (const d of dots) {
        if (d.querySelector("img") || !d.dataset.cover) continue;
        const img = new Image();
        img.alt = "";
        img.decoding = "async";
        img.draggable = false;
        img.src = `/covers/${d.dataset.cover}-360.webp`;
        d.append(img);
      }
      section.classList.add("is-ring");
      sized.observe(track);
      sized.observe(document.documentElement);
      measure();
    },
    stop() {
      on = false;
      cancelAnimationFrame(frame);
      clearTimeout(lift);
      sized.disconnect();
      section.classList.remove("is-ring");
      for (const d of dots) { d.style.transform = d.style.zIndex = ""; d.style.removeProperty("--near"); }
    },
  };
}
