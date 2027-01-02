// Every page of the press as lit-html templates. The build renders them to HTML on the
// server (@lit-labs/ssr), and the browser renders the same templates when it navigates,
// so the first paint and every later one come from one source.
import { html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { isSpreadSrc, isStudyEdition, saleLink, type Catalogue, type Collection, type Part, type Recommendations, type Recommended, type Route, type ScheduleItem, type ScheduleWeek, type Title } from "./types.ts";

/** The shelf draws this many cards at first, and this many more each time the reader nears
 *  its end (app.ts watches for that), so a long catalogue costs a phone only what it shows. */
export const SHELF_BATCH = 12;

/** The collection a title belongs to, if any. */
export const collectionOf = (t: Title, cat: Catalogue): Collection | undefined =>
  t.collection && cat.press.collections.find(c => c.slug === t.collection!.slug);

/** A collection's series line for a title in it: "Lérins Newman · No. 31", or the name alone
 *  for an unnumbered book. */
export function seriesLine(t: Title, cat: Catalogue): string | undefined {
  const c = collectionOf(t, cat);
  if (!c) return undefined;
  return t.collection!.no === undefined ? c.name : `${c.name} · No. ${t.collection!.no}`;
}

/** Every volume of the multi-volume set `t` belongs to, in volume order (empty for standalone books). */
export function setOf(t: Title, cat: Catalogue): Title[] {
  if (!t.set) return [];
  const vols = cat.titles
    .filter(x => x.set?.slug === t.set!.slug)
    .sort((a, b) => a.set!.no - b.set!.no || (a.collection?.no ?? 0) - (b.collection?.no ?? 0));
  return vols.length > 1 ? vols : [];
}

/** What a shelf is called wherever the site speaks of it: a collection is always "Lérins
 *  Newman Collection", never bare "Lérins Newman" (that is the series line printed on its
 *  books, "Lérins Newman · No. 31"). The books in no collection are Originals. */
export const shelfName = (c: Collection, cat: Catalogue) =>
  c === cat.press.originals ? c.name : `${c.name} Collection`;

/** The shelves that dress the site in their own colours while the reader is on them (src/theme.ts,
 *  press.css "Shelf themes"), by collection slug. Only three shelves carry a palette beyond the
 *  press's charcoal: America (and Schoolhouse), Reformation, and Classics (shared with Chesterton,
 *  MacDonald, and Originals). */
export const THEMED: Record<string, string> = {
  "lerins-america": "america", "lerins-schoolhouse": "america",
  "lerins-reformation": "reformation",
  "old-world-library": "classics",
  "lerins-classics": "classics", "miscellaneous": "classics",
  "lerins-chesterton": "classics", "lerins-macdonald": "classics",
};

/** Each shelf's right-side background in src/art.ts (RINGS): single-author shelves hold a still
 *  portrait, multi-author shelves turn a slideshow. */
export const SHELF_ART: Record<string, string> = {
  "lerins-newman": "newman",
  "lerins-fathers": "fathers",
  "lerins-devotions": "devotions",
  "lerins-reformation": "reformation",
  "lerins-america": "america", "lerins-schoolhouse": "america",
  "lerins-chesterton": "chesterton",
  "lerins-macdonald": "macdonald",
  "old-world-library": "classics",
  "lerins-classics": "classics", "miscellaneous": "classics",
  "lerins-hidden-books": "hidden",
  "lerins-sacred-music": "hidden",
  "lerins-catechisms": "hidden",
  "lerins-natural-law": "classics",
};

/** A page's own colour theme: a themed shelf's page, or a page of one of its books. The home page
 *  has none of its own: there the shelf in view decides (src/theme.ts). */
export function themeOf(route: Route): string | undefined {
  if (route.kind === "collection") return THEMED[route.collection.slug];
  // a book with no collection stands on Originals
  if (route.kind === "title") return THEMED[route.title.collection?.slug ?? "miscellaneous"];
  return undefined;
}

/** A page's own background ring or still portrait (src/art.ts). The home page starts on the
 *  default press ring until the reader scrolls into a shelf. */
export function artOf(route: Route): string | undefined {
  if (route.kind === "collection") return SHELF_ART[route.collection.slug];
  if (route.kind === "title") return SHELF_ART[route.title.collection?.slug ?? "miscellaneous"];
  return undefined;
}

/** Every shelf of the catalogue, in order: each collection, then Originals last, but only while a
 *  book stands on it (a title in no collection). An empty Originals is no shelf at all: no chip,
 *  no head, no page of its own. */
export const shelves = (cat: Catalogue): Collection[] => [...cat.press.collections,
  ...(cat.titles.some(t => !t.collection) ? [cat.press.originals] : [])];

/** A title's place on a shelf: the shelf (collection) and the part of it the card stands in. */
export interface Slot { t: Title; c: Collection; part?: string }

/** Every place a title stands: its own collection and part (Originals for a title in none), then
 *  each part its `alsoIn` names, never the same part twice. One book, so one page and one cover
 *  wherever it stands. */
export function placesOf(t: Title, cat: Catalogue): Slot[] {
  const own = collectionOf(t, cat);
  const slots: Slot[] = own ? [{ t, c: own, part: t.collection!.part }]
    : t.collection ? [] : [{ t, c: cat.press.originals }];
  for (const a of t.alsoIn ?? []) {
    const c = cat.press.collections.find(x => x.slug === a.collection);
    if (c && !slots.some(s => s.c === c && s.part === a.part)) slots.push({ t, c, part: a.part });
  }
  return slots;
}

/** Where a slot's part stands in its collection (a collection without parts is one run). */
const partRank = (s: Slot) => {
  const i = s.c.parts.findIndex(p => p.slug === s.part);
  return i < 0 ? s.c.parts.length : i;
};

/** A shelf's titles: a collection's by part, in the parts' order, then by number (the shelf draws
 *  its parts in that order, so its batches must come in it too: Lérins America's numbers run in
 *  the order made, not in history's, and a batch by number alone drew the Colonies, Nos. 39-41,
 *  above a reader who had already scrolled past where they stand); Originals newest first. A
 *  title shelved in two of its parts (`alsoIn`) has a slot in each. */
const inCollection = (c: Collection, cat: Catalogue): Slot[] => cat.titles
  .flatMap(t => placesOf(t, cat).filter(s => s.c === c))
  .sort((a, b) => c === cat.press.originals
    ? b.t.listed.localeCompare(a.t.listed)
    : partRank(a) - partRank(b)
      || (a.t.collection?.slug === c.slug ? 0 : 1) - (b.t.collection?.slug === c.slug ? 0 : 1)
      || (a.t.collection?.no ?? 0) - (b.t.collection?.no ?? 0));

/** How many books a run of slots holds: a book in two of its parts counts once. */
export const bookCount = (slots: Slot[]) => new Set(slots.map(s => s.t)).size;

/** The cards a page's shelf draws, in order: on the home page every shelf in turn; on a
 *  shelf's own page, that shelf alone. The shelf draws them a batch at a time (`shown`), so
 *  this order is what "the next batch" means. */
export function shelfOrder(route: Route, cat: Catalogue): Slot[] {
  if (route.kind === "collection") return inCollection(route.collection, cat);
  if (route.kind !== "home") return [];
  // The Featured view (owner, 2026-12-16): only the titles press.json's `home` names, each shelf in turn,
  // each book once on its own shelf (cross-collection `alsoIn` stands on the borrowed shelf's own page).
  const pick = cat.press.home ? new Set(cat.press.home) : undefined;
  // A shelf's `homeFirst` books open it; the sort is stable, so the rest keep their order.
  const rank = (c: Collection, s: Slot) => {
    const i = c.homeFirst?.indexOf(s.t.slug) ?? -1;
    return i < 0 ? Infinity : i;
  };
  return shelves(cat).flatMap(c => {
    const on = inCollection(c, cat).filter(s =>
      !pick || (pick.has(s.t.slug) && (s.t.collection?.slug === c.slug || (!s.t.collection && c === cat.press.originals))));
    return pick && c.homeFirst ? on.sort((a, b) => rank(c, a) === rank(c, b) ? 0 : rank(c, a) - rank(c, b)) : on;
  });
}

/** A collection's word in its addresses: its slug less "lerins-" (/collections/america/). */
const shortSlug = (c: Collection) => c.slug.replace(/^lerins-/, "");

/** The ids a shared link names (owner, 2026-11-28: "each subheading a copy pastable anchor").
 *  A collection's head on the home page keeps the id it always had, so a link already shared
 *  still lands; a part's head is its collection's word and its own slug, "america-philosophers",
 *  the same on the home page and the shelf's own, where parts of two collections stand together.
 *  The build refuses a page whose ids are not all different (scripts/build.ts). */
export const collectionId = (c: Collection) => `c-${c.slug}`;
/** A recommendation shelf's head on the home page, after Originals. */
export const recId = (r: Recommendations) => `r-${r.slug}`;
export const partId = (c: Collection, part: string) => `${shortSlug(c)}-${part}`;

/** A title's Contents groups' ids: "contents-" and the group's name in words (cut at a word near
 *  48 letters), a second of one name numbered; none for a group without a name. */
export function contentsIds(t: Title): (string | undefined)[] {
  const seen = new Set<string>();
  return (t.contents ?? []).map((g, i) => {
    if (!g.part) return undefined;
    let slug = g.part.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const cut = slug.lastIndexOf("-", 48);
    if (slug.length > 48) slug = slug.slice(0, cut > 0 ? cut : 48);
    const base = `contents-${slug || i + 1}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    return id;
  });
}

/** Where the head an id names first stands in a page's shelf order (the first card under it),
 *  or -1: what a deep link must draw the lazy shelf through before it can land (app.ts). A
 *  collection's head is drawn on the home page only. */
export function headIndex(route: Route, cat: Catalogue, id: string): number {
  const order = shelfOrder(route, cat);
  // The recommendation shelves stand after every book, so their heads need the whole shelf drawn.
  if (route.kind === "home" && (id === "recommended" || cat.press.recommended.some(r => recId(r) === id))) return Math.max(0, order.length - 1);
  // The Featured view draws a shelf's picks as one run, without its parts' heads.
  const parts = !(route.kind === "home" && cat.press.home);
  return order.findIndex(s =>
    (route.kind === "home" && collectionId(s.c) === id)
    || (parts && s.part !== undefined && s.c.parts.some(p => p.slug === s.part) && partId(s.c, s.part) === id));
}

/** The client's own navigation, which app.ts installs: the collection menu calls it, so a pick
 *  hops like a link. Without the client it is a plain page load. */
export const nav = { go(path: string, replace = false) { if (replace) location.replace(path); else location.assign(path); } };

/** The path a route lives at. Every page path ends in a slash. */
export function pathOf(route: Route): string {
  switch (route.kind) {
    case "home": return "/";
    case "about": return "/about/";
    case "contact": return "/contact/";
    case "schedule": return "/schedule/";
    case "collection": return `/collections/${shortSlug(route.collection)}/`;
    case "recs": return `/${route.shelf.slug}/`;
    case "rec": return `/${route.shelf.slug}/${route.item.slug}/`;
    case "title": return `/titles/${route.title.slug}/`;
    case "missing": return "/404.html";
  }
}

export function routeOf(path: string, cat: Catalogue): Route {
  const p = path.replace(/index\.html$/, "").replace(/\/?$/, "/");
  if (p === "/") return { kind: "home" };
  if (p === "/about/") return { kind: "about" };
  if (p === "/contact/") return { kind: "contact" };
  if (p === "/schedule/" && cat.schedule) return { kind: "schedule" };
  const rm = /^\/([a-z0-9-]+)\/(?:([a-z0-9-]+)\/)?$/.exec(p);
  const shelf = rm ? cat.press.recommended.find(r => r.slug === rm[1]) : undefined;
  if (shelf && !rm![2]) return { kind: "recs", shelf };
  const item = shelf?.items.find(r => r.slug === rm![2]);
  if (shelf && item) return { kind: "rec", shelf, item };
  const c = /^\/collections\/([a-z0-9-]+)\/$/.exec(p);
  const collection = c ? shelves(cat).find(x => x.slug.replace(/^lerins-/, "") === c[1]) : undefined;
  if (collection) return { kind: "collection", collection };
  const m = /^\/titles\/([a-z0-9-]+)\/$/.exec(p);
  const title = m ? cat.titles.find(t => t.slug === m[1]) : undefined;
  return title ? { kind: "title", title } : { kind: "missing" };
}

/** A link-preview image: site-relative, with its size and its words. */
interface Image { src: string; width: number; height: number; alt: string }

export interface Meta {
  title: string;
  description: string;
  path: string;
  image: Image;
  book?: Title;
}

/** The lockup preview (make brand), and each title's card, which the build makes from its
 *  cover (scripts/cards.ts). The cover itself is the fallback: portrait, so a large card crops it. */
const OG_IMAGE: Image = { src: "/brand/og.jpg", width: 1200, height: 630,
  alt: "The Lérins Press shield, the name, and Vincent's rule" };
const cardImage = (t: Title, press: string): Image => t.card
  ? { src: t.card, width: 1200, height: 630, alt: `The cover of ${t.title} beside its title, from ${press}` }
  : { src: `/covers/${t.cover}.jpg`, width: 800, height: 1199, alt: `Cover of ${t.title}` };

export function metaOf(route: Route, cat: Catalogue): Meta {
  const { press } = cat;
  switch (route.kind) {
    case "home":
      return { title: `${press.name} · ${press.tagline}`, description: press.about[0],
        path: "/", image: OG_IMAGE };
    case "about":
      return { title: `About · ${press.name}`, description: press.about[0],
        path: "/about/", image: OG_IMAGE };
    case "contact":
      return { title: `Correspondence · ${press.name}`, description: press.about[0],
        path: "/contact/", image: OG_IMAGE };
    case "schedule":
      return { title: `Release schedule · ${press.name}`,
        description: `When each new book of ${press.name} is expected, week by week: the hardcovers, and the `
          + "paperbacks with their Kindle editions. Every date is an estimate.",
        path: "/schedule/", image: OG_IMAGE };
    case "collection": {
      const c = route.collection;
      return { title: `${shelfName(c, cat)} · ${press.name}`, description: c.about[0] ?? c.tagline,
        path: pathOf(route), image: OG_IMAGE };
    }
    case "recs": {
      const b = route.shelf;
      return { title: `${b.name} · ${press.name}`, description: `${b.tagline}. ${b.about[0] ?? ""}`.trim(),
        path: pathOf(route), image: OG_IMAGE };
    }
    case "rec": {
      const r = route.item;
      const [w, h] = r.coverSize ?? [1000, 1510];
      return { title: `${r.title} · ${route.shelf.name} · ${press.name}`,
        description: r.lead.join(" ") || route.shelf.tagline, path: pathOf(route),
        image: { src: `/covers/${r.cover}.jpg`, width: 800, height: Math.round(h * 800 / w), alt: `Cover of ${r.title}` } };
    }
    case "title": {
      const t = route.title;
      const c = collectionOf(t, cat);
      return { title: `${t.title} · ${press.name}`,
        description: t.lead.join(" ") || (c ? `${seriesLine(t, cat)}. ${c.tagline}.` : press.tagline),
        path: pathOf(route), image: cardImage(t, press.name), book: t };
    }
    case "missing":
      return { title: `No such page · ${press.name}`, description: press.tagline,
        path: "/404.html", image: OG_IMAGE };
  }
}

/** A line of a title's description or points as markup: <i>…</i> (a work's title, as Amazon's
 *  listing sets it) becomes italic, and everything else stays text, so no other tag in the words
 *  ever reaches the page. */
export const prose = (s: string): unknown[] =>
  s.split(/(<i>[^<]*<\/i>)/).filter(Boolean).map(part => {
    const m = /^<i>([^<]*)<\/i>$/.exec(part);
    return m ? html`<i>${m[1]}</i>` : part;
  });

/** The same line with its <i> tags dropped: for the head's meta and the structured data. */
export const plainText = (s: string) => s.replace(/<\/?i>/g, "");

/** Every <meta> the head carries for a page: the description, Open Graph and the X card,
 *  the same set the main site writes (scripts/inject_social.py there). The build writes
 *  them; the browser rewrites them on a hop. [attribute, key, content], URLs absolute. */
export function headTags(meta: Meta, cat: Catalogue): [string, string, string][] {
  const abs = (p: string) => new URL(p, cat.press.url + "/").href;
  const tags: [string, string, string][] = [
    ["name", "description", meta.description],
    ["property", "og:site_name", cat.press.name],
    ["property", "og:type", meta.book ? "book" : "website"],
    ["property", "og:locale", "en_US"],
    ["property", "og:title", meta.title],
    ["property", "og:description", meta.description],
    ["property", "og:url", abs(meta.path)],
    ["property", "og:image", abs(meta.image.src)],
    ["property", "og:image:width", String(meta.image.width)],
    ["property", "og:image:height", String(meta.image.height)],
    ["property", "og:image:alt", meta.image.alt],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", meta.title],
    ["name", "twitter:description", meta.description],
    ["name", "twitter:image", abs(meta.image.src)],
    ["name", "twitter:image:alt", meta.image.alt],
  ];
  if (meta.book) tags.push(["property", "book:author", meta.book.author]);
  return tags;
}

/** schema.org for search engines: the press as an Organization on every page, and on a
 *  title's page the Book, its paperback and Kindle editions, and where to buy them. */
export function jsonLd(route: Route, cat: Catalogue): object {
  const { press } = cat;
  const abs = (p: string) => new URL(p, press.url + "/").href;
  const org = {
    "@type": "Organization", "@id": abs("/#press"), name: press.name, url: abs("/"),
    logo: abs("/brand/shield-400.webp"), slogan: press.motto.latin,
    parentOrganization: { "@type": "Organization", name: press.parent.name, url: press.parent.url },
    sameAs: [press.parent.url, ...press.social.map(s => s.url)],
  };
  if (route.kind !== "title") return { "@context": "https://schema.org", ...org };
  const t = route.title;
  const vols = setOf(t, cat);
  const edition = (bookFormat: string, url: string) =>
    ({ "@type": "Book", bookFormat: `https://schema.org/${bookFormat}`, url, publisher: { "@id": org["@id"] } });
  return {
    "@context": "https://schema.org",
    "@graph": [org, {
      "@type": "Book", "@id": abs(pathOf(route)) + "#book", url: abs(pathOf(route)),
      name: t.title, ...(t.subtitle ? { alternativeHeadline: t.subtitle } : {}),
      ...(t.author ? { author: { "@type": "Person", name: t.author } } : {}), publisher: { "@id": org["@id"] },
      image: abs(`/covers/${t.cover}.jpg`), inLanguage: "en",
      ...(t.description.length ? { description: plainText(t.description.join(" ")) } : {}),
      ...(vols.length > 1 ? {
        position: t.set!.no,
        isPartOf: {
          "@type": "BookSeries",
          name: t.set!.name,
          numberOfItems: vols.length,
          hasPart: vols.map(v => ({
            "@type": "Book",
            position: v.set!.no,
            name: v.title,
            url: abs(`/titles/${v.slug}/`),
          })),
        },
      } : {}),
      ...(saleLink(t) ? {
        workExample: [...(t.amazon ? [edition("Paperback", t.amazon)] : []),
          ...(t.hardcover ? [edition("Hardcover", t.hardcover)] : []),
          ...(t.kindle ? [edition("EBook", t.kindle)] : [])],
        sameAs: [...new Set([t.amazon, t.hardcover, t.kindle].filter((u): u is string => !!u))],
      } : {}),
    }],
  };
}

/** The press's mark: the shield from the owner's logo (content/brand, `make brand`). */
const SHIELD_W = 288;
const SHIELD_H = 469;
const mark = (cls: string) => html`<img class=${cls}
  src="/brand/shield-144.webp" width=${SHIELD_W} height=${SHIELD_H} alt="">`;
/** The home page's large shield, at the width it is drawn (150 to 210 px tall, press.css). */
const heroMark = () => html`<img class="hero-shield" src="/brand/shield-400.webp" fetchpriority="high"
  srcset="/brand/shield-280.webp 172w, /brand/shield-400.webp 246w"
  sizes="(max-width: 625px) 92px, (max-width: 875px) 15vw, 129px"
  width=${SHIELD_W} height=${SHIELD_H} alt="">`;

/** A cover in WebP at three widths (360 for a card on a phone, 480 for a card, 1000 for a
 *  book's page: `make cover`), the browser choosing by `sizes`; the .jpg is the fallback. Below the first row it waits for the
 *  reader to scroll near it (native lazy loading), and its width and height hold its place.
 *  Only the picture that is the page's largest paint asks for high priority (`high`): the
 *  shelf's first row loads at once but waits its turn behind it. */
const coverPicture = (slug: string, alt: string, size: [number, number] | undefined, sizes: string, eager = false, high = eager) => {
  const [w, h] = size ?? [1000, 1510];
  return html`<picture class="cover">
  <source type="image/webp" sizes=${sizes}
    srcset="/covers/${slug}-360.webp 360w, /covers/${slug}-480.webp 480w, /covers/${slug}.webp 1000w">
  <img src="/covers/${slug}.jpg" width=${w} height=${h} sizes=${sizes}
    style="aspect-ratio: ${w} / ${h}" alt=${alt}
    loading=${eager ? "eager" : "lazy"} fetchpriority=${high ? "high" : "auto"} decoding="async">
</picture>`;
};

const cover = (t: Pick<Title, "cover" | "title" | "coverSize">, sizes: string, eager = false, high = eager) =>
  coverPicture(t.cover, `Cover of ${t.title}`, t.coverSize, sizes, eager, high);

/** A title not out yet: one pill in the charcoal theme's red, and no link. */
const soon = (short = false, tbd = false) =>
  html`<span class=${short ? `soon soon-small${tbd ? " tbd" : ""}` : `soon${tbd ? " tbd" : ""}`}>${tbd ? "TBD" : "Coming soon"}</span>`;

/** A title on sale, on its shelf card: the same pill in the paperback's green, and no link, since
 *  the shelves carry no buy buttons (owner, 2026-11-13). It replaced the card's silence (owner,
 *  2026-11-26). */
const avail = () => html`<span class="soon soon-small avail">Available now</span>`;

/** The paperback's button, the green. A workbook's says so (owner, 2026-12-20). */
const paperback = (t: Title) => html`<a class="btn btn-paper" href=${t.amazon} rel="noopener"
  target="_blank"><span>${t.workbook ? html`Buy Workbook<span class="sr">, ${t.title}, on Amazon</span>`
    : html`Paperback on Amazon<span class="sr"> of ${t.title}</span>`}</span></a>`;

/** The hardcover's button, the blue. */
const hardcover = (t: Title) => html`<a class="btn btn-hard" href=${t.hardcover} rel="noopener" target="_blank"><span>Hardcover
    on Amazon<span class="sr"> of ${t.title}</span></span></a>`;

/** The Kindle edition's button, the gold. */
const kindle = (t: Title) => html`<a class="btn btn-kindle" href=${t.kindle} rel="noopener" target="_blank"><span>Kindle on
    Amazon<span class="sr"> edition of ${t.title}</span></span></a>`;

/** The buy buttons, in the order the press would sell them: green for the paperback, blue for
 *  the hardcover, gold for the Kindle edition, each only where that format is out (a Newman goes
 *  out as a hardcover first: owner, 2026-11-30). All stand on the title's own page only, the
 *  featured reads carry the first alone, and the shelves none (owner, 2026-11-13). */
const buy = (t: Title) => !saleLink(t) ? soon(false, !!t.tbd) : html`
  ${t.amazon ? paperback(t) : nothing}
  ${t.hardcover ? hardcover(t) : nothing}
  ${t.kindle ? kindle(t) : nothing}`;

/** The one button a featured read carries: the first format out, in the order of `buy`, except
 *  that a Newman with its hardcover out carries the blue (owner, 2026-11-30: the Newmans go out as
 *  hardcovers first). */
const firstBuy = (t: Title) =>
  t.hardcover && t.collection?.slug === "lerins-newman" ? hardcover(t)
    : t.amazon ? paperback(t) : t.hardcover ? hardcover(t) : t.kindle ? kindle(t) : soon(false, !!t.tbd);

/** A shelf's card. Its number is its own collection's, so a book drawn on another collection's
 *  shelf (`alsoIn`) shows none there. On a shelf's own page the first row loads at once (`eager`), it being the
 *  page's largest paint on a desktop, and a phone's row of two first of all (`high`: on a shelf
 *  of few books, the Originals, a cover is the phone's largest paint too); everywhere else, the home page's shelves included (they
 *  begin below the first screen), a cover waits for the reader to near it. */
/** `featured`: a card on the Featured view (owner, 2026-12-16) shows "Available now" only, never "Coming soon". */
const card = ({ t, c }: Slot, eager: boolean, high = false, featured = false) => html`<li class="card">
  <a class="card-link" href="/titles/${t.slug}/">
    ${cover(t, "(max-width: 600px) 45vw, 230px", eager, high)}
    ${t.collection?.slug === c.slug && t.collection.no !== undefined ? html`<span class="card-no">No. ${t.collection.no}</span>` : nothing}
    <span class="card-title">${t.title}</span>
    ${t.subtitle ? html`<span class="card-sub">${t.subtitle}</span>` : nothing}
    ${t.author ? html`<span class="card-author">${t.author}</span>` : nothing}
  </a>
  ${saleLink(t) ? html`<p class="card-buy">${avail()}</p>`
    : featured ? nothing : html`<p class="card-buy">${soon(true, !!t.tbd)}</p>`}
</li>`;

type Placed = Slot & { i: number };

/** A head's copy-link control: a link to the head's own address, which src/anchors.ts turns into
 *  "copy this address" (and which, before the client runs, is a plain jump to the head). Beside
 *  the heading, not in it, so the heading's name stays its own. */
const anchor = (id: string, name: string) => html`<a class="anchor" href="#${id}"
  aria-label="Copy link to ${name}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path
  d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg></a>`;

const studyBadge = (label = "Annotated Study Edition") => html`<a class="study-badge" href="/about/#two-editions"><span class="study-badge-mark" aria-hidden="true">◆</span><span>${label}</span><span class="study-badge-what">What is this?</span></a>`;

const isStudyCollection = (c: Collection, cat: Catalogue): boolean => {
  const own = cat.titles.filter(t => t.collection?.slug === c.slug);
  return own.length > 0 && own.every(isStudyEdition);
};

/** A part's head (an h2 on its collection's page, an h4 on the home shelf): its name and its copy-link control, then its own line where press.json gives
 *  one. A part's words (`about`) are never drawn on a shelf: they stand on its titles' pages,
 *  under the cover (titlePage). */
const partHead = (c: Collection, p: Part, top: boolean, study = false) => html`${study ? html`<p class="shelf-tier shelf-tier-part">${studyBadge("Annotated Study Edition Series")}</p>` : nothing}<div class="head-line">${top
  ? html`<h2 class="part-head" id=${partId(c, p.slug)}>${p.name}</h2>`
  : html`<h4 class="part-head" id=${partId(c, p.slug)}>${p.name}</h4>`}${anchor(partId(c, p.slug), p.name)}</div>${
  p.tagline ? html`<p class="part-tag">${p.tagline}</p>` : nothing}`;

/** A shelf's books by name, the same way on every door (owner, 2027-01-02): "Schoolhouse books". A name that
 *  does not go before "books" takes the form that does, and Hidden Books is its books already. */
const DOOR_WORD: Record<string, string> = { Fathers: "Church Fathers", Devotions: "Devotional", America: "American",
  Classics: "Classic", Catechisms: "Catechism" };
export function shelfBooks(name: string, count: number): string {
  const short = name.replace(/^Lérins /, "");
  if (short.endsWith(" Books")) return count === 1 ? short.slice(0, -1) : short;
  return `${DOOR_WORD[short] ?? short} ${count === 1 ? "book" : "books"}`;
}

/** One collection's run of the shelf, a head per part: only the cards the reader has scrolled
 *  to so far (`shown` of the page's order), and nothing of a part not yet reached. On the home
 *  page it carries the collection's name, a link to its own page; on that page the head is
 *  the page's own. */
function collectionShelf(c: Collection, cat: Catalogue, placed: Placed[], named: boolean, homeOrder?: Slot[]) {
  const name = shelfName(c, cat);
  const mine = placed.filter(s => s.c === c);
  if (!mine.length) return nothing;
  // On the Featured view, once a shelf's picks are all drawn, a door to its own page: every shelf has one, the
  // divider between shelves, even where Featured shows it whole (owner, 2026-12-16).
  // It counts the books its page holds and names them (owner, 2027-01-02): "See all 9 Schoolhouse books".
  const count = bookCount(inCollection(c, cat));
  const door = count === 1 ? `See the ${shelfBooks(c.name, 1)}` : `See all ${count} ${shelfBooks(c.name, count)}`;
  const rest = homeOrder && mine.length === homeOrder.filter(s => s.c === c).length
    ? html`<p class="shelf-all"><a href=${pathOf({ kind: "collection", collection: c })}>${door}</a></p>` : nothing;
  const run = (cards: Placed[]) =>
    html`<ul class="shelf">${cards.map(s => card(s, !named && s.i < 4, !named && s.i < 2, !!homeOrder && !!cat.press.home))}</ul>`;
  const studyCol = isStudyCollection(c, cat);
  const renderParts = () => {
    // `whole`: how many books the part holds in all. The two-column grid below is for parts of one
    // book in all (Sacred Music's traditions), never for a big part the Featured view shows one of.
    const all = inCollection(c, cat);
    const groups = c.parts
      .map(p => {
        const partAll = all.filter(s => s.part === p.slug);
        return { p, cards: mine.filter(s => s.part === p.slug), whole: partAll.length,
          study: !studyCol && partAll.length > 0 && partAll.every(s => isStudyEdition(s.t)) };
      })
      .filter(g => g.cards.length > 0);
    // Group runs of 2+ consecutive single-book parts (e.g. Lérins Sacred Music's five traditions)
    // into a two-column category grid on desktop so each tradition does not take a whole vertical row.
    const out: TemplateResult[] = [];
    for (let i = 0; i < groups.length;) {
      if (groups[i].whole === 1) {
        let j = i;
        while (j < groups.length && groups[j].whole === 1) j++;
        if (j - i >= 2) {
          out.push(html`<div class="parts-grid">${groups.slice(i, j).map(g =>
            html`<div class="part-col">${partHead(c, g.p, !named, g.study)}${run(g.cards)}</div>`)}</div>`);
          i = j;
          continue;
        }
      }
      const g = groups[i++];
      out.push(html`${partHead(c, g.p, !named, g.study)}${run(g.cards)}`);
    }
    return out;
  };
  return html`<section class="collection" aria-labelledby=${collectionId(c)} data-theme=${THEMED[c.slug] ?? nothing} data-art=${SHELF_ART[c.slug] ?? nothing}>
    ${named ? html`${studyCol ? html`<p class="shelf-tier">${studyBadge("Annotated Study Edition Series")}</p>` : nothing}<div class="head-line head-line-c"><h3 class="collection-head" id=${collectionId(c)}>
      <a href=${pathOf({ kind: "collection", collection: c })}>${name}</a></h3>${anchor(collectionId(c), name)}</div>
      <p class="collection-tag">${c.tagline}</p>` : nothing}
    ${homeOrder && cat.press.home ? run(mine.filter((s, i) => mine.findIndex(x => x.t === s.t) === i))
      : c.parts.length ? renderParts() : run(mine)}
    ${rest}
  </section>`;
}

/** The search's button (src/searchbox.ts opens the search at its press): a pill with its key on a
 *  desktop, a round magnifier on a phone. Its home is the filter's bar, on every page that has one;
 *  the last chip on a desktop, beside the menu on a phone. The masthead carries it on the pages
 *  without (a book's, About), and hides it where the bar opens the page, so there are never two in sight. */
const searchButton = (cls: string) => html`<button class=${cls} type="button" data-search aria-label="Search books"
  aria-keyshortcuts="/ Control+K"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg><span
  class="search-btn-text">Search</span><kbd aria-hidden="true">/</kbd></button>`;

/** The catalogue's filter: Featured (the home page's picks), then each shelf, and the search at its end. Links, so every view has its own address;
 *  chips where there is room, a menu on a phone, where a dozen chips would stack. */
function filter(cat: Catalogue, current?: Collection | Recommendations): TemplateResult {
  const all = "/#books";
  const go = (e: Event) => nav.go((e.target as HTMLSelectElement).value);
  return html`<nav class="filter" aria-label="Collections">
    <ul class="chips">
      <li><a href=${all} aria-current=${current ? nothing : "page"}>Featured</a></li>
      ${shelves(cat).map(c => html`<li><a href=${pathOf({ kind: "collection", collection: c })}
        aria-current=${c === current ? "page" : nothing}>${c.short}</a></li>`)}
      ${cat.press.recommended.map(r => html`<li><a href="/${r.slug}/"
        aria-current=${r === current ? "page" : nothing}>${r.short}</a></li>`)}
      <li>${searchButton("search-btn search-btn-chip")}</li>
    </ul>
    <label class="filter-menu"><span>Show</span>
      <select @change=${go}>
        <option value=${all} ?selected=${!current}>Featured</option>
        ${shelves(cat).map(c => html`<option value=${pathOf({ kind: "collection", collection: c })}
          ?selected=${c === current}>${shelfName(c, cat)}</option>`)}
        ${cat.press.recommended.map(r => html`<option value="/${r.slug}/" ?selected=${r === current}>${r.name}</option>`)}
      </select>
    </label>
    ${searchButton("search-btn search-btn-bar")}
  </nav>`;
}

/** How many of a shelf's cards a page draws: `shown`, unless fewer than half a batch would be left
 *  for later, when the whole shelf is drawn (owner, 2026-12-13: a thirteen-book collection showed
 *  twelve, and a reader or a crawler that did not scroll never met No. 12). */
export const drawnOf = (shown: number, total: number) => total - shown < SHELF_BATCH / 2 ? total : shown;

const more = (shown: number, order: Slot[]) =>
  shown < order.length ? html`<p class="shelf-more" aria-hidden="true"></p>` : nothing;

/** Featured reads: the home page's carousel, the titles press.json names, each a large cover
 *  on a blurred wash of itself, its words beside it. A row of slides that scrolls and snaps
 *  (a phone swipes it natively); src/carousel.ts adds the arrows, the dots (on a desktop a ring of
 *  the books round the card, src/orbit.ts), the slow turn and
 *  the entrance of each slide's words. */
function featured(cat: Catalogue): TemplateResult {
  const items = cat.press.featured.map(s => cat.titles.find(t => t.slug === s)).filter((t): t is Title => !!t);
  if (!items.length) return html``;
  const n = items.length;
  return html`<section class="featured" aria-roledescription="carousel" aria-labelledby="featured-head">
    <h2 class="rule-head" id="featured-head"><span>Featured</span></h2>
    <div class="featured-track" tabindex="0" aria-live="off">
      ${items.map((t, i) => {
        const href = `/titles/${t.slug}/`;
        const c = collectionOf(t, cat);
        return html`<article class="slide" aria-roledescription="slide" aria-label="${i + 1} of ${n}: ${t.title}">
          <div class="slide-wash" aria-hidden="true"><img src="/covers/${t.cover}-wash.webp" alt=""
            loading=${i ? "lazy" : "eager"} decoding="async" width="48" height="72"></div>
          <a class="slide-cover" href=${href} tabindex="-1" aria-hidden="true">
            ${cover(t, "(max-width: 720px) 46vw, 300px", i === 0)}</a>
          <div class="slide-text">
            <p class="slide-kicker">${[c ? seriesLine(t, cat) : "", saleLink(t) ? "Now available" : c ? "" : "Lérins Press"]
              .filter(Boolean).join(" · ")}</p>
            <h3 class="slide-title"><a href=${href}>${t.title}</a></h3>
            ${t.subtitle ? html`<p class="slide-sub">${t.subtitle}</p>` : nothing}
            ${t.author ? html`<p class="slide-author">${t.author}</p>` : nothing}
            ${t.lead[0] ? html`<p class="slide-lead">${t.lead[0]}</p>` : nothing}
            <p class="slide-actions">${firstBuy(t)}<a class="slide-more" href=${href}>About this book</a></p>
          </div>
        </article>`;
      })}
    </div>
    <div class="featured-nav">
      <button type="button" class="featured-step" data-step="-1" aria-label="Previous book">‹</button>
      <span class="featured-dots">${items.map((t, i) => html`<button type="button" class="featured-dot"
        data-to=${i} data-cover=${t.cover} data-name=${t.title} aria-label="Show ${t.title}" aria-current=${i === 0 ? "true" : nothing}></button>`)}</span>
      <button type="button" class="featured-step" data-step="1" aria-label="Next book">›</button>
      <button type="button" class="featured-pause" data-pause aria-pressed="false" aria-label="Pause the turning books"><svg
        viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path class="pause-bars" d="M4 3h3v10H4zM9 3h3v10H9z"/><path
        class="pause-play" d="M5 3l8 5-8 5z"/></svg></button>
    </div>
  </section>`;
}

function home(cat: Catalogue, shown: number): TemplateResult {
  const { press } = cat;
  const order = shelfOrder({ kind: "home" }, cat);
  shown = drawnOf(shown, order.length);
  const placed = order.map((s, i) => ({ ...s, i })).filter(({ i }) => i < shown);
  return html`
    <div class="opening">
    <section class="hero">
      ${heroMark()}
      <h1 class="wordmark" tabindex="-1">${press.name}</h1>
      <p class="ornament" aria-hidden="true"><span></span></p>
      <p class="motto-latin" lang="la">${press.motto.latin}</p>
      <p class="motto-english">${press.motto.english}</p>
      <p class="motto-source">${press.motto.source}</p>
    </section>
    ${press.pitch?.length ? html`<section class="pitch" aria-label="About ${press.name}">
      <p class="pitch-lead">${siteLinked(press.pitch[0]!)}</p>
      ${press.pitch.length > 1 ? html`<details class="pitch-more"><summary><span class="when-shut">Read more...</span><span class="when-open">Read less</span></summary>
        ${press.pitch.slice(1).map(p => html`<p>${siteLinked(p)}</p>`)}</details>` : nothing}
      ${press.verse ? html`<blockquote class="pitch-verse"><p>"${press.verse.words}"</p><cite>${press.verse.source}</cite></blockquote>` : nothing}
    </section>` : nothing}
    </div>
    ${featured(cat)}
    ${bridgeBand()}
    <h2 class="rule-head rule-head-books" id="books"><span>The books of Lérins Press</span></h2>
    ${filter(cat)}
    ${shelves(cat).map(c => collectionShelf(c, cat, placed, true, order))}
    ${more(shown, order)}
    ${shown >= order.length ? recommendedShelves(cat) : nothing}`;
}

/** The recommendation shelves under All (owner, 2026-11-28), after Originals and only once the
 *  press's own books are all drawn: a head of their own, the thanks once, then each shelf's
 *  name (a link to its page) and its cards. */
function recommendedShelves(cat: Catalogue): TemplateResult | typeof nothing {
  if (!cat.press.recommended.length) return nothing;
  const tag = cat.press.affiliate.tag;
  return html`<h2 class="rule-head rule-head-books" id="recommended"><span>Recommended by Lérins Press</span></h2>
    ${thanks(cat)}
    ${cat.press.recommended.map(r => html`<section class="collection" aria-labelledby=${recId(r)}>
      <div class="head-line head-line-c"><h3 class="collection-head" id=${recId(r)}>
        <a href="/${r.slug}/">${r.name}</a></h3>${anchor(recId(r), r.name)}</div>
      <p class="collection-tag">${r.tagline}</p>
      <ul class="shelf">${r.items.map(i => recCard(r, i, tag, false))}</ul>
    </section>`)}`;
}

function collectionPage(c: Collection, cat: Catalogue, shown: number): TemplateResult {
  const order = shelfOrder({ kind: "collection", collection: c }, cat);
  shown = drawnOf(shown, order.length);
  const placed = order.map((s, i) => ({ ...s, i })).filter(({ i }) => i < shown);
  const books = bookCount(order);
  return html`
    ${filter(cat, c)}
    <header class="collection-intro">
      <p class="collection-kicker">${c === cat.press.originals ? "Lérins Press" : "A collection of Lérins Press"} · ${
        books} ${books === 1 ? "title" : "titles"}</p>
      <h1 tabindex="-1">${c === cat.press.originals ? html`<span>${c.name}</span>`
        : html`<span>${c.name}</span> <span>Collection</span>`}</h1>
      <p class="collection-tagline">${c.tagline}</p>
      ${isStudyCollection(c, cat) ? html`<p class="shelf-tier">${studyBadge("Annotated Study Edition Series")}</p>` : nothing}
      <p class="ornament" aria-hidden="true"><span></span></p>
      ${c.about.map(p => html`<p>${p}</p>`)}
    </header>
    ${collectionShelf(c, cat, placed, false)}
    ${more(shown, order)}`;
}

/** An Amazon page as an affiliate link: the press's Associates tag added to its address (any tag
 *  already on it replaced), the form SiteStripe makes, less its tracking extras. */
export const affiliate = (url: string, tag: string) => {
  const u = new URL(url);
  u.searchParams.set("tag", tag);
  return u.href;
};

/** A paragraph of press.json's with its **marked** words set in bold. */
const strong = (p: string) => p.split("**").map((part, i) => i % 2 ? html`<strong>${part}</strong>` : part);

/** The thanks and the affiliate disclosure, from the heart: a gold heart, the thanks in the
 *  press's script, the words with their heart in bold, and Amazon's required line beneath. On a shelf it stands above the
 *  cards; on a book's page, beside its Amazon buttons (`small`). */
const thanks = (cat: Catalogue, small = false) => !cat.press.affiliate.thanks.length ? nothing
  : html`<aside class=${small ? "rec-thanks rec-thanks-small" : "rec-thanks"}
  aria-label="About these links">
  <p class="rec-heart" aria-hidden="true">♥</p>
  <p class="rec-thanks-head">With our thanks</p>
  ${cat.press.affiliate.thanks.map(p => html`<p>${strong(p)}</p>`)}
</aside>`;

/** A recommended book's Amazon buttons, each its format's, green then blue, marked sponsored (affiliate
 *  links). They stand on the shelf's cards too, as no book's do (owner, 2026-11-28), there
 *  small, a button to a row. */
const recBuy = (r: Recommended, tag: string, small = false) => r.buy.map((b, i) => html`<a
  class=${(i ? "btn btn-hard" : "btn btn-paper") + (small ? " btn-small" : "")} href=${affiliate(b.url, tag)}
  rel="sponsored noopener" target="_blank"><span>${b.format} on Amazon<span class="sr"> (affiliate link):
  ${r.title}</span></span></a>`);

/** A recommended book's card on its shelf: as a book's card is, opening its own page, with its
 *  buttons and, as on its page, the words that they are affiliate links. */
const recCard = (shelf: Recommendations, r: Recommended, tag: string, eager: boolean, high = false) => html`<li
  class="card rec-card">
  <a class="card-link" href="/${shelf.slug}/${r.slug}/">
    ${cover(r, "(max-width: 600px) 45vw, 230px", eager, high)}
    <span class="card-no">${r.publisher}</span>
    <span class="card-title">${r.title}</span>
    ${r.subtitle ? html`<span class="card-sub">${r.subtitle}</span>` : nothing}
  </a>
  <p class="card-buy rec-buy">${recBuy(r, tag, true)}
    <span class="rec-aff" aria-hidden="true">Affiliate link</span></p>
</li>`;

/** A recommendation shelf (Catechisms): other publishers' books, the thanks first, then
 *  the cards. */
function recsPage(b: Recommendations, cat: Catalogue): TemplateResult {
  return html`
    ${filter(cat, b)}
    <header class="collection-intro">
      <p class="collection-kicker">Recommended by Lérins Press · ${b.items.length} ${b.items.length === 1 ? "edition" : "editions"}</p>
      <h1 tabindex="-1"><span>${b.name}</span></h1>
      <p class="collection-tagline">${b.tagline}</p>
      <p class="ornament" aria-hidden="true"><span></span></p>
      ${b.about.map(p => html`<p>${p}</p>`)}
    </header>
    ${thanks(cat)}
    <section class="collection" aria-label=${b.name}>
      <ul class="shelf">${b.items.map((r, i) => recCard(b, r, cat.press.affiliate.tag, i < 4, i < 2))}</ul>
    </section>`;
}

/** A recommended book's own page: laid out as a book's, its Amazon links marked sponsored
 *  (affiliate links) and the thanks beside them. */
function recPage(shelf: Recommendations, r: Recommended, cat: Catalogue): TemplateResult {
  return html`
    <nav class="back" aria-label="Back">
      <a href="/#books">Back to All Books</a>
      <a href="/${shelf.slug}/">Back to ${shelf.name}</a>
    </nav>
    <article class="book">
      <div class="book-cover rec-cover">${cover(r, "(max-width: 720px) 70vw, 340px", true)}</div>
      <div class="book-text">
        <p class="book-series"><a href="/${shelf.slug}/">Recommended ${shelf.name}</a><span> · ${r.publisher}</span></p>
        <h1 tabindex="-1">${r.title}</h1>
        ${r.subtitle ? html`<p class="book-sub">${r.subtitle}</p>` : nothing}
        ${r.binding ? html`<p class="book-by">${r.binding}</p>` : nothing}
        ${r.lead.length ? html`<div class="book-lead">${r.lead.map(p => html`<p>${p}</p>`)}</div>` : nothing}
        <p class="actions rec-actions">
          ${recBuy(r, cat.press.affiliate.tag)}
          <span class="rec-aff" aria-hidden="true">${r.buy.length > 1 ? "Affiliate links" : "Affiliate link"}</span>
        </p>
        ${r.description.length ? html`<div class="book-desc">${r.description.map(p => html`<p>${p}</p>`)}</div>` : nothing}
        ${thanks(cat, true)}
      </div>
    </article>`;
}

/** Copy a page's address; the button says it worked (or that it could not). */
function copyLink(e: Event) {
  const button = e.currentTarget as HTMLButtonElement;
  const done = (word: string) => {
    button.textContent = word;
    setTimeout(() => { button.textContent = "Copy link"; }, 2000);
  };
  navigator.clipboard?.writeText(button.dataset.url ?? location.href)
    .then(() => done("Copied"), () => done("Could not copy"));
}

/** Share a title: X, Facebook, email, or the bare address. Plain links, no scripts of theirs. */
function share(t: Title, cat: Catalogue): TemplateResult {
  const url = new URL(`/titles/${t.slug}/`, cat.press.url + "/").href;
  const text = t.subtitle ? `${t.title}: ${t.subtitle}` : t.title;
  const q = encodeURIComponent;
  const body = t.lead[0] ? `${t.lead[0]}\n\n${url}` : url;
  return html`<div class="share" role="group" aria-label="Share this book">
    <span class="share-label">Share</span>
    <a href="https://x.com/intent/post?text=${q(text)}&url=${q(url)}" rel="noopener" target="_blank">X</a>
    <a href="https://www.facebook.com/sharer/sharer.php?u=${q(url)}" rel="noopener" target="_blank">Facebook</a>
    <a href="mailto:?subject=${q(text)}&body=${q(body)}">Email</a>
    <button type="button" data-url=${url} @click=${copyLink}>Copy link</button>
  </div>`;
}

/** The part a title stands in by its own collection (never an `alsoIn`). */
const partOf = (t: Title, cat: Catalogue) =>
  collectionOf(t, cat)?.parts.find(p => p.slug === t.collection!.part);
const partName = (t: Title, cat: Catalogue) => partOf(t, cat)?.name;

/** A part's words, shared by every title of that part (owner, 2026-11-28): under the cover in
 *  the left column, set as a quiet block quote with the part's name above it, and held in view
 *  with the cover (press.css .book-cover, src/cover.ts). */
const partWords = (p: Part | undefined) => p?.about?.length ? html`<aside class="part-words"
  aria-label="About ${p.name}"><p class="part-words-name">${p.name}</p>${
  p.about.map(x => html`<p>${x}</p>`)}</aside>` : nothing;

/** The shelf link lands on the book's own part (owner, 2026-11-28: from a Civil War Reader
 *  Companion, back to /collections/america/#america-civil-war-companions), the part's head id. */
const backTo = (t: Title, shelf: Collection, cat: Catalogue) => {
  const path = pathOf({ kind: "collection", collection: shelf });
  const p = collectionOf(t, cat) === shelf ? partOf(t, cat) : undefined;
  return p ? `${path}#${partId(shelf, p.slug)}` : path;
};

/** The complete-set picker shown on every volume of a multi-volume work, linking each sibling's
 *  listing and cover. */
function volumeSet(t: Title, vols: Title[]): TemplateResult | typeof nothing {
  if (vols.length < 2) return nothing;
  const many = vols.length > 4;
  const outCount = vols.filter(v => !!saleLink(v)).length;
  return html`<section class="book-set" aria-labelledby="complete-set">
    <div class="book-set-head">
      <h2 class="book-set-title" id="complete-set">Complete ${vols.length}-Volume Set · ${t.set!.name}</h2>
      <p class="book-set-status">${outCount === vols.length
        ? html`<span class="book-set-avail">All ${vols.length} volumes available</span>`
        : outCount > 0 ? html`${t.set!.volume} of ${vols.length} · <span class="book-set-avail">${outCount} available now</span>`
        : `${t.set!.volume} of ${vols.length}`}</p>
    </div>
    <ol class=${many ? "book-set-list book-set-many" : "book-set-list"}>
      ${vols.map(v => {
        const here = v.slug === t.slug;
        const onSale = !!saleLink(v);
        const volWord = many ? v.set!.volume.replace(/^Volume\s+/i, "Vol. ") : v.set!.volume;
        const label = v.set!.note || v.subtitle || v.title;
        return html`<li>
          <a class="book-set-item" href="/titles/${v.slug}/" aria-current=${here ? "page" : nothing}>
            ${cover(v, many ? "64px" : "56px", false, false)}
            <span class="book-set-meta">
              <span class="book-set-vol">${volWord}${here
                ? html` <span class="book-set-tag">· This volume</span>`
                : onSale ? html` <span class="book-set-live">· Available</span>` : nothing}</span>
              <span class="book-set-name">${label}</span>
            </span>
          </a>
        </li>`;
      })}
    </ol>
  </section>`;
}

/** An interior spread of the book, drawn from its pages (render_spreads.py names it "-spread-"). */
type GalleryItem = NonNullable<Title["gallery"]>[number];
const isSpread = (g: GalleryItem) => isSpreadSrc(g.src);
/** A carousel picture's short name, under its dots: the A+ plate's own headline where it has one. */
const plateLabel = (g: GalleryItem) => isSpread(g) ? "Inside the book" : g.caption?.headline ?? "From the publisher";

function titlePage(t: Title, cat: Catalogue): TemplateResult {
  const c = collectionOf(t, cat);
  const vols = setOf(t, cat);
  // Two ways back, stacked: to the whole catalogue, and to the shelf this book stands on.
  const shelf = c ?? cat.press.originals;
  const ids = contentsIds(t);
  // The cover's carousel holds every picture the page has (owner, 2026-12-16: "it is not obvious
  // there are more than two images"): the front, the back, then each spread and A+ plate. A book
  // with pages to show wears the "Look inside" ribbon, which opens the viewer on the first spread.
  const plates = t.gallery ?? [];
  const slides = ["Front cover", ...(t.backCover ? ["Back cover"] : []), ...plates.map(plateLabel)];
  const firstSpread = plates.findIndex(isSpread);
  const inside = firstSpread < 0 ? -1 : firstSpread + (t.backCover ? 2 : 1);
  // The carousel is KEYED by the book (2026-12-16): its pager (lightbox.ts syncCoverUI) writes the
  // count, the dots and the label by hand, so a hop that let Lit reuse the last book's carousel
  // left Lit's markers gone: the count read "1 / 4" on a 7-image book, and a hop to a book with
  // a different count threw mid-render, the address changed and the page did not.
  return html`
    <nav class="back" aria-label="Back">
      <a href="/#books">Back to All Books</a>
      <a href=${backTo(t, shelf, cat)}>Back to ${shelfName(shelf, cat)}</a>
    </nav>
    <article class="book">
      <div class="book-cover">${keyed(t.slug, slides.length > 1 ? html`<div class="cover-stage">
        <div class="cover-track" tabindex="0" role="region" aria-label="Book images">
          <button type="button" class="cover-zoom cover-slide"
            data-cover-panel="front"
            data-cover-label="Front cover"
            data-zoom-src="/covers/${t.cover}.webp"
            data-zoom-hd=${t.coverHd ? `/covers/${t.cover}-hd.webp` : nothing}
            data-zoom-alt="Front cover of ${t.title}"
            data-zoom-caption="Front cover"
            aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) 70vw, 340px", true)}</button>${t.backCover ? html`
          <button type="button" class="cover-zoom cover-slide cover-zoom-back"
            data-cover-panel="back"
            data-cover-label="Back cover"
            data-zoom-src="/covers/${t.backCover}.webp"
            data-zoom-hd=${t.backCoverHd ? `/covers/${t.backCover}-hd.webp` : nothing}
            data-zoom-alt="Back cover of ${t.title}"
            data-zoom-caption="Back cover"
            aria-label="Zoom back cover of ${t.title}">${coverPicture(t.backCover, `Back cover of ${t.title}`,
              t.backCoverSize ?? t.coverSize, "(max-width: 720px) 70vw, 340px", false, false)}</button>` : nothing}${
          plates.map(g => html`
          <button type="button" class="cover-zoom cover-slide cover-plate"
            data-cover-panel=${isSpread(g) ? "spread" : "plate"}
            data-cover-label=${plateLabel(g)}
            data-zoom-src="/${g.src}" data-zoom-hd=${g.hd ? `/${g.hd}` : nothing} data-zoom-alt=${g.alt} data-zoom-caption=${g.alt}
            data-zoom-head=${g.caption?.headline ?? nothing} data-zoom-dek=${g.caption?.headline2 ?? nothing}
            data-zoom-body=${g.caption?.body ?? nothing}
            aria-label="Zoom: ${g.alt}"><img src="/${g.src}" alt=${g.alt} width=${g.width ?? nothing} height=${g.height ?? nothing}
            loading="lazy" decoding="async"></button>`)}
        </div>${inside >= 0 ? html`
        <span class="look-inside-wrap"><button type="button" class="look-inside" data-cover-look=${inside}
          aria-label="Look inside ${t.title}">Look inside</button></span>` : nothing}
        <button type="button" class="cover-arrow cover-prev" data-cover-step="-1" aria-label="Previous image">‹</button>
        <button type="button" class="cover-arrow cover-next" data-cover-step="1" aria-label="Next image">›</button>
      </div>
      <div class="cover-switcher" role="group" aria-label="Book images">${slides.length === 2 && t.backCover ? html`
        <div class="cover-pills">
          <button type="button" class="cover-pill" data-cover-go="0" aria-pressed="true"><span class="cover-dot" aria-hidden="true"></span><span>Front</span></button>
          <button type="button" class="cover-pill" data-cover-go="1" aria-pressed="false"><span class="cover-dot" aria-hidden="true"></span><span>Back</span></button>
        </div>` : html`
        <div class="cover-dots">${slides.map((label, i) => html`<button type="button" class="cover-dotbtn" data-cover-go=${i}
          aria-label=${label} aria-pressed=${i === 0 ? "true" : "false"}></button>`)}</div>`}
        <span class="cover-count" aria-live="polite">1 / ${slides.length}</span>
        <button type="button" class="cover-zoom-btn" data-cover-zoom="active" aria-label="Zoom the image shown">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/><path d="M11 8v6M8 11h6"/></svg>
          <span>Zoom</span>
        </button>
      </div>${slides.length > 2 ? html`<p class="cover-label" aria-hidden="true">Front cover</p>` : nothing}` : html`<button type="button" class="cover-zoom"
        data-zoom-src="/covers/${t.cover}.webp"
        data-zoom-hd=${t.coverHd ? `/covers/${t.cover}-hd.webp` : nothing}
        data-zoom-alt="Front cover of ${t.title}"
        data-zoom-caption="Front cover"
        aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) 70vw, 340px", true)}</button><p class="cover-hint">Click cover to zoom</p>`)}${t.coverCredit ? html`
        <p class="cover-credit">Front after <a href=${t.coverCredit.source} rel="noopener" target="_blank">a photograph</a>
          by ${t.coverCredit.by}, <a href=${t.coverCredit.licenceUrl} rel="license noopener" target="_blank">${
          t.coverCredit.licence}</a>, adapted.</p>` : nothing}${partWords(partOf(t, cat))}</div>
      <div class="book-text">
        ${c ? html`<p class="book-series"><a href=${pathOf({ kind: "collection", collection: c })}>${seriesLine(t, cat)}</a>${
          partName(t, cat) ? html`<span> · ${partName(t, cat)}</span>` : nothing}${
          vols.length > 1 ? html`<span> · <a class="book-series-set" href="#complete-set">${t.set!.volume} of ${vols.length}</a></span>` : nothing}</p>`
          : vols.length > 1 ? html`<p class="book-series"><a class="book-series-set" href="#complete-set">${t.set!.name} · ${t.set!.volume} of ${vols.length}</a></p>` : nothing}
        <h1 tabindex="-1">${t.title}</h1>
        ${t.subtitle ? html`<p class="book-sub">${t.subtitle}</p>` : nothing}
        ${t.author ? html`<p class="book-by">${t.author}</p>` : nothing}
        ${isStudyEdition(t) ? html`<p class="book-tier">${studyBadge()}</p>` : nothing}
        ${!t.lead.length || t.description[0]?.startsWith(t.lead[0]) ? nothing
          : html`<div class="book-lead">${t.lead.map(p => html`<p>${p}</p>`)}</div>`}
        <p class="actions">
          ${buy(t)}
        </p>
        ${share(t, cat)}
        ${sisterImprint(t)}
        ${volumeSet(t, vols)}
        ${t.description.length ? html`<div class="book-desc">${t.points?.length ? html`<ul class="book-points">${
          t.points.map(p => html`<li>${prose(p)}</li>`)}</ul>` : nothing}${t.description.map(p => html`<p>${prose(p)}</p>`)}</div>`
          : c ? html`<div class="book-desc">
            <p class="book-pending">This edition is in preparation. From the collection:</p>
            ${c.about.map(p => html`<p>${p}</p>`)}</div>` : nothing}
        ${t.gallery?.length ? html`<section class="book-gallery" aria-labelledby="gallery-head">
          <h2 id="gallery-head">From the publisher</h2>
          <div class="book-gallery-grid">${t.gallery.map(g => html`<button type="button" class="gallery-item"
            data-zoom-src="/${g.src}" data-zoom-hd=${g.hd ? `/${g.hd}` : nothing} data-zoom-alt=${g.alt} data-zoom-caption=${g.alt}
            data-zoom-head=${g.caption?.headline ?? nothing} data-zoom-dek=${g.caption?.headline2 ?? nothing}
            data-zoom-body=${g.caption?.body ?? nothing}><img
            src="/${g.src}" alt=${g.alt} width=${g.width ?? nothing} height=${g.height ?? nothing}
            loading="lazy" decoding="async"></button>`)}</div>
        </section>` : nothing}
        ${t.authorities?.length ? html`<details class="book-authorities">
          <summary>Selected Works Cited</summary>
          <div class="book-authorities-list">${t.authorities.map(g => html`
            <div class="book-authorities-group">
              <h3>${g.field}</h3>
              <ul>${g.scholars.map(w => html`<li>${prose(w)}</li>`)}</ul>
            </div>`)}
          </div>
          <p class="book-authorities-note">Published editions and studies cited in the introductions and notes. Citation implies no endorsement or affiliation.</p>
        </details>` : nothing}
        ${t.contents?.length ? html`<section class="book-toc" aria-labelledby="toc-head">
          <h2 id="toc-head">Contents</h2>
          ${t.contents.map((g, i) => html`${g.part ? html`<div class="head-line head-line-toc"><h3 id=${ids[i]!}>${
            g.part}</h3>${anchor(ids[i]!, g.part)}</div>` : nothing}
            <ul>${g.items.map(i => html`<li>${i}</li>`)}</ul>`)}
        </section>` : nothing}
      </div>
    </article>`;
}

/** Transparent sister-imprint notice when a book's home storefront is American Paperbacks or Old World Library. */
function sisterImprint(t: Title): TemplateResult | typeof nothing {
  const slug = t.collection?.slug;
  if (slug === "lerins-america" || slug === "lerins-schoolhouse") {
    return html`<aside class="book-imprint" aria-label="Home imprint">Published under our American Paperbacks imprint. View this edition at <a href="https://americanpaperbacks.com/titles/${t.slug}/" rel="noopener">americanpaperbacks.com</a>.</aside>`;
  }
  if (slug === "old-world-library") {
    return html`<aside class="book-imprint" aria-label="Home imprint">Published under our Old World Library imprint. View this edition at <a href="https://oldworldlibrary.com/titles/${t.slug}/" rel="noopener">oldworldlibrary.com</a>.</aside>`;
  }
  return nothing;
}

const LINK_RE = /(merecatholicity\.com|Mere Catholicity Project|join the community|American Paperbacks|Old World Library)/;
const LINK_URLS: Record<string, string> = {
  "merecatholicity.com": "https://merecatholicity.com/",
  "Mere Catholicity Project": "https://merecatholicity.com/",
  "join the community": "https://merecatholicity.com/community.html",
  "American Paperbacks": "https://americanpaperbacks.com/",
  "Old World Library": "https://oldworldlibrary.com/",
};
/** An About paragraph, or one of the home page's statement, with italics and links to Mere Catholicity and our sister storefronts. */
const siteLinked = (p: string) => prose(p).flatMap(part => typeof part === "string"
  ? part.split(LINK_RE).map(seg => LINK_URLS[seg]
    ? html`<a href=${LINK_URLS[seg]} rel="noopener">${seg}</a>` : seg)
  : part);

function editionsGuide(): TemplateResult {
  return html`<section class="editions" aria-labelledby="two-editions">
    <div class="ed-head">
      <h2 id="two-editions">Two kinds of editions</h2>
      <p class="ed-lead">Lérins Press publishes public-domain works in two editorial tiers. Flagship Annotated Study Editions are built for deep historical and textual reference. Annotated Editions are built for clean, unobstructed reading. Both are retypeset from named printed editions with original divisions preserved. The difference is the depth of apparatus printed beside the text.</p>
    </div>
    <div class="ed-grid">
      <section class="ed-card ed-card-study" aria-labelledby="tier-study">
        <p class="ed-kicker">Flagship reference tier</p>
        <h3 id="tier-study">Annotated Study Edition</h3>
        <p class="ed-sub">Built around original-language lexicons, patristic and ancient witnesses, and a cited scholarly bibliography.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/books-of-enoch/01-hero.webp" data-zoom-hd="/aplus/books-of-enoch/01-hero-hd.webp" data-zoom-alt="The Books of Enoch front cover showing the Annotated Study Edition line" data-zoom-caption="The Books of Enoch, Annotated Study Edition cover">
            <img src="/aplus/books-of-enoch/01-hero.webp" width="1464" height="906" alt="The Books of Enoch front cover showing the Annotated Study Edition line" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/books-of-enoch/03-on-the-page.webp" data-zoom-hd="/aplus/books-of-enoch/03-on-the-page-hd.webp" data-zoom-alt="Sample page from The Books of Enoch showing the text, Church Fathers commentary, and manuscript scholarship" data-zoom-caption="On the page in The Books of Enoch: text, patristic reception, and manuscript variants">
            <img src="/aplus/books-of-enoch/03-on-the-page.webp" width="1464" height="906" alt="Sample page from The Books of Enoch showing the text, Church Fathers commentary, and manuscript scholarship" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/books-of-enoch/">The Books of Enoch</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Original-language notes checked against Greek, Latin, Hebrew, Ethiopic, or Old English lexicons</li>
          <li>Citations to the Church Fathers, the Greek Septuagint, the Latin Vulgate, and named modern scholarship</li>
          <li>Multi-part introduction, section headnotes, and a Works Cited bibliography in the back</li>
          <li>Includes Lérins Hidden Books, Church Fathers, The Natural Law Reader, the Shakespeare study volumes, the Reformation readers and Calvin's Institutes, and the ancient Classics study editions</li>
        </ul>
      </section>
      <section class="ed-card" aria-labelledby="tier-reading">
        <p class="ed-kicker">Reading tier</p>
        <h3 id="tier-reading">Annotated Edition</h3>
        <p class="ed-sub">A clean reading text with an historical introduction and concise footnotes that stay out of the reader's way.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/phantastes-and-lilith/01-hero.webp" data-zoom-hd="/aplus/phantastes-and-lilith/01-hero-hd.webp" data-zoom-alt="Phantastes and Lilith by George MacDonald front cover showing the Annotated Edition line" data-zoom-caption="Phantastes · Lilith, Annotated Edition cover">
            <img src="/aplus/phantastes-and-lilith/01-hero.webp" width="1464" height="906" alt="Phantastes and Lilith by George MacDonald front cover showing the Annotated Edition line" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/phantastes-and-lilith/01-spread-01.webp" data-zoom-hd="/aplus/phantastes-and-lilith/01-spread-01-hd.webp" data-zoom-alt="Open book spread from Phantastes and Lilith showing clean reading pages with concise footnotes at the bottom" data-zoom-caption="Inside Phantastes · Lilith: unobstructed reading pages with brief notes on unfamiliar words and period references">
            <img src="/aplus/phantastes-and-lilith/01-spread-01.webp" width="2000" height="1514" alt="Open book spread from Phantastes and Lilith showing clean reading pages with concise footnotes at the bottom" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/phantastes-and-lilith/">Phantastes · Lilith</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Complete text retypeset from a named historic edition, with original pagination in the margin where standard</li>
          <li>Historical introduction placing the author, date, and occasion of the work</li>
          <li>Short footnotes identifying Scripture references, historical figures, and unfamiliar words</li>
          <li>Includes Newman's collected works, Lérins Devotions, Chesterton, MacDonald, and standard Classics</li>
        </ul>
      </section>
    </div>
    <div class="ed-spot">
      <h3>How to tell them apart when buying</h3>
      <p class="ed-spot-lead">Amazon places (Annotated) at the end of the title on both tiers under its public-domain listing rules. Three checks on the cover and product page show immediately which tier a book belongs to.</p>
      <div class="ed-cues">
        <div class="ed-cue">
          <h4>On the front cover</h4>
          <p>Study editions print "Annotated Study Edition" on the cover below the title or subtitle. Reading editions print "Annotated Edition" or "Annotated".</p>
        </div>
        <div class="ed-cue">
          <h4>In the listing and back matter</h4>
          <p>Study editions include a Selected Works Cited list on this site and in the back of the book naming the lexicons and scholarship cited. Reading editions carry a shorter description with no scholarly bibliography.</p>
        </div>
        <div class="ed-cue">
          <h4>In the sample pages</h4>
          <p>Open Look Inside or the plates below the cover. Study editions show multi-layer notes, original-language terms, and patristic or manuscript citations at the foot of the page. Reading editions show lighter, single-layer notes.</p>
        </div>
      </div>
    </div>
  </section>`;
}

function about(cat: Catalogue): TemplateResult {
  const { press } = cat;
  return html`
    <article class="prose">
      <h1 tabindex="-1">About the press</h1>
      ${press.about.map(p => html`<p>${siteLinked(p)}</p>`)}
    </article>
    ${editionsGuide()}
    <p class="about-close"><a href="/#books">See the books of ${press.name}</a></p>
    ${aboutEnd(cat)}`;
}

/** The About page's last words: Baxter's sentence, his book, and where to read more. A site not yet
 *  answering is named without a link (SITE_URLS). */
function aboutEnd(cat: Catalogue): TemplateResult | typeof nothing {
  const end = cat.press.aboutEnd;
  const t = end && cat.titles.find(x => x.slug === end.title);
  if (!end || !t) return nothing;
  return html`<section class="about-end" aria-label="A Meer Christian">
      <a class="about-end-cover" href="/titles/${t.slug}/" tabindex="-1" aria-hidden="true">${cover(t, "120px")}</a>
      <div>
        <blockquote><p>${end.quote}</p><cite>${end.source}</cite></blockquote>
        <p class="about-end-book"><a href="/titles/${t.slug}/">${t.title}</a><span>${t.subtitle}</span></p>
      </div>
    </section>
    <section class="about-see" aria-labelledby="see-also">
      <p id="see-also">For more information, see also</p>
      <ul>${end.seeAlso.map(l => html`<li>${l.sites.map((s, i) => html`${i ? " | " : ""}${SITE_URLS[s]
        ? html`<a href=${SITE_URLS[s]} rel="noopener">${s}</a>` : html`<b>${s}</b>`}`)} <span>(${l.what})</span></li>`)}</ul>
    </section>`;
}

/** The Meer sites join here once they answer: on 2027-01-02 none of the four had an address. */
const SITE_URLS: Record<string, string> = { "MereCatholicity.com": "https://merecatholicity.com/" };

function missing(): TemplateResult {
  return html`<article class="prose">
    <h1 tabindex="-1">No such page</h1>
    <p><a href="/">See all books</a></p>
  </article>`;
}

/** Correspondence: the press's contact page, posted to merecatholicity.com's contact worker
 *  (src/contact.ts binds it). The honeypot is for bots, the challenge's slot fills on intent. */
const contact = () => html`<article class="prose contact">
  <h1 tabindex="-1">Correspondence</h1>
  <p>A question about a book, a correction, or a word for the editors.</p>
  <form id="press-contact" action="https://contact-api.merecatholicity.com/" method="POST">
    <div class="contact-row">
      <label>Name<input type="text" name="name" maxlength="200" autocomplete="name"></label>
      <label>Email, if you want a reply<input type="email" name="email" maxlength="200" autocomplete="email"></label>
    </div>
    <label>Message<textarea name="message" maxlength="5000" rows="8" required></textarea></label>
    <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="contact-ts"></div>
    <div class="contact-foot">
      <button type="submit" class="btn btn-send">Send</button>
      <p class="contact-status" role="status"></p>
    </div>
  </form>
</article>`;

/** The release schedule (owner, 2026-11-30: "did we release it yet, or did we not, and what week
 *  are we on, right now"): every week from the first release, each title in its lane, released
 *  or not, and nothing else. The reader's own week is marked in the browser (src/schedule.ts),
 *  since the build reads no clock. Every date is an estimate, and the page says so. */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const dayOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return { y, m, d }; };
export const weekName = (iso: string) => { const { m, d } = dayOf(iso); return `${MONTHS[m - 1].slice(0, 3)} ${d}`; };
const monthName = (iso: string) => { const { y, m } = dayOf(iso); return `${MONTHS[m - 1]} ${y}`; };
const longDate = (iso: string) => { const { y, m, d } = dayOf(iso); return `${MONTHS[m - 1]} ${d}, ${y}`; };

function schedulePage(cat: Catalogue): TemplateResult {
  const s = cat.schedule!;
  const bySlug = new Map(cat.titles.map(t => [t.slug, t]));
  const lane = (items: ScheduleItem[], fmt: "hardcover" | "paper") => items.length ? html`<ul class="sched-list">
    ${items.map(it => {
      const t = bySlug.get(it.slug)!;
      // a set's volumes go on sale one by one, so a volume is out only when the schedule says so
      const out = it.out || (!it.volume && !!(fmt === "hardcover" ? t.hardcover : (t.amazon || t.kindle)));
      // built and ready to upload, not yet out: a grey tick (owner, 2026-12-16)
      const prepared = !out && !!it.prepared;
      return html`<li class=${out ? "sched-out" : prepared ? "sched-prepared" : nothing}><a href="/titles/${t.slug}/">${t.title}</a>${
        it.volume ? html`<span class="sched-vol">, ${it.volume}</span>` : nothing}${
        out ? html` <span class="sched-done">✓ Released</span>`
          : prepared ? html` <span class="sched-prep">✓ Prepared</span>` : nothing}</li>`;
    })}</ul>` : html`<p class="sched-none">None this week</p>`;
  const months: ScheduleWeek[][] = [];
  for (const w of s.weeks) {
    const last = months[months.length - 1];
    if (last && last[0].week.slice(0, 7) === w.week.slice(0, 7)) last.push(w); else months.push([w]);
  }
  return html`<article class="prose schedule">
    <h1 tabindex="-1">Release schedule</h1>
    <p>Two new hardcovers and two new paperbacks, each paperback with its Kindle edition, most weeks:
      when each book of ${cat.press.name} is expected, and which are out.</p>
    <p class="sched-note"><strong>Every date here is our best estimate.</strong> A release can move:
      each book waits on Amazon's review, and on other things outside our control.</p>
    <p class="sched-meta"><a class="sched-jump" href="#main" hidden>Go to this week</a>
      <span>Revised ${longDate(s.revised)}</span></p>
    ${months.map(ws => html`<section class="sched-month" aria-labelledby="m-${ws[0].week.slice(0, 7)}">
      <h2 id="m-${ws[0].week.slice(0, 7)}">${monthName(ws[0].week)}</h2>
      ${ws.map(w => html`${w.week === s.fuzzyFrom ? html`<div class="sched-fuzzy" role="note">
        <hr>
        <p><strong>Further ahead, the dates loosen.</strong> From here on each week is a rougher
          estimate, and the order may well change as the press's plans grow.</p>
      </div>` : nothing}<div class="sched-week" id="w-${w.week}" data-week=${w.week}>
        <h3 class="sched-date">Week of ${weekName(w.week)}</h3>
        <div class="sched-lane"><h4>Hardcover</h4>${lane(w.hardcover, "hardcover")}</div>
        <div class="sched-lane"><h4>Paperback and Kindle</h4>${lane(w.paper, "paper")}</div>
      </div>`)}
    </section>`)}
  </article>`;
}

/** The whole page: masthead, the route's body, footer. `shown` is how many of the shelf's
 *  cards the page draws: the first batch on the server, more as the reader scrolls. */
export function page(route: Route, cat: Catalogue, shown = SHELF_BATCH): TemplateResult {
  const { press } = cat;
  const body = route.kind === "home" ? home(cat, shown)
    : route.kind === "collection" ? collectionPage(route.collection, cat, shown)
    : route.kind === "recs" ? recsPage(route.shelf, cat)
    : route.kind === "rec" ? recPage(route.shelf, route.item, cat)
    : route.kind === "title" ? titlePage(route.title, cat)
    : route.kind === "about" ? about(cat)
    : route.kind === "contact" ? contact()
    : route.kind === "schedule" ? schedulePage(cat)
    : missing();
  const here = (...k: Route["kind"][]) => k.includes(route.kind) ? "page" : nothing;
  const links = (all = false) => html`
    <a href="/" aria-current=${here("home", "collection", "recs", "rec")}>Books</a>
    <a href="/about/" aria-current=${here("about")}>About</a>
    <a href="/contact/" aria-current=${here("contact")}>Contact</a>
    ${all ? html`
      <a href="/schedule/" aria-current=${here("schedule")}>Release schedule</a>
      <a href="/sitemap.xml">Sitemap</a>
      ${press.social.map(s => html`<a href=${s.url} rel="me noopener">${s.name}</a>`)}
      <button type="button" class="colophon-search" data-search>Search</button>
      <a href=${press.parent.url} rel="noopener">Mere Catholicity Project</a>` : nothing}`;
  return html`
    <a class="skip" href="#main">Skip to content</a>
    <header class="masthead">
      <a class="brand" href="/">
        ${mark("mark")}
        <span class="brand-text">
          <span class="brand-name">${press.name}</span>
          <span class="brand-tag">${press.tagline}</span>
        </span>
      </a>
      <nav class="nav" aria-label="Site">${links()}
        ${searchButton("search-btn search-btn-top")}
      </nav>
    </header>
    <main id="main">${body}</main>
    ${bridgeSlip()}
    ${houseBar()}
    <footer class="colophon">
      ${mark("mark")}
      <p class="colophon-name">${press.name}</p>
      <nav class="colophon-links" aria-label="Footer">${links(true)}</nav>
    </footer>`;
}

const NL_VOLUMES = [
  {
    vol: "Volume I", span: "441 B.C. to A.D. 228", title: "The Ancient Foundations",
    authors: "Sophocles, Plato, Aristotle, Cicero, Roman Jurists",
    cover: "natural-law-ancient-foundations",
  },
  {
    vol: "Volume II", span: "A.D. 57 to 1593", title: "The Christian Inheritance",
    authors: "Augustine, Isidore, Gratian, Thomas Aquinas, Hooker",
    cover: "natural-law-christian-inheritance",
  },
  {
    vol: "Volume III", span: "1512 to 1758", title: "Natural Law and the Rights of Peoples",
    authors: "Vitoria, Las Casas, Suárez, Grotius, Pufendorf, Locke",
    cover: "natural-law-rights-of-peoples",
  },
  {
    vol: "Volume IV", span: "1215 to 1798", title: "Natural Law and Constitutional Government",
    authors: "Magna Carta, Montesquieu, Blackstone, Federalist, Wilson",
    cover: "natural-law-constitutional-government",
  },
];

function bridgeBand(): TemplateResult {
  return html`<section class="nl-bridge" aria-labelledby="natural-law-bridge">
    <div class="nl-bridge-head">
      <div>
        <p class="shelf-tier">${studyBadge("Annotated Study Edition Series")}</p>
        <p class="nl-bridge-kicker">Four-volume study set</p>
        <h2 class="nl-bridge-title" id="natural-law-bridge">The Natural Law Reader</h2>
        <p class="nl-bridge-lead">Why an unjust statute is no law at all, from Sophocles, Aristotle, and Aquinas to Francisco de Vitoria and the American Founders.</p>
        <div class="nl-also">
          <p class="nl-also-label">See The Natural Law Reader also at:</p>
          <div class="nl-also-list">
            <a class="nl-mention" href="https://americanpaperbacks.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="america" data-preview-img="/brand/preview-america.webp" data-preview-bg="#ffffff" data-preview-name="American Paperbacks" data-preview-handle="AmericanPaperbacks.com" data-preview-tag="From Jamestown to the Moon" rel="noopener">AmericanPaperbacks.com</a>
            <a class="nl-mention" href="https://oldworldlibrary.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="oldworld" data-preview-img="/brand/preview-oldworld.webp" data-preview-bg="#f6f0e4" data-preview-name="Old World Library" data-preview-handle="OldWorldLibrary.com" data-preview-tag="Antiquity, myth, empire, and the making of Christendom" rel="noopener">OldWorldLibrary.com</a>
          </div>
        </div>
      </div>
    </div>
    <ol class="nl-bridge-grid">
      ${NL_VOLUMES.map(v => html`<li class="nl-bridge-card">
        <a class="nl-bridge-link" href="/titles/${v.cover}/">
          <img class="nl-bridge-cover" src="/covers/${v.cover}-360.webp" width="180" height="270" alt="Cover of ${v.title}" loading="lazy" decoding="async">
          <span class="nl-bridge-meta">
            <span class="nl-bridge-vol">${v.vol} · ${v.span}</span>
            <span class="nl-bridge-name">${v.title}</span>
            <span class="nl-bridge-authors">${v.authors}</span>
          </span>
        </a>
      </li>`)}
    </ol>
  </section>`;
}

function bridgeSlip(): TemplateResult {
  return html`<aside class="nl-slip" aria-label="The Natural Law Reader across our three imprints">
    <button type="button" class="nl-slip-close" aria-label="Dismiss notice">×</button>
    <a class="nl-slip-fan" href="/titles/natural-law-ancient-foundations/" tabindex="-1" aria-hidden="true">
      ${NL_VOLUMES.map(v => html`<img src="/covers/${v.cover}-360.webp" width="72" height="108" alt="" loading="lazy" decoding="async">`)}
    </a>
    <div class="nl-slip-body">
      <p class="nl-slip-kicker"><span>Coming soon</span><span class="nl-slip-pill">SALE</span></p>
      <p class="nl-slip-title"><a href="/titles/natural-law-ancient-foundations/">The Natural Law Reader</a></p>
      <p class="nl-slip-copy">Why an unjust statute is no law at all, in the words of Sophocles, Aristotle, Aquinas, and the American Founders.</p>
      <div class="nl-slip-mentions">
        <p class="nl-also-label">See The Natural Law Reader also at:</p>
        <div class="nl-mention-stack">
          <a class="nl-mention" href="https://americanpaperbacks.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="america" data-preview-img="/brand/preview-america.webp" data-preview-bg="#ffffff" data-preview-name="American Paperbacks" data-preview-handle="AmericanPaperbacks.com" data-preview-tag="From Jamestown to the Moon" rel="noopener">AmericanPaperbacks.com</a>
          <a class="nl-mention" href="https://oldworldlibrary.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="oldworld" data-preview-img="/brand/preview-oldworld.webp" data-preview-bg="#f6f0e4" data-preview-name="Old World Library" data-preview-handle="OldWorldLibrary.com" data-preview-tag="Antiquity, myth, empire, and the making of Christendom" rel="noopener">OldWorldLibrary.com</a>
        </div>
      </div>
    </div>
  </aside>`;
}

function houseBar(): TemplateResult {
  return html`<nav class="house-bar" aria-label="Imprints of Lérins Press">
    <p class="house-bar-label">Three storefronts, one editorial house</p>
    <div class="house-bar-grid">
      <span class="house-item is-here" aria-current="true">
        <span class="house-name">Lérins Press</span>
        <span class="house-desc">Church Fathers, Newman, Devotions, Catechisms, Classics</span>
      </span>
      <a class="house-item" href="https://oldworldlibrary.com/" data-house-link rel="noopener">
        <span class="house-name">Old World Library ↗</span>
        <span class="house-desc">Antiquity, myth, empire, and the making of Christendom</span>
      </a>
      <a class="house-item" href="https://americanpaperbacks.com/" data-house-link rel="noopener">
        <span class="house-name">American Paperbacks ↗</span>
        <span class="house-desc">Colonial sources, the Founding, the Civil War, and the Schoolhouse</span>
      </a>
    </div>
  </nav>`;
}
