// Pure, zero-DOM validation and release synchronization for the Lérins Press catalogue.
// Shared by scripts/build.ts, scripts/release.ts, and tests/js/press_listing.test.ts;
// never imported by src/app.ts so the browser bundle carries zero validation overhead.
import { isSpreadSrc, saleLink, type Catalogue, type Collection, type Schedule, type ScheduleItem, type Title } from "./types.ts";

export const AMAZON_DP_RE = /^https:\/\/www\.amazon\.com\/dp\/[A-Z0-9]{10}$/;
const ASIN_RE = /^[A-Z0-9]{10}$/;
const SLUG_RE = /^[a-z0-9-]+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SINGLE_VOLUME_TITLE_RE = /,\s*Volume\s+(?:\d+|[IVXLCDM]+)\b/i;
const PROSE_VOLUME_RE = /\bThis (?:book|volume) is Volume (?:\d+|[IVXLCDM]+) of\b/i;
const SIBLING_TITLE_RE = /^(.+),\s*(?:Volume|Vol\.?|Book|Part|Tome)\s+(?:\d+|[IVXLCDM]+)\b/i;
const SIBLING_SUBTITLE_RE = /^(?:Volume|Vol\.?|Book|Part|Tome)\b/i;

export interface ReleaseOpts {
  slug: string;
  hardcover?: string;
  paper?: string;
  kindle?: string;
  date?: string;
  feature?: boolean;
}

/** Normalize a bare 10-character Amazon ASIN or canonical /dp/ URL into a canonical Amazon URL. */
export function normalizeAmazonUrl(input: string): string {
  const v = input.trim();
  if (ASIN_RE.test(v)) return `https://www.amazon.com/dp/${v}`;
  if (AMAZON_DP_RE.test(v)) return v;
  throw new Error(`invalid Amazon ASIN or /dp/ URL: "${input}"`);
}

const isSingleLine = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0 && !v.includes("\n");

/** Validate collections, parts, and each title's collection / alsoIn membership. */
function validateCollections(cat: Catalogue): void {
  const collections = new Map<string, Collection>();
  for (const c of cat.press.collections) {
    collections.set(c.slug, c);
    for (const p of c.parts) {
      if (p.tagline !== undefined && !isSingleLine(p.tagline))
        throw new Error(`${c.slug}/${p.slug}: "tagline" is one line of words`);
      if (p.about !== undefined && (!Array.isArray(p.about) || p.about.some(x => typeof x !== "string" || !x.trim())))
        throw new Error(`${c.slug}/${p.slug}: "about" is a list of non-empty paragraphs`);
    }
  }
  for (const t of cat.titles) {
    if (t.collection) {
      const c = collections.get(t.collection.slug);
      if (!c) {
        if (!(t.alsoIn?.some(a => collections.has(a.collection))))
          throw new Error(`${t.slug}: collection "${t.collection.slug}" does not exist`);
      } else if (t.collection.part && !c.parts.some(p => p.slug === t.collection!.part))
        throw new Error(`${t.slug}: collection "${t.collection.slug}" has no part "${t.collection.part}"`);
      // An unnumbered book (no `no`) heads its shelf and needs a part; never a 0.
      if (t.collection.no === undefined) {
        if (!t.collection.part) throw new Error(`${t.slug}: an unnumbered collection title needs its part`);
        if (t.set) throw new Error(`${t.slug}: an unnumbered collection title cannot be a set volume`);
      } else if (!Number.isFinite(t.collection.no) || t.collection.no <= 0)
        throw new Error(`${t.slug}: collection.no must be a positive number`);
    }
    for (const a of t.alsoIn ?? []) {
      const c = collections.get(a.collection);
      if (!c) throw new Error(`${t.slug}: alsoIn names no collection "${a.collection}"`);
      if (!c.parts.some(p => p.slug === a.part))
        throw new Error(`${t.slug}: alsoIn names no part "${a.part}" of ${a.collection}`);
      if (t.collection?.slug === a.collection && t.collection.part === a.part)
        throw new Error(`${t.slug}: alsoIn names the part it already stands in`);
    }
  }
}

