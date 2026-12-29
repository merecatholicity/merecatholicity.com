// The search, loaded only when a reader reaches for it (src/searchbox.ts): every book and every
// recommendation, searched in the browser as the reader types. It imports nothing at run time:
// Lit and the catalogue's helpers are handed in, so the build cuts this file into a chunk of its
// own and the first page never carries it.
//
// How it ranks (owner, 2026-12-10: "fuzzy but prefers accuracy when accuracy is given"):
// - every word of the query must be found (the small words, "the", "of", "st", only where they are);
// - a word is found exactly, as the start of a word (typing), inside a word, or, in a title, subtitle,
//   author or series, within a typo or two (fuzzy);
// - where some books match every word without a typo, the typo-only matches are not shown at all;
// - the title weighs most, then the author, the subtitle and series, the part, the contents, the
//   description; the whole query as the title's opening or as the title outright ranks highest.
import type { html as Html, render as Render, nothing as Nothing } from "lit";
import type { Catalogue, Title } from "../../src/types.ts";

export interface Kit {
  html: typeof Html;
  render: typeof Render;
  nothing: typeof Nothing;
  seriesLine: (t: Title, cat: Catalogue) => string | undefined;
  /** Leave the search for a page: the search's own history entry becomes that page. */
  select: (href: string) => void;
}

/** A text folded for matching (accents off, lower case, punctuation to spaces), with each folded
 *  character's place in the original, so a match can be marked in the text the reader sees. */
interface Folded { t: string; at: number[] }
interface Word { w: string; s: number }
type Kind = "title" | "sub" | "author" | "series" | "part" | "contents" | "desc";
interface Field { kind: Kind; text: string; f: Folded; words: Word[]; n: string }
interface Doc {
  href: string; title: string; sub?: string; author?: string; kicker?: string; cover: string;
  sale: boolean; order: number; fields: Field[]; titleF: Folded; titleN: string; authorN: string;
}
interface Hit { doc: Doc; score: number; exact: boolean; marks: [number, number][]; snippet?: { kind: Kind; field: Field; at: [number, number] } }

const WEIGHT: Record<Kind, number> = { title: 10, author: 7, sub: 4, series: 4, part: 2.5, contents: 1.5, desc: 0.8 };
const FUZZY = new Set<Kind>(["title", "sub", "author", "series"]);
const NEAR = new Set<Kind>(["title", "sub", "author", "series", "part"]);
const SMALL = new Set(["the", "of", "a", "an", "and", "on", "in", "to", "st", "saint", "by", "for", "de", "la", "no"]);
const SHOW = 40;

