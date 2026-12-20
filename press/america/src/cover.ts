// A title page's cover column (press.css .book-cover) is sticky, 24px below the window's top. With
// its part's words under the cover (views.ts partWords) it can be taller than a short window, and
// pinned by its top its foot would stay out of sight until the page's end. So it is measured, and
// when it does not fit its sticky top goes negative (--cover-top): it scrolls with the page until
// its foot is 24px above the window's, and stays there. A column that fits keeps 24px. On one
// column (a phone) it is not sticky and the number is unused.
const GAP = 24;
let seen: Element | null = null;

const fit = () => {
  const col = document.querySelector<HTMLElement>(".book-cover");
  if (!col) return;
  const top = Math.min(GAP, Math.round(innerHeight - col.offsetHeight - GAP));
  col.style.setProperty("--cover-top", `${top}px`);
};

// The column grows as its cover loads and as fonts land; the window as the reader resizes it.
const sizes = new ResizeObserver(fit);

/** Measure the page's cover column now, and again whenever it or the window changes size. Call
 *  after every draw: a hop to another title page brings a new column. */
export function fitCover(): void {
  const col = document.querySelector(".book-cover");
  if (col !== seen) {
    if (seen) sizes.unobserve(seen);
    if (col) sizes.observe(col);
    seen = col;
  }
  fit();
}

export function bindCover(): void {
  addEventListener("resize", fit, { passive: true });
  fitCover();
}