/** Validate multi-volume set completeness, distinct notes, and collection ordering. */
function validateSets(titles: Title[]): void {
  const sets = new Map<string, Title[]>();
  for (const t of titles) {
    if (!t.set) continue;
    const s = t.set;
    if (!SLUG_RE.test(s.slug)) throw new Error(`${t.slug}: set.slug "${s.slug}" must be lowercase kebab-case`);
    if (!isSingleLine(s.name)) throw new Error(`${t.slug}: set.name must be one line of words`);
    if (!Number.isInteger(s.no) || s.no < 1) throw new Error(`${t.slug}: set.no must be a positive integer`);
    if (!isSingleLine(s.volume)) throw new Error(`${t.slug}: set.volume must be one line of words`);
    if (!isSingleLine(s.note)) throw new Error(`${t.slug}: set.note must be a non-empty single-line string`);
    const list = sets.get(s.slug) ?? [];
    list.push(t);
    sets.set(s.slug, list);
  }
  for (const [setSlug, vols] of sets) {
    if (vols.length < 2) throw new Error(`set "${setSlug}": must contain at least 2 volumes`);
    const name = vols[0].set!.name;
    if (vols.some(v => v.set!.name !== name))
      throw new Error(`set "${setSlug}": every volume must share the exact same set.name`);
    const ordered = vols.slice().sort((a, b) => a.set!.no - b.set!.no);
    if (ordered.some((v, i) => v.set!.no !== i + 1))
      throw new Error(`set "${setSlug}": set.no must be 1..${vols.length} without gaps or duplicates`);
    if (new Set(vols.map(v => v.set!.volume)).size !== vols.length)
      throw new Error(`set "${setSlug}": volume labels must be distinct`);
    if (new Set(vols.map(v => v.set!.note.trim())).size !== vols.length)
      throw new Error(`set "${setSlug}": set.note must be distinct across all volumes`);
    const colSlug = ordered[0].collection?.slug;
    if (colSlug && ordered.every(v => v.collection?.slug === colSlug)) {
      for (let i = 1; i < ordered.length; i++) {
        if (!((ordered[i].collection!.no ?? 0) > (ordered[i - 1].collection!.no ?? 0))) {
          throw new Error(`set "${setSlug}": collection.no must strictly increase in set.no order (${ordered[i - 1].slug} #${ordered[i - 1].collection!.no} -> ${ordered[i].slug} #${ordered[i].collection!.no})`);
        }
      }
    }
  }
}

/** Reject any unlinked multi-volume listing via collection slots, title/prose markers, or siblings. */
function validateUnlinkedVolumes(titles: Title[]): void {
  const slots = new Map<string, Title[]>();
  const siblingGroups = new Map<string, Title[]>();
  const bareTitles = new Map<string, Title[]>();
  const push = (map: Map<string, Title[]>, key: string, t: Title) => {
    const list = map.get(key) ?? [];
    list.push(t);
    map.set(key, list);
  };

  for (const t of titles) {
    if (t.collection && t.collection.no !== undefined) push(slots, `${t.collection.slug}#${Math.trunc(t.collection.no)}`, t);
    if (t.set) continue;
    if (t.collection && t.collection.no !== undefined && !Number.isInteger(t.collection.no))
      throw new Error(`${t.slug}: fractional collection number ${t.collection.no} requires "set"`);
    if (SINGLE_VOLUME_TITLE_RE.test(t.title))
      throw new Error(`${t.slug}: volume marker in title "${t.title}" requires "set"`);
    const prose = [t.title, t.subtitle ?? "", ...t.lead, ...t.description].join(" ");
    if (PROSE_VOLUME_RE.test(prose))
      throw new Error(`${t.slug}: volume marker in prose requires "set"`);

    const m = SIBLING_TITLE_RE.exec(t.title);
    const siblingKey = m ? m[1].trim().toLowerCase()
      : t.subtitle && SIBLING_SUBTITLE_RE.test(t.subtitle) ? t.title.trim().toLowerCase() : undefined;
    if (siblingKey) push(siblingGroups, siblingKey, t);
    push(bareTitles, t.title.trim().toLowerCase(), t);
  }

  for (const [slot, group] of slots) {
    if (group.length < 2) continue;
    const setSlug = group[0].set?.slug;
    if (!setSlug || group.some(t => t.set?.slug !== setSlug))
      throw new Error(`${group.map(t => t.slug).join(", ")}: titles sharing collection slot ${slot} must declare the same "set"`);
  }
  for (const group of siblingGroups.values()) {
    if (group.length >= 2)
      throw new Error(`${group.map(t => t.slug).join(", ")}: multi-volume titles must declare "set" so listings link the whole set`);
  }
  for (const group of bareTitles.values()) {
    if (group.length >= 2)
      throw new Error(`${group.map(t => t.slug).join(", ")}: duplicate title "${group[0].title}" without "set"`);
  }
}