function fold(s: string): Folded {
  let t = "";
  const at: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    let f: string;
    if (/['’ʼ]/.test(ch)) f = "";
    else if (ch === "&") f = " and ";
    else {
      f = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
        .replace("æ", "ae").replace("œ", "oe").replace("ß", "ss");
      if (!/^[\p{L}\p{N}]+$/u.test(f)) f = " ";
    }
    for (const c of f) { t += c; at.push(i); }
  }
  return { t, at };
}
const wordsOf = (f: Folded): Word[] => [...f.t.matchAll(/\S+/g)].map(m => ({ w: m[0], s: m.index! }));
const field = (kind: Kind, text: string): Field => {
  const f = fold(text), words = wordsOf(f);
  return { kind, text, f, words, n: ` ${words.map(w => w.w).join(" ")} ` };
};
const plain = (s: string) => s.replace(/<\/?i>/g, "");

/** Optimal string alignment distance, stopping early once it passes `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2: number[] = [], p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      c[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    p2 = p; p = c;
  }
  return p[b.length];
}

/** How well one query word finds one word of a field: its quality, whether it took a typo, and the
 *  span of the field's folded text to mark. */
function wordMatch(q: string, wd: Word, kind: Kind): [number, boolean, number, number] | null {
  const w = wd.w;
  if (w === q) return [1, false, wd.s, wd.s + w.length];
  const prefixMin = kind === "desc" ? 4 : kind === "contents" ? 3 : 1;
  if (q.length >= prefixMin && w.startsWith(q)) return [0.7 + 0.25 * q.length / w.length, false, wd.s, wd.s + q.length];
  if (NEAR.has(kind) && q.length >= 3) {
    const i = w.indexOf(q);
    if (i > 0) return [0.5, false, wd.s + i, wd.s + i + q.length];
  }
  if (FUZZY.has(kind) && q.length >= 4) {
    const k = q.length >= 8 ? 2 : 1;
    let d = distance(q, w, k);
    if (d > k && w.length > q.length) d = Math.min(distance(q, w.slice(0, q.length), k), distance(q, w.slice(0, q.length + 1), k));
    if (d <= k) return [d === 1 ? 0.4 : 0.3, true, wd.s, wd.s + w.length];
  }
  return null;
}

function index(cat: Catalogue, kit: Kit): Doc[] {
  const docs: Doc[] = [];
  const doc = (d: Omit<Doc, "titleF" | "titleN" | "authorN">) => {
    const t = d.fields[0];
    docs.push({ ...d, titleF: t.f, titleN: t.words.map(w => w.w).join(" "),
      authorN: d.author ? wordsOf(fold(d.author)).map(w => w.w).join(" ") : "" });
  };
  cat.titles.forEach((t, order) => {
    const c = t.collection && cat.press.collections.find(x => x.slug === t.collection!.slug);
    const part = c?.parts.find(p => p.slug === t.collection!.part);
    const kicker = kit.seriesLine(t, cat);
    const fields = [field("title", t.title)];
    if (t.subtitle) fields.push(field("sub", t.subtitle));
    if (t.author) fields.push(field("author", t.author));
    if (kicker) fields.push(field("series", `${kicker} ${c!.short}`));
    if (part) fields.push(field("part", part.name));
    for (const a of t.alsoIn ?? []) {
      const ac = cat.press.collections.find(x => x.slug === a.collection);
      const ap = ac?.parts.find(p => p.slug === a.part);
      if (ac && ac !== c) fields.push(field("series", `${ac.name} ${ac.short}`));
      if (ap && ap !== part) fields.push(field("part", ap.name));
    }
    if (t.set) fields.push(field("series", `${t.set.name} ${t.set.volume} ${t.set.note ?? ""}`));
    for (const g of t.contents ?? []) {
      if (g.part) fields.push(field("contents", g.part));
      for (const it of g.items) fields.push(field("contents", it));
    }
    for (const p of [...t.lead, ...t.description]) fields.push(field("desc", plain(p)));
    doc({ href: `/titles/${t.slug}/`, title: t.title, sub: t.subtitle, author: t.author || undefined, kicker,
      cover: t.cover, sale: !!(t.amazon || t.hardcover || t.kindle), order, fields });
  });
  let order = cat.titles.length;
  for (const shelf of cat.press.recommended) for (const r of shelf.items) {
    const fields = [field("title", r.title)];
    if (r.subtitle) fields.push(field("sub", r.subtitle));
    fields.push(field("series", `${r.publisher} ${r.binding ?? ""}`), field("part", shelf.name));
    for (const p of [...r.lead, ...r.description]) fields.push(field("desc", plain(p)));
    doc({ href: `/${shelf.slug}/${r.slug}/`, title: r.title, sub: r.subtitle, kicker: r.publisher, cover: r.cover,
      sale: true, order: order++, fields });
  }
  return docs;
}

function search(docs: Doc[], query: string): { hits: Hit[]; total: number } {
  const words = wordsOf(fold(query)).map(w => w.w);
  if (!words.length) return { hits: [], total: 0 };
  const allSmall = words.every(w => SMALL.has(w));
  const phrase = words.join(" ");
  const hits: Hit[] = [];
  for (const doc of docs) {
    let score = 0, exact = true, ok = true;
    const marks: [number, number][] = [];
    // which words of the title and the author line the query found: a book that is all the reader
    // asked for ("augustine": St. Augustine) outranks one that also has it (four authors' reader)
    const covered = new Map<Field, Set<number>>();
    let snippet: Hit["snippet"];
    for (const q of words) {
      let best = 0, bestFuzzy = false, bestField: Field | undefined, bestAt: [number, number] = [0, 0];
      for (const f of doc.fields) {
        for (const wd of f.words) {
          // a small word counts only as itself: "no" is never the start of "notes"
          if (SMALL.has(q) && wd.w !== q) continue;
          const m = wordMatch(q, wd, f.kind);
          if (!m) continue;
          if (f.kind === "title" || f.kind === "author") {
            if (!covered.has(f)) covered.set(f, new Set());
            covered.get(f)!.add(wd.s);
          }
          // an exact find always beats a typo, whatever the field
          const v = WEIGHT[f.kind] * m[0] + (m[1] ? 0 : 100);
          if (v > best) { best = v; bestFuzzy = m[1]; bestField = f; bestAt = [m[2], m[3]]; }
          if (f.kind === "title" && (allSmall || !SMALL.has(q))) marks.push([m[2], m[3]]);
        }
      }
      if (!bestField) {
        if (SMALL.has(q) && !allSmall) continue;
        ok = false;
        break;
      }
      score += best - (bestFuzzy ? 0 : 100);
      if (bestFuzzy) exact = false;
      if (!snippet && (allSmall || !SMALL.has(q)) && (bestField.kind === "contents" || bestField.kind === "desc")) snippet = { kind: bestField.kind, field: bestField, at: bestAt };
    }
    if (!ok) continue;
    if (doc.titleN === phrase) score += 40;
    else if (doc.titleN.startsWith(phrase)) score += 20;
    else if (` ${doc.titleN} `.includes(` ${phrase}`)) score += 10;
    if (phrase.length >= 4 && doc.authorN.includes(phrase)) score += 8;
    for (const [f, found] of covered) {
      const all = f.words.filter(w => !SMALL.has(w.w)).length || f.words.length;
      score += (f.kind === "title" ? 8 : 6) * Math.min(1, found.size / all);
    }
    // the words together, as the reader typed them: the series line as printed ("no 12"), a phrase
    // of the contents or the description ("two loves")
    if (words.length > 1) {
      let best = 0;
      for (const f of doc.fields) if (f.n.includes(` ${phrase} `)) best = Math.max(best, f.kind === "series" ? 14 : WEIGHT[f.kind] * 1.5 + 2);
      score += best;
    }
    if (doc.sale) score += 0.5;
    hits.push({ doc, score, exact, marks, snippet });
  }
  const shown = hits.some(h => h.exact) ? hits.filter(h => h.exact) : hits;
  shown.sort((a, b) => b.score - a.score || a.doc.order - b.doc.order);
  return { hits: shown.slice(0, SHOW), total: shown.length };
}

/** The rows' styles (src/search.css), minified by the build into this chunk. */
declare const SEARCH_CSS: string;

export function attach(input: HTMLInputElement, body: HTMLElement, cat: Catalogue, kit: Kit) {
  const { html, render, nothing } = kit;
  if (!document.getElementById("search-css")) {
    const style = document.createElement("style");
    style.id = "search-css";
    style.textContent = SEARCH_CSS;
    document.head.append(style);
  }
  const docs = index(cat, kit);
  const featured = cat.press.featured.map(s => docs.find(d => d.href === `/titles/${s}/`)).filter((d): d is Doc => !!d)
    .map((doc): Hit => ({ doc, score: 0, exact: true, marks: [] }));
  let hits: Hit[] = [];
  let active = 0;

  /** A text with the folded spans marked, in the original's own characters. */
  const marked = (text: string, f: Folded, spans: [number, number][]): unknown[] => {
    const r = spans.filter(([s, e]) => e > s).map(([s, e]) => [f.at[s], f.at[e - 1] + 1] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const out: unknown[] = [];
    let at = 0;
    for (const [s, e] of r) {
      if (e <= at) continue;
      const from = Math.max(s, at);
      if (from > at) out.push(text.slice(at, from));
      out.push(html`<mark>${text.slice(from, e)}</mark>`);
      at = e;
    }
    out.push(text.slice(at));
    return out;
  };

  /** The line of contents or description that matched, cut round the match. */
  const snippet = (h: Hit) => {
    const sn = h.snippet;
    if (!sn) return nothing;
    const [s, e] = [sn.field.f.at[sn.at[0]], sn.field.f.at[sn.at[1] - 1] + 1];
    const text = sn.field.text;
    const from = text.length <= 90 ? 0 : Math.max(0, text.lastIndexOf(" ", Math.max(0, s - 36)) + 1);
    const to = text.length <= 90 ? text.length : Math.min(text.length, (text.indexOf(" ", e + 44) + 1 || text.length + 1) - 1);
    return html`<span class="sr-hit">${sn.kind === "contents" ? html`<span class="sr-in">Contents</span>` : nothing}${
      from > 0 ? "…" : ""}${text.slice(from, s)}<mark>${text.slice(s, e)}</mark>${text.slice(e, to)}${to < text.length ? "…" : ""}</span>`;
  };

  const row = (h: Hit, i: number) => html`<a class="sr-row" role="option" id="sr-${i}" href=${h.doc.href}
    aria-selected=${i === active ? "true" : "false"} data-i=${i}>
    <img class="sr-cover" src="/covers/${h.doc.cover}-360.webp" width="44" height="66" alt="" loading="lazy" decoding="async">
    <span class="sr-text">
      ${h.doc.kicker ? html`<span class="sr-kicker">${h.doc.kicker}</span>` : nothing}
      <span class="sr-title">${marked(h.doc.title, h.doc.titleF, h.marks)}</span>
      ${h.doc.sub ? html`<span class="sr-sub">${h.doc.sub}</span>` : nothing}
      ${h.doc.author ? html`<span class="sr-author">${h.doc.author}</span>` : nothing}
      ${snippet(h)}
    </span>
  </a>`;

  const draw = () => {
    const q = input.value.trim();
    const { hits: found, total } = q ? search(docs, q) : { hits: featured, total: featured.length };
    hits = found;
    active = Math.min(active, Math.max(0, hits.length - 1));
    input.setAttribute("aria-activedescendant", hits.length ? `sr-${active}` : "");
    render(html`
      <p class="sr" aria-live="polite">${q ? `${total} ${total === 1 ? "book" : "books"} found` : ""}</p>
      ${!q ? html`<p class="sr-label">Featured</p>` : nothing}
      ${q && !hits.length ? html`<div class="sr-empty"><p>Nothing matches “${q}”.</p>
        <p class="sr-empty-hint">Try a title, an author or a collection.</p></div>` : nothing}
      <div class="sr-list" role="listbox" id="search-list" aria-label="Books">${hits.map(row)}</div>
      ${total > hits.length ? html`<p class="sr-more">The first ${hits.length} of ${total}. Add a word to narrow it.</p>` : nothing}`, body);
  };

  const move = (to: number) => {
    if (!hits.length) return;
    active = (to + hits.length) % hits.length;
    draw();
    body.querySelector(`#sr-${active}`)?.scrollIntoView({ block: "nearest" });
  };

  input.addEventListener("input", () => { active = 0; body.scrollTop = 0; draw(); });
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(active - 1); }
    else if (e.key === "Enter" && hits[active]) { e.preventDefault(); kit.select(hits[active].doc.href); }
  });
  body.addEventListener("click", e => {
    const a = (e.target as Element).closest?.<HTMLAnchorElement>("a.sr-row");
    if (!a) return;
    e.stopPropagation();
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    kit.select(a.getAttribute("href")!);
  });
  // the pointer picks a row as it moves over it, never as the list scrolls under a still pointer
  body.addEventListener("pointermove", e => {
    const a = (e.target as Element).closest?.<HTMLElement>("a.sr-row");
    if (a && e.pointerType === "mouse" && Number(a.dataset.i) !== active) { active = Number(a.dataset.i); draw(); }
  });
  draw();
}
