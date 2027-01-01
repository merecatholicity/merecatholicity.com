// Every page of the press as lit-html templates. The build renders them to HTML on the
// server (@lit-labs/ssr), and the browser renders the same templates when it navigates,
// so the first paint and every later one come from one source.
import { html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { PHONE } from "./phone.ts";
import { isSpreadSrc, isStudyEdition, saleLink, type Catalogue, type Collection, type Part, type Route, type ScheduleItem, type ScheduleWeek, type Title } from "../../src/types.ts";

/** The collection a title belongs to, if any. */
export const collectionOf = (t: Title, cat: Catalogue): Collection | undefined =>
  t.collection && cat.press.collections.find(c => c.slug === t.collection!.slug);

/** A collection's series line for a title in it: "America, No. 31", or the name alone
 *  for an unnumbered book. */
export function seriesLine(t: Title, cat: Catalogue): string | undefined {
  const c = collectionOf(t, cat);
  if (!c) return undefined;
  return t.collection!.no === undefined ? c.name : `${c.name}, No. ${t.collection!.no}`;
}

/** Every volume of the multi-volume set `t` belongs to, in volume order (empty for standalone books). */
export function setOf(t: Title, cat: Catalogue): Title[] {
  if (!t.set) return [];
  const vols = cat.titles
    .filter(x => x.set?.slug === t.set!.slug)
    .sort((a, b) => a.set!.no - b.set!.no || (a.collection?.no ?? 0) - (b.collection?.no ?? 0));
  return vols.length > 1 ? vols : [];
}

/** The build asks both sites for a page's colour theme and painting (scripts/build.ts); here a shelf
 *  has neither, since the reader's own choice of dark or light dresses the whole site (src/mode.ts). */
export const themeOf = (_route: Route): string | undefined => undefined;
export const artOf = (_route: Route): string | undefined => undefined;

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

/** A collection's word in an address: its slug less "lerins-". */
const shortSlug = (c: Collection) => c.slug.replace(/^lerins-/, "");

/** A collection's id on the one page ("schoolhouse") and a part's ("america-philosophers"): what the
 *  menu jumps to and a shared link names. The build refuses a page whose ids are not all different. */
export const collectionId = shortSlug;
export const partId = (c: Collection, part: string) => `${shortSlug(c)}-${part}`;

/** One stop of the one page (owner, 2026-12-20: "one single overview page and book view if you click a
 *  book"): its id, its heading, its word in the menu, its line and its books. */
export interface Section { id: string; name: string; short: string; tagline?: string; c: Collection; slots: Slot[] }

/** The menu's word for a part: its name less its years and "in Their Own Words", which the page keeps,
 *  and three cut further so the menu stands on two lines. */
const SHORT: Record<string, string> = { founding: "The Founding", tocqueville: "Tocqueville", "civil-war-companions": "Civil War Companions" };
const shortName = (p: Part) => SHORT[p.slug] ?? p.name.replace(/ in Their Own Words$/, "").replace(/, \d{4}.*$/, "");

/** The collection whose parts stand as sections of their own. Any other is one section, its parts under it. */
const SPLIT = "lerins-america";

/** The page's sections in order: America's parts from the Colonies on, then the Schoolhouse. */
export const sections = (cat: Catalogue): Section[] => shelves(cat).flatMap(c => {
  const all = inCollection(c, cat);
  return c.slug !== SPLIT ? [{ id: collectionId(c), name: c.name, short: c.short, tagline: c.tagline, c, slots: all }]
    : c.parts.map(p => ({ id: partId(c, p.slug), name: p.name, short: shortName(p), tagline: p.tagline, c,
      slots: all.filter(s => s.part === p.slug) }));
}).filter(x => x.slots.length);

/** The home page draws this many sections at first, and one more each time the reader nears the last
 *  (app.ts watches for that), so a phone fetches the covers and the woodcuts of what it shows. Whole
 *  sections, since a section's ruled columns end in its woodcut. */
export const FIRST_SECTIONS = 2;

/** How many sections must be drawn for the place an id names to be on the page: its section, or the one
 *  its part stands in (0 for an id no section holds). */
export const sectionsThrough = (cat: Catalogue, id: string): number =>
  sections(cat).findIndex(x => x.id === id || x.slots.some(s => s.part !== undefined && partId(x.c, s.part) === id)) + 1;

/** The section a book stands in. */
const sectionOf = (t: Title, cat: Catalogue) =>
  sections(cat).find(x => x.c.slug === t.collection?.slug && x.slots.some(s => s.t === t && s.part === t.collection!.part))
  ?? sections(cat).find(x => x.slots.some(s => s.t === t));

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

/** The client's own navigation, which app.ts installs: the search calls it, so a pick hops like a link.
 *  Without the client it is a plain page load. */
export const nav = { go(path: string, replace = false) { if (replace) location.replace(path); else location.assign(path); } };

/** The path a route lives at. Every page path ends in a slash. */
export function pathOf(route: Route): string {
  switch (route.kind) {
    case "home": return "/";
    case "about": return "/about/";
    case "contact": return "/contact/";
    case "privacy": return "/privacy/";
    case "terms": return "/terms/";
    case "schedule": return "/schedule/";
    case "title": return `/titles/${route.title.slug}/`;
    // the press's kinds of page that this site has none of
    default: return "/404.html";
  }
}

export function routeOf(path: string, cat: Catalogue): Route {
  const p = path.replace(/index\.html$/, "").replace(/\/?$/, "/");
  if (p === "/") return { kind: "home" };
  if (p === "/about/") return { kind: "about" };
  if (p === "/contact/") return { kind: "contact" };
  if (p === "/privacy/") return { kind: "privacy" };
  if (p === "/terms/") return { kind: "terms" };
  if (p === "/schedule/" && cat.schedule) return { kind: "schedule" };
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

/** The lockup preview (the books' own foot: the spaced capitals and the walking figure), and each title's card, which the build makes from its
 *  cover (scripts/cards.ts). The cover itself is the fallback: portrait, so a large card crops it. */
const OG_IMAGE: Image = { src: "/american/brand/og-lockup.jpg", width: 1200, height: 630,
  alt: "American Paperbacks, with a colonial figure walking between the words, from Jamestown to the Moon" };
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
    case "privacy":
      return { title: `Privacy policy · ${press.name}`, description: press.privacy[0],
        path: "/privacy/", image: OG_IMAGE };
    case "terms":
      return { title: `Terms of use · ${press.name}`, description: press.terms[0],
        path: "/terms/", image: OG_IMAGE };
    case "schedule":
      return { title: `Release schedule · ${press.name}`,
        description: `When each new book of ${press.name} is expected, week by week: the hardcovers, and the `
          + "paperbacks with their Kindle editions. Every date is an estimate.",
        path: "/schedule/", image: OG_IMAGE };
    case "title": {
      const t = route.title;
      const c = collectionOf(t, cat);
      return { title: `${t.title} · ${press.name}`,
        description: t.lead.join(" ") || (c ? `${seriesLine(t, cat)}. ${c.tagline}.` : press.tagline),
        path: pathOf(route), image: cardImage(t, press.name), book: t };
    }
    default:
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
    logo: abs("/american/brand/eagle-480.webp"), slogan: press.tagline,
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
const soon = (short = false) => html`<span class=${short ? "soon soon-small" : "soon"}>Coming soon</span>`;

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
const buy = (t: Title) => !saleLink(t) ? soon() : html`
  ${t.amazon ? paperback(t) : nothing}
  ${t.hardcover ? hardcover(t) : nothing}
  ${t.kindle ? kindle(t) : nothing}`;

/** The one button a featured read carries: the first format out, in the order of `buy`, except
 *  that a Newman with its hardcover out carries the blue (owner, 2026-11-30: the Newmans go out as
 *  hardcovers first). */
const firstBuy = (t: Title) =>
  t.hardcover && t.collection?.slug === "lerins-newman" ? hardcover(t)
    : t.amazon ? paperback(t) : t.hardcover ? hardcover(t) : t.kindle ? kindle(t) : soon();

/** A book's card. Its number is its own collection's. The sections begin below the first screen, so a
 *  cover waits for the reader to near it, its place held. A card says "Available now" and never
 *  "Coming soon" (owner, 2026-12-16): the book's own page does. */
/** Each section's woodcut (static/american/cuts), by its part, or its collection: drawn as a mask, so it
 *  prints in whichever ink the page is in. */
const CUTS: Record<string, string> = {
  colonies: "ship", awakening: "oak", patriots: "drum", loyalists: "crown", founding: "quill",
  revival: "tent", tocqueville: "steamboat", frontier: "cabin", union: "eagle", confederacy: "horse",
  "civil-war-companions": "table", destiny: "locomotive", philosophers: "owl", "lerins-schoolhouse": "school",
};
/** The cut, last on its shelf: it takes whatever the row's last book leaves empty, as a printer filled a
 *  column (site.css `.cut`). */
const cut = (x: Section) => {
  const name = CUTS[x.slots[0].part ?? ""] ?? CUTS[x.c.slug];
  return name ? html`<li class="cut" aria-hidden="true"><span style="--cut: url(/american/cuts/${name}.webp)" data-pencil></span></li>` : nothing;
};
const card = ({ t, c }: Slot) => html`<li class="card">
  <a class="card-link" href="/titles/${t.slug}/">
    ${cover(t, "(max-width: 600px) 45vw, 230px")}
    ${t.collection?.slug === c.slug && t.collection.no !== undefined ? html`<span class="card-no">No. ${t.collection.no}</span>` : nothing}
    <span class="card-title">${t.title}</span>
    ${t.subtitle ? html`<span class="card-sub">${t.subtitle}</span>` : nothing}
    ${t.author ? html`<span class="card-author">${t.author}</span>` : nothing}
  </a>
  ${saleLink(t) ? html`<p class="card-buy">${avail()}</p>` : nothing}
</li>`;
const run = (slots: Slot[], end: unknown = nothing) => html`<ul class="shelf">${slots.map(card)}${end}</ul>`;

/** A head's copy-link control: a link to the head's own address, which src/anchors.ts turns into
 *  "copy this address" (and which, before the client runs, is a plain jump to the head). Beside
 *  the heading, not in it, so the heading's name stays its own. */
const anchor = (id: string, name: string) => html`<a class="anchor" href="#${id}"
  aria-label="Copy link to ${name}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path
  d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg></a>`;

/** A section's name as a title page sets it: the name large, its years (or the house's
 *  phrase) apart. */
const headName = (name: string) => {
  const m = /^(.*), (\d{4}.*)$/.exec(name);
  if (m) return html`${m[1]}<span class="sr">, </span><span class="years">${m[2]}</span>`;
  const own = /^(.*) (in Their Own Words)$/.exec(name);
  return own ? html`${own[1]} <span class="years own-words">${own[2]}</span>` : html`${name}`;
};

/** A section: its name, its line, its books, under their parts' names where it is a whole collection. */
const section = (x: Section) => {
  const parts = x.c.slug === SPLIT ? [] : x.c.parts.filter(p => x.slots.some(s => s.part === p.slug));
  return html`<section class="collection" aria-labelledby=${x.id}>
  <div class="head-line head-line-c"><h2 class="collection-head" id=${x.id}>${headName(x.name)}</h2>${anchor(x.id, x.name)}</div>
  ${x.tagline ? html`<p class="collection-tag">${x.tagline}</p>` : nothing}
  ${!parts.length ? run(x.slots, cut(x)) : parts.map((p, i) => {
    const id = partId(x.c, p.slug);
    return html`<div class="head-line"><h3 class="part-head" id=${id}>${p.name}</h3>${anchor(id, p.name)}</div>${
      run(x.slots.filter(s => s.part === p.slug), i === parts.length - 1 ? cut(x) : nothing)}`;
  })}
</section>`;
};

/** The search's button (src/searchbox.ts opens the search at its press): a pill with its key on a
 *  desktop, a round magnifier on a phone. Its home is the filter's bar, on every page that has one;
 *  the last chip on a desktop, beside the menu on a phone. The masthead carries it on the pages
 *  without (a book's, About), and hides it where the bar opens the page, so there are never two in sight. */
const searchButton = (cls: string) => html`<button class=${cls} type="button" data-search aria-label="Search books"
  aria-keyshortcuts="/ Control+K"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg><span
  class="search-btn-text">Search</span><kbd aria-hidden="true">/</kbd></button>`;

/** The switch between the dark look and the light one (src/mode.ts presses it): a sun while the page is
 *  dark, a moon while it is light, by the stylesheet alone, so no draw ever resets it. */
const modeButton = () => html`<button class="mode-btn" type="button" data-mode-switch aria-label="Switch between dark and light"
  ><svg class="mode-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path
  d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg><svg
  class="mode-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2Z"/></svg></button>`;

/** A stop's word on two lines at most, broken where the longer line is shortest. */
function twoLines(name: string): TemplateResult {
  const w = name.split(" ");
  let at = 0, best = name.length;
  for (let i = 1; i < w.length; i++) {
    const len = Math.max(w.slice(0, i).join(" ").length, w.slice(i).join(" ").length);
    if (len < best) { best = len; at = i; }
  }
  return at ? html`${w.slice(0, at).join(" ")} <br>${w.slice(at).join(" ")}` : html`${name}`;
}

/** The page's menu, which stays at the top of the window as the books go by: Franklin's snake of 1754, cut
 *  in pieces, a section to each. A press jumps to its books, and the pieces join behind the reader as they
 *  come down the page (src/chipspy.ts), so at the last shelf the snake is whole. */
function menu(cat: Catalogue): TemplateResult {
  const stops = [{ id: "featured", short: "Featured" }, ...sections(cat)];
  return html`<nav class="filter" id="books" aria-label="Books">
    <div class="snake"><ul class="chips">
      ${stops.map(x => html`<li><a href="#${x.id}">${twoLines(x.short)}</a></li>`)}
    </ul></div>
    ${searchButton("search-btn search-btn-bar")}
  </nav>`;
}

/** The two colours a featured book's card is lit in, picked by eye from its own cover: the one that catches
 *  the light, and a deep one its white words stand on. (A blurred cover comes out brown, whatever the book:
 *  most are a brown painting on cream.) A book without a pair takes site.css's blue. */
export const TINTS: Record<string, [string, string]> = {
  "union-generals": ["#5d82c6", "#183062"], // its Union blue
  "confederate-generals": ["#8a8d94", "#2c2e32"], // the Confederacy's grey ground
  "let-us-cross-over-the-river": ["#7f9152", "#2b391b"], // the trees over the grave
  "god-shall-enlarge-japheth": ["#b88d4f", "#2b2419"], // dawn gold over the Atlantic
  "westward-the-course-of-empire": ["#8f7b52", "#262d1e"], // Cumberland Gap pine and cliff
  "the-great-nation-of-futurity": ["#b58756", "#33221a"], // western plains ochre
  "the-march-of-the-flag": ["#8d909b", "#2a2c35"], // the dust of the moon
  "philosophers-law-is-the-master-whom-they-own": ["#7d8fb5", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-a-pattern-laid-up-in-heaven": ["#8c826d", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-to-the-unknown-god": ["#9a8762", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-thy-kingdom-come": ["#8e7b56", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-rebellion-to-tyrants-is-obedience-to-god": ["#6c7fa6", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-an-appeal-to-heaven": ["#7a8ba8", "#1b2a49"], // the Philosophers' navy ground
  "philosophers-where-no-secrecy-is-necessary": ["#788296", "#1c2438"], // the midnight navy of the lodge
  "the-founding-documents": ["#b0343a", "#541016"], // the red of its title
  "mcguffeys-primer-first-and-second-readers": ["#7d8f8a", "#2b3433"], // the Schoolhouse slate
  "common-sense-the-american-crisis": ["#5d7299", "#1f2c4d"], // the sky over the Delaware
  "the-autobiography-of-benjamin-franklin": ["#9c6b47", "#45281a"], // the brown of his portrait
  "the-elementary-spelling-book": ["#5b8cbf", "#1b3f6b"], // the blue back (owner, 2026-12-20: "the one book that should be an exception")
  "of-plymouth-plantation": ["#7d7433", "#33300f"], // the olive of the deck
  "the-federalist": ["#b4532f", "#591f10"], // the brick chimneys
  "rays-new-primary-and-intellectual-arithmetic": ["#7d8f8a", "#2b3433"], // the Schoolhouse slate
  "the-surprising-work-of-god": ["#4f929f", "#174650"], // the sky over Northampton
};
const arrow = (d: string) => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${d}></path></svg>`;

/** Featured reads: the home page's carousel, the titles press.json names, each a large cover
 *  on a card lit in its own colours, its words beside it. A row of slides that scrolls and snaps
 *  (a phone swipes it natively); src/carousel.ts adds the arrows, the dots, the slow turn and
 *  the entrance of each slide's words. */
function featured(cat: Catalogue): TemplateResult {
  const items = cat.press.featured.map(s => cat.titles.find(t => t.slug === s)).filter((t): t is Title => !!t);
  if (!items.length) return html``;
  const n = items.length;
  return html`<section class="featured" id="featured" aria-roledescription="carousel" aria-labelledby="featured-head">
    <h2 class="rule-head" id="featured-head"><span>Featured reads</span></h2>
    <div class="featured-track" tabindex="0" aria-live="off">
      ${items.map((t, i) => {
        const href = `/titles/${t.slug}/`;
        const c = collectionOf(t, cat);
        const [lit, deep] = TINTS[t.slug] ?? ["", ""];
        return html`<article class="slide" style=${lit ? `--lit:${lit};--deep:${deep}` : nothing} aria-roledescription="slide" aria-label="${i + 1} of ${n}: ${t.title}">
          <a class="slide-cover" href=${href} tabindex="-1" aria-hidden="true">
            ${cover(t, "(max-width: 720px) 34vw, 290px", i === 0)}</a>
          <div class="slide-text">
            <p class="slide-kicker">${[c ? seriesLine(t, cat) : "", saleLink(t) ? "now available" : c ? "" : cat.press.name]
              .filter(Boolean).join(", ")}</p>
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
      <button type="button" class="featured-step" data-step="-1" aria-label="Previous book">${arrow("M15 5l-7 7 7 7")}</button>
      <span class="featured-dots">${items.map((t, i) => html`<button type="button" class="featured-dot"
        data-to=${i} aria-label="Show ${t.title}" aria-current=${i === 0 ? "true" : nothing}></button>`)}</span>
      <button type="button" class="featured-step" data-step="1" aria-label="Next book">${arrow("M9 5l7 7-7 7")}</button>
    </div>
  </section>`;
}

function home(cat: Catalogue, shown: number): TemplateResult {
  const { press } = cat;
  const all = sections(cat);
  return html`
    <section class="hero">
      <div class="hero-art">
        <div class="hero-frame" aria-hidden="true">
          <picture>
            <source media="${PHONE}" sizes="(min-width: 1304px) 1240px, calc(100vw - 2 * clamp(16px, 4vw, 32px))"
              srcset="/american/brand/hero-ink-480.webp 480w, /american/brand/hero-ink-720.webp 720w, /american/brand/hero-ink-960.webp 960w, /american/brand/hero-ink-1280.webp 1280w, /american/brand/hero-ink-1920.webp 1920w">
            <img class="hero-still" src="/american/brand/hero-pencil-720.webp" width="1920" height="568" alt=""
              srcset="/american/brand/hero-pencil-480.webp 480w, /american/brand/hero-pencil-720.webp 720w, /american/brand/hero-pencil-960.webp 960w, /american/brand/hero-pencil-1280.webp 1280w, /american/brand/hero-pencil-1920.webp 1920w"
              sizes="(min-width: 1304px) 1240px, calc(100vw - 2 * clamp(16px, 4vw, 32px))" fetchpriority="high" decoding="async">
          </picture>
          <video class="hero-video" data-film-base="/american/video/hero-v3/" muted playsinline preload="none"
            disablepictureinpicture disableremoteplayback></video>
        </div>
        <h1 class="hero-name" tabindex="-1">${press.name}</h1>
        <p class="hero-tag">${press.tagline}</p>
      </div>
      ${press.lead ? html`<p class="hero-lead">${press.lead}</p>` : nothing}
    </section>
    ${featured(cat)}
    ${bridgeBand()}
    ${menu(cat)}
    ${all.slice(0, shown).map(section)}
    ${shown < all.length ? html`<p class="more" aria-hidden="true"></p>` : nothing}
    <figure class="poor-richard">
      <blockquote>If you wou’d not be forgotten<br>As soon as you are dead and rotten,<br>Either write
        things worth reading,<br>Or do things worth the writing.</blockquote>
      <figcaption>Benjamin Franklin, <cite>Poor Richard</cite>, 1738</figcaption>
    </figure>
    <div class="frieze-foot" aria-hidden="true"><div class="frieze" data-film="/american/films/frieze.mp4" data-film-w="1600" data-pencil></div></div>`;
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

/** The complete-set picker shown on every volume of a multi-volume work, linking each sibling's
 *  listing and cover. */
function volumeSet(t: Title, vols: Title[]): TemplateResult | typeof nothing {
  if (vols.length < 2) return nothing;
  const many = vols.length > 4;
  const outCount = vols.filter(v => !!saleLink(v)).length;
  return html`<section class="book-set" aria-labelledby="complete-set">
    <div class="book-set-head">
      <h2 class="book-set-title" id="complete-set">${t.set!.name}, all ${vols.length} volumes</h2>
      <p class="book-set-status">${outCount === vols.length
        ? html`<span class="book-set-avail">All ${vols.length} volumes available</span>`
        : outCount > 0 ? html`${t.set!.volume} of ${vols.length}, <span class="book-set-avail">${outCount} available now</span>`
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
                ? html` <span class="book-set-tag">This volume</span>`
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
  const at = sectionOf(t, cat);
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
      ${at ? html`<a href="/#${at.id}">Back to ${at.short}</a>` : nothing}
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
            aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) min(70vw, 260px), 340px", true)}</button>${t.backCover ? html`
          <button type="button" class="cover-zoom cover-slide cover-zoom-back"
            data-cover-panel="back"
            data-cover-label="Back cover"
            data-zoom-src="/covers/${t.backCover}.webp"
            data-zoom-hd=${t.backCoverHd ? `/covers/${t.backCover}-hd.webp` : nothing}
            data-zoom-alt="Back cover of ${t.title}"
            data-zoom-caption="Back cover"
            aria-label="Zoom back cover of ${t.title}">${coverPicture(t.backCover, `Back cover of ${t.title}`,
              t.backCoverSize ?? t.coverSize, "(max-width: 720px) min(70vw, 260px), 340px", false, false)}</button>` : nothing}${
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
        aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) min(70vw, 260px), 340px", true)}</button><p class="cover-hint">Click cover to zoom</p>`)}${t.coverCredit ? html`
        <p class="cover-credit">Front after <a href=${t.coverCredit.source} rel="noopener" target="_blank">a photograph</a>
          by ${t.coverCredit.by}, <a href=${t.coverCredit.licenceUrl} rel="license noopener" target="_blank">${
          t.coverCredit.licence}</a>, adapted.</p>` : nothing}${partWords(partOf(t, cat))}</div>
      <div class="book-text">
        ${c ? html`<p class="book-series"><a href="/#${at?.id ?? "books"}">${seriesLine(t, cat)}</a>${
          partName(t, cat) ? html`<span>${partName(t, cat)}</span>` : nothing}${
          vols.length > 1 ? html`<span><a class="book-series-set" href="#complete-set">${t.set!.volume} of ${vols.length}</a></span>` : nothing}</p>`
          : at ? html`<p class="book-series"><a href="/#${at.id}">${at.name}</a>${
            vols.length > 1 ? html`<span><a class="book-series-set" href="#complete-set">${t.set!.name}, ${t.set!.volume} of ${vols.length}</a></span>` : nothing}</p>`
          : vols.length > 1 ? html`<p class="book-series"><a class="book-series-set" href="#complete-set">${t.set!.name}, ${t.set!.volume} of ${vols.length}</a></p>` : nothing}
        <h1 tabindex="-1">${t.title}</h1>
        ${t.subtitle ? html`<p class="book-sub">${t.subtitle}</p>` : nothing}
        ${t.author ? html`<p class="book-by">${t.author}</p>` : nothing}
        ${isStudyEdition(t) ? html`<p class="book-tier"><a class="study-badge" href="/about/#two-editions"><span class="study-badge-mark" aria-hidden="true">◆</span><span>Annotated Study Edition</span><span class="study-badge-what">What is this?</span></a></p>` : nothing}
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

/** Transparent sister-imprint notice when a Lérins Press book is cross-shelved on American Paperbacks. */
function sisterImprint(t: Title): TemplateResult | typeof nothing {
  const slug = t.collection?.slug;
  if (!slug || slug === "lerins-america" || slug === "lerins-schoolhouse") return nothing;
  if (slug === "lerins-natural-law") {
    return html`<aside class="book-imprint" aria-label="Home imprint">Published under our parent house, Lérins Press, and cross-shelved across American Paperbacks and Old World Library. View this edition at <a href="https://lerinspress.com/titles/${t.slug}/" rel="noopener">lerinspress.com</a> or <a href="https://oldworldlibrary.com/titles/${t.slug}/" rel="noopener">oldworldlibrary.com</a>.</aside>`;
  }
  return html`<aside class="book-imprint" aria-label="Home imprint">Published under our parent house, Lérins Press, and cross-shelved here for American Paperbacks readers. View this edition at <a href="https://lerinspress.com/titles/${t.slug}/" rel="noopener">lerinspress.com</a>.</aside>`;
}

const LINK_RE = /(merecatholicity\.com|Lérins Press|Old World Library)/;
const LINK_URLS: Record<string, string> = {
  "merecatholicity.com": "https://merecatholicity.com/",
  "Lérins Press": "https://lerinspress.com/",
  "Old World Library": "https://oldworldlibrary.com/",
};
/** An About paragraph with italics and links to Mere Catholicity, Lérins Press, and Old World Library. */
const siteLinked = (p: string) => prose(p).flatMap(part => typeof part === "string"
  ? part.split(LINK_RE).map(seg => LINK_URLS[seg]
    ? html`<a href=${LINK_URLS[seg]} rel="noopener">${seg}</a>` : seg)
  : part);

function editionsGuide(): TemplateResult {
  return html`<section class="editions" aria-labelledby="two-editions">
    <div class="ed-head">
      <h2 id="two-editions">Two kinds of editions</h2>
      <p class="ed-lead">American Paperbacks publishes primary sources in two editorial tiers. Flagship Annotated Study Editions are built for cross-document historical research. Annotated Editions are built for direct, unobstructed reading. Both print complete texts from named period editions without modern lecturing. The difference is the depth of apparatus printed beside the text.</p>
    </div>
    <div class="ed-grid">
      <section class="ed-card ed-card-study" aria-labelledby="tier-study">
        <p class="ed-kicker">Flagship reference tier</p>
        <h3 id="tier-study">Annotated Study Edition</h3>
        <p class="ed-sub">Built around contemporaneous primary sources, period dictionaries, and cross-volume source tracking.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/god-shall-enlarge-japheth/01-hero.webp" data-zoom-hd="/aplus/god-shall-enlarge-japheth/01-hero-hd.webp" data-zoom-alt="God Shall Enlarge Japheth cover and series presentation from Manifest Destiny in Their Own Words" data-zoom-caption="God Shall Enlarge Japheth, Volume 1 of Manifest Destiny in Their Own Words">
            <img src="/aplus/god-shall-enlarge-japheth/01-hero.webp" width="1464" height="906" alt="God Shall Enlarge Japheth cover and series presentation from Manifest Destiny in Their Own Words" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/god-shall-enlarge-japheth/03-on-the-page.webp" data-zoom-hd="/aplus/god-shall-enlarge-japheth/03-on-the-page-hd.webp" data-zoom-alt="Sample page from God Shall Enlarge Japheth tracking Genesis 9:27 from patristic writers through four volumes of American history" data-zoom-caption="On the page in God Shall Enlarge Japheth: cross-volume primary source tracking from Antiquity to 1923">
            <img src="/aplus/god-shall-enlarge-japheth/03-on-the-page.webp" width="1464" height="906" alt="Sample page from God Shall Enlarge Japheth tracking Genesis 9:27 from patristic writers through four volumes of American history" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/god-shall-enlarge-japheth/">God Shall Enlarge Japheth</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Passages cross-referenced across contemporaneous speeches, sermons, pamphlets, letters, and court cases</li>
          <li>Period vocabulary checked against Noah Webster's 1828 dictionary and nineteenth-century legal dictionaries</li>
          <li>Document headnotes, source chronologies, and cross-volume threads tracing arguments across centuries</li>
          <li>Includes Manifest Destiny in Their Own Words, Philosophers of Freedom, The Founding and the Republic, and The Natural Law Reader</li>
        </ul>
      </section>
      <section class="ed-card" aria-labelledby="tier-reading">
        <p class="ed-kicker">Reading tier</p>
        <h3 id="tier-reading">Annotated Edition</h3>
        <p class="ed-sub">A clean reading text with an historical introduction and concise footnotes for people, places, and period terms.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/journals-of-lewis-and-clark/01-hero.webp" data-zoom-hd="/aplus/journals-of-lewis-and-clark/01-hero-hd.webp" data-zoom-alt="The Journals of Lewis and Clark front cover showing the Annotated Edition line" data-zoom-caption="The Journals of Lewis and Clark, Annotated Edition cover">
            <img src="/aplus/journals-of-lewis-and-clark/01-hero.webp" width="1464" height="906" alt="The Journals of Lewis and Clark front cover showing the Annotated Edition line" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/journals-of-lewis-and-clark/03-on-the-page.webp" data-zoom-hd="/aplus/journals-of-lewis-and-clark/03-on-the-page-hd.webp" data-zoom-alt="Sample page from The Journals of Lewis and Clark showing Lewis's Fort Mandan entry, Thwaites margin pagination, and concise footnotes" data-zoom-caption="On the page in The Journals of Lewis and Clark: original spelling, margin pagination, and concise historical notes">
            <img src="/aplus/journals-of-lewis-and-clark/03-on-the-page.webp" width="1464" height="906" alt="Sample page from The Journals of Lewis and Clark showing Lewis's Fort Mandan entry, Thwaites margin pagination, and concise footnotes" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/journals-of-lewis-and-clark/">The Journals of Lewis and Clark</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Complete primary texts printed whole from named historic editions with original spelling and punctuation kept</li>
          <li>Concise historical introduction setting the occasion and cast of writers</li>
          <li>Short footnotes explaining names, places, dates, and obsolete words without crowding the page</li>
          <li>Includes the Colonial and Frontier volumes, Revolutionary and Civil War pairs, and Schoolhouse books</li>
        </ul>
      </section>
    </div>
    <div class="ed-spot">
      <h3>How to tell them apart when buying</h3>
      <p class="ed-spot-lead">Amazon places (Annotated) at the end of the title on both tiers under its public-domain listing rules. Three checks on the cover and product page show immediately which tier a book belongs to.</p>
      <div class="ed-cues">
        <div class="ed-cue">
          <h4>On the front cover</h4>
          <p>New study editions print "Annotated Study Edition" on the cover below the title or subtitle. Standard reading editions print "Annotated Edition" or "Annotated".</p>
        </div>
        <div class="ed-cue">
          <h4>In the listing and back matter</h4>
          <p>Study editions describe their cross-volume apparatus, period dictionaries, and source bibliographies in the listing and back matter. Reading editions carry a shorter description with no research bibliography.</p>
        </div>
        <div class="ed-cue">
          <h4>In the sample pages</h4>
          <p>Open Look Inside or the plates below the cover. Study editions show deep multi-source commentary linking documents across volumes. Reading editions show concise, single-layer historical notes.</p>
        </div>
      </div>
    </div>
  </section>`;
}

function about(cat: Catalogue): TemplateResult {
  const { press } = cat;
  return html`
    <article class="prose">
      <h1 tabindex="-1">About ${press.name}</h1>
      ${press.about.map(p => html`<p>${siteLinked(p)}</p>`)}
      <blockquote class="motto"><p>${press.motto.english}</p><cite>${press.motto.source}</cite></blockquote>
    </article>
    ${editionsGuide()}
    <p class="about-close"><a href="/#books">See the books of ${press.name}</a></p>`;
}

function missing(): TemplateResult {
  return html`<article class="prose">
    <h1 tabindex="-1">No such page</h1>
    <p><a href="/">See all books</a></p>
    <div class="cut-kite" aria-hidden="true"><div class="cut-kite-ink" data-pencil></div></div>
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

/** The privacy policy and the terms: plain paragraphs from content/press.json. */
const plain = (title: string, paras: string[]) => html`<article class="prose legal">
  <h1 tabindex="-1">${title}</h1>
  ${paras.map(p => html`<p>${p}</p>`)}
</article>`;

/** The whole page: masthead, the route's body, footer. `shown` is how many sections the home page draws. */
export function page(route: Route, cat: Catalogue, shown = FIRST_SECTIONS): TemplateResult {
  const { press } = cat;
  const body = route.kind === "home" ? home(cat, shown)
    : route.kind === "title" ? titlePage(route.title, cat)
    : route.kind === "about" ? about(cat)
    : route.kind === "contact" ? contact()
    : route.kind === "privacy" ? plain("Privacy policy", press.privacy)
    : route.kind === "terms" ? plain("Terms of use", press.terms)
    : route.kind === "schedule" ? schedulePage(cat)
    : missing();
  const here = (...k: Route["kind"][]) => k.includes(route.kind) ? "page" : nothing;
  // The site's doors, one list for the masthead and the footer, the search at the end of both (owner, 2026-12-20).
  const links = () => html`
    <a href="/" aria-current=${here("home")}>Books</a>
    <a href="/about/" aria-current=${here("about")}>About</a>
    <a href="/contact/" aria-current=${here("contact")}>Contact</a>`;
  return html`
    <a class="skip" href="#main">Skip to content</a>
    <header class="masthead">
      <a class="brand" href="/">
        <span class="brand-text">
          <span class="brand-name-art"><span class="brand-name" data-film="/american/films/name.mp4" data-film-w="1200">${press.name}</span></span>
          <span class="brand-tag">${press.tagline}</span>
        </span>
      </a>
      <nav class="nav" aria-label="Site">${links()}
        <a href=${press.parent.url} rel="noopener">${press.parent.name}</a>
        ${searchButton("search-btn search-btn-top")}
        ${modeButton()}
      </nav>
    </header>
    <main id="main">${body}</main>
    ${bridgeSlip()}
    ${houseBar()}
    <footer class="colophon">
      <p class="colophon-art"><span class="colophon-name" data-film="/american/films/mark.mp4" data-film-w="1560" data-pencil>${press.name}</span></p>
      ${press.lead ? html`<p class="colophon-lead">${press.lead}</p>` : nothing}
      <nav class="colophon-links" aria-label="Footer">${links()}<button
        type="button" class="colophon-search" data-search>Search</button></nav>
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
        <p class="nl-bridge-kicker">Four-volume study set</p>
        <h2 class="nl-bridge-title" id="natural-law-bridge">The Natural Law Reader</h2>
        <p class="nl-bridge-lead">Where the Founders got the idea that rulers answer to a higher law, from Sophocles, Aristotle, and Aquinas to Magna Carta, Blackstone, and 1776.</p>
        <div class="nl-also">
          <p class="nl-also-label">Also available from:</p>
          <div class="nl-also-list">
            <a class="nl-mention" href="https://lerinspress.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="lerins" data-preview-img="/american/brand/preview-lerins.webp" data-preview-bg="#0f1113" data-preview-name="Lérins Press" data-preview-handle="LerinsPress.com" data-preview-tag="The publishing arm of Mere Catholicity" rel="noopener">LerinsPress.com</a>
            <a class="nl-mention" href="https://oldworldlibrary.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="oldworld" data-preview-img="/american/brand/preview-oldworld.webp" data-preview-bg="#f6f0e4" data-preview-name="Old World Library" data-preview-handle="OldWorldLibrary.com" data-preview-tag="Antiquity, myth, empire, and the making of Christendom" rel="noopener">OldWorldLibrary.com</a>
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
  return html`<aside class="nl-slip" aria-label="The Natural Law Reader at our sister imprints">
    <button type="button" class="nl-slip-close" aria-label="Dismiss notice">×</button>
    <a class="nl-slip-fan" href="/titles/natural-law-ancient-foundations/" tabindex="-1" aria-hidden="true">
      ${NL_VOLUMES.map(v => html`<img src="/covers/${v.cover}-360.webp" width="72" height="108" alt="" loading="lazy" decoding="async">`)}
    </a>
    <div class="nl-slip-body">
      <p class="nl-slip-kicker"><span>Coming soon</span><span class="nl-slip-pill">SALE</span></p>
      <p class="nl-slip-title"><a href="/titles/natural-law-ancient-foundations/">The Natural Law Reader</a></p>
      <p class="nl-slip-copy">Where the Founders got the higher law behind 1776, from Athens and Aquinas to Magna Carta and the Constitution.</p>
      <div class="nl-slip-mentions">
        <p class="nl-also-label">Also available from:</p>
        <div class="nl-mention-stack">
          <a class="nl-mention" href="https://lerinspress.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="lerins" data-preview-img="/american/brand/preview-lerins.webp" data-preview-bg="#0f1113" data-preview-name="Lérins Press" data-preview-handle="LerinsPress.com" data-preview-tag="The publishing arm of Mere Catholicity" rel="noopener">LerinsPress.com</a>
          <a class="nl-mention" href="https://oldworldlibrary.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="oldworld" data-preview-img="/american/brand/preview-oldworld.webp" data-preview-bg="#f6f0e4" data-preview-name="Old World Library" data-preview-handle="OldWorldLibrary.com" data-preview-tag="Antiquity, myth, empire, and the making of Christendom" rel="noopener">OldWorldLibrary.com</a>
        </div>
      </div>
    </div>
  </aside>`;
}

function houseBar(): TemplateResult {
  return html`<nav class="house-bar" aria-label="Sister imprints">
    <p class="house-bar-label">Part of the Lérins Press family</p>
    <div class="house-bar-grid">
      <a class="house-item" href="https://lerinspress.com/" data-house-link rel="noopener">
        <span class="house-name">Lérins Press ↗</span>
        <span class="house-desc">Church Fathers, Newman, Devotions, Catechisms, Classics</span>
      </a>
      <a class="house-item" href="https://oldworldlibrary.com/" data-house-link rel="noopener">
        <span class="house-name">Old World Library ↗</span>
        <span class="house-desc">Antiquity, myth, empire, and the making of Christendom</span>
      </a>
      <span class="house-item is-here" aria-current="true">
        <span class="house-name">American Paperbacks</span>
        <span class="house-desc">Colonial sources, the Founding, the Civil War, and the Schoolhouse</span>
      </span>
    </div>
  </nav>`;
}