/** Validate schedule structure, dates, and alignment with titles.json sale links. */
function validateSchedule(schedule: Schedule, bySlug: Map<string, Title>, scheduleTitles?: Record<string, string>): void {
  const top = Object.keys(schedule).filter(k => !["revised", "weeks", "fuzzyFrom"].includes(k));
  if (top.length) throw new Error(`schedule: ${top.join(", ")}: only revised, weeks and fuzzyFrom are public`);
  if (!ISO_DATE_RE.test(schedule.revised))
    throw new Error(`schedule: revised "${schedule.revised}" must be YYYY-MM-DD`);
  if (schedule.fuzzyFrom !== undefined && !schedule.weeks.some(w => w.week === schedule.fuzzyFrom))
    throw new Error(`schedule: fuzzyFrom ${schedule.fuzzyFrom} is no week of the schedule`);

  let prev = "";
  const checkLane = (items: ScheduleItem[], week: string, fmt: "hardcover" | "paper") => {
    for (const it of items) {
      const t = bySlug.get(it.slug);
      if (!t) {
        if (scheduleTitles?.[it.slug]) continue;
        throw new Error(`schedule: ${week} names ${it.slug}, which is no title`);
      }
      const extra = Object.keys(it).filter(k => !["slug", "volume", "out", "prepared", "awaiting"].includes(k));
      if (extra.length)
        throw new Error(`schedule: ${it.slug} carries ${extra.join(", ")}: only slug, volume, out, prepared and awaiting are public`);
      if (it.prepared && it.out)
        throw new Error(`schedule: ${it.slug} (${fmt}) is marked both out and prepared: out wins, drop prepared`);
      const laneLive = fmt === "hardcover" ? !!t.hardcover : !!(t.amazon || t.kindle);
      if (it.volume && (laneLive || it.out))
        throw new Error(`${it.slug} (${fmt}): split multi-volume title into separate volume listings with "set" before marking on sale`);
      if (it.awaiting && (!it.out || laneLive))
        throw new Error(`schedule: ${it.slug} (${fmt}) is marked awaiting: only a title that is out with no Amazon link yet awaits one`);
      if (it.out && !laneLive && !it.awaiting)
        throw new Error(`schedule: ${it.slug} (${fmt}) is marked out without a ${fmt} Amazon link in titles.json`);
      if ((it.prepared || it.out) && !it.volume) {
        const state = it.out ? "out" : "prepared";
        if (!t.backCover)
          throw new Error(`schedule: ${it.slug} (${fmt}) is marked ${state} without a backCover in titles.json`);
        if (!(t.gallery ?? []).some(g => isSpreadSrc(g.src)))
          throw new Error(`schedule: ${it.slug} (${fmt}) is marked ${state} without an interior spread (-spread- in gallery) for the Look inside stripe`);
      }
    }
  };

  for (const w of schedule.weeks) {
    const d = new Date(`${w.week}T00:00:00Z`);
    if (!ISO_DATE_RE.test(w.week) || d.getUTCDay() !== 1 || w.week <= prev)
      throw new Error(`schedule: ${w.week} is not a Monday after ${prev || "the start"}`);
    prev = w.week;
    checkLane(w.hardcover, w.week, "hardcover");
    checkLane(w.paper, w.week, "paper");
  }
}

