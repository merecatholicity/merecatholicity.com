// The release schedule's one live touch: the reader's own week. The page is built with no clock
// (scripts/build.ts), so the browser finds this week's Monday in the reader's own calendar, marks
// that week (press.css: .sched-week.now) and offers a link to it. Nothing else on the page moves.

/** This week's Monday in the reader's own time, as YYYY-MM-DD. */
export function thisMonday(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function bindSchedule(root: ParentNode = document): void {
  const weeks = root.querySelectorAll<HTMLElement>(".sched-week[data-week]");
  if (!weeks.length) return;
  const monday = thisMonday();
  let here: HTMLElement | undefined;
  for (const w of weeks) {
    const now = w.dataset.week === monday;
    w.classList.toggle("now", now);
    w.classList.toggle("past", (w.dataset.week ?? "") < monday);
    if (now) { here = w; w.setAttribute("aria-current", "date"); } else w.removeAttribute("aria-current");
  }
  const jump = root.querySelector<HTMLAnchorElement>(".sched-jump");
  if (jump && here) { jump.href = `#${here.id}`; jump.hidden = false; }
}