/** Lérins Newman never rides the home page's carousel: its shelf is the first thing after it, so a
 *  Newman slide would show the same books twice (owner, 2026-12-16). Every other title on sale does. */
export function isNewman(t: Title): boolean {
  return t.collection?.slug === "lerins-newman";
}

/** Validate the full Lérins Press catalogue: slugs, featured, collections, sets, links, and schedule. */
export function validateCatalogue(cat: Catalogue): void {
  const bySlug = new Map<string, Title>();
  for (const t of cat.titles) {
    if (!SLUG_RE.test(t.slug)) throw new Error(`${t.slug}: slug must be lowercase kebab-case`);
    if (bySlug.has(t.slug)) throw new Error(`${t.slug}: duplicate title slug`);
    bySlug.set(t.slug, t);
  }

  const featuredSeen = new Set<string>();
  for (const slug of cat.press.featured) {
    if (!bySlug.has(slug)) throw new Error(`featured: unknown title slug "${slug}"`);
    if (featuredSeen.has(slug)) throw new Error(`featured: duplicate title slug "${slug}"`);
    featuredSeen.add(slug);
    if (isNewman(bySlug.get(slug)!))
      throw new Error(`featured: "${slug}" is a Newman title; Lérins Newman never rides the home carousel (its shelf follows it)`);
  }

  if (cat.press.home) {
    const homeSeen = new Set<string>();
    for (const slug of cat.press.home) {
      if (!bySlug.has(slug)) throw new Error(`home: unknown title slug "${slug}"`);
      if (homeSeen.has(slug)) throw new Error(`home: duplicate title slug "${slug}"`);
      homeSeen.add(slug);
    }
    for (const c of cat.press.collections)
      for (const slug of c.homeFirst ?? [])
        if (!homeSeen.has(slug) || bySlug.get(slug)?.collection?.slug !== c.slug)
          throw new Error(`${c.slug}: homeFirst "${slug}" must be one of its own books and named in home`);
    // Every shelf shows on the Featured view (owner, 2026-12-16): at least one of its titles.
    for (const c of cat.press.collections) {
      const on = cat.titles.filter(t => t.collection?.slug === c.slug);
      if (on.length && !on.some(t => homeSeen.has(t.slug)))
        throw new Error(`home: no title of "${c.slug}"; every collection shows at least one on the Featured view`);
    }
  }

  validateCollections(cat);
  validateSets(cat.titles);
  validateUnlinkedVolumes(cat.titles);

  for (const t of cat.titles) {
    if (!ISO_DATE_RE.test(t.listed))
      throw new Error(`${t.slug}: listed date "${t.listed}" must be YYYY-MM-DD`);
    for (const k of ["amazon", "hardcover", "kindle"] as const) {
      if (t[k] !== undefined && !AMAZON_DP_RE.test(t[k]!))
        throw new Error(`${t.slug}: ${k} "${t[k]}" must match ${AMAZON_DP_RE}`);
    }
    if (!saleLink(t) !== !t.released)
      throw new Error(`${t.slug}: an Amazon link and "released" go together`);
    if (t.tbd && saleLink(t))
      throw new Error(`${t.slug}: a title on sale cannot be marked "tbd"`);
    if (t.released !== undefined && !ISO_DATE_RE.test(t.released))
      throw new Error(`${t.slug}: released date "${t.released}" must be YYYY-MM-DD`);
    if (t.backCover !== undefined && (typeof t.backCover !== "string" || !SLUG_RE.test(t.backCover)))
      throw new Error(`${t.slug}: backCover "${t.backCover}" must be lowercase kebab-case`);
    if (t.gallery !== undefined) {
      if (!Array.isArray(t.gallery) || !t.gallery.length)
        throw new Error(`${t.slug}: gallery must be a non-empty list`);
      for (const g of t.gallery) {
        if (!isSingleLine(g?.src) || g.src !== g.src.trim() || !g.src.startsWith("aplus/") || g.src.includes("..") || g.src.includes("\\"))
          throw new Error(`${t.slug}: gallery item src "${g?.src}" must be a relative path under aplus/`);
        if (!isSingleLine(g?.alt))
          throw new Error(`${t.slug}: gallery item "${g.src}" needs a single-line alt`);
        if (g.caption !== undefined && (!isSingleLine(g.caption?.headline) || !isSingleLine(g.caption.body)
          || (g.caption.headline2 !== undefined && !isSingleLine(g.caption.headline2))))
          throw new Error(`${t.slug}: gallery item "${g.src}" caption needs a single-line headline and body (headline2 optional)`);
      }
    }
    if (t.authorities !== undefined) {
      if (!Array.isArray(t.authorities) || !t.authorities.length)
        throw new Error(`${t.slug}: authorities must be a non-empty list`);
      for (const g of t.authorities) {
        if (!isSingleLine(g?.field))
          throw new Error(`${t.slug}: each authorities entry needs a single-line field`);
        if (!Array.isArray(g.scholars) || !g.scholars.length || g.scholars.some(s => !isSingleLine(s)))
          throw new Error(`${t.slug}: authorities "${g.field}" needs a non-empty list of scholar names`);
      }
    }
  }

  if (cat.schedule) validateSchedule(cat.schedule, bySlug, cat.scheduleTitles);
}

/** Apply a book release to the catalogue in place, updating sale links, featured, and schedule, then validate. */
export function applyRelease(cat: Catalogue, opts: ReleaseOpts): Title {
  const t = cat.titles.find(x => x.slug === opts.slug);
  if (!t) throw new Error(`unknown title slug: "${opts.slug}"`);
  if (!opts.hardcover && !opts.paper && !opts.kindle)
    throw new Error(`${opts.slug}: provide at least one of hardcover, paper, or kindle`);
  if (opts.date !== undefined && !ISO_DATE_RE.test(opts.date))
    throw new Error(`${opts.slug}: invalid release date "${opts.date}" (expected YYYY-MM-DD)`);

  const date = opts.date ?? t.released ?? new Date().toISOString().slice(0, 10);
  if (opts.date !== undefined || !t.released) t.released = date;

  if (opts.hardcover !== undefined) t.hardcover = normalizeAmazonUrl(opts.hardcover);
  if (opts.paper !== undefined) t.amazon = normalizeAmazonUrl(opts.paper);
  if (opts.kindle !== undefined) t.kindle = normalizeAmazonUrl(opts.kindle);

  if (opts.feature !== false && !cat.press.featuredLocked && !isNewman(t)) {
    cat.press.featured = [t.slug, ...cat.press.featured.filter(s => s !== t.slug)];
  }
  // A book that goes on sale joins the Featured view too (owner, 2026-12-16), Newman included.
  if (opts.feature !== false && cat.press.home && !cat.press.home.includes(t.slug)) cat.press.home.push(t.slug);

  if (cat.schedule) {
    for (const w of cat.schedule.weeks) {
      // out replaces the grey "Prepared" mark
      if (t.hardcover) {
        for (const it of w.hardcover) if (it.slug === t.slug && !it.volume) { it.out = true; delete it.prepared; delete it.awaiting; }
      }
      if (t.amazon || t.kindle) {
        for (const it of w.paper) if (it.slug === t.slug && !it.volume) { it.out = true; delete it.prepared; delete it.awaiting; }
      }
    }
    if (date > cat.schedule.revised) cat.schedule.revised = date;
  }

  validateCatalogue(cat);
  return t;
}
