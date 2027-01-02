// Every page of Old World Library as lit-html templates: Illuminated Folio & Forged Bronze.
import { html, nothing, type TemplateResult } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { isSpreadSrc, isStudyEdition, saleLink, type Catalogue, type Collection, type Part, type Route, type ScheduleItem, type ScheduleWeek, type Title } from "../../src/types.ts";

export const collectionOf = (t: Title, cat: Catalogue): Collection | undefined =>
  t.collection && cat.press.collections.find(c => c.slug === t.collection!.slug);

export function seriesLine(t: Title, cat: Catalogue): string | undefined {
  const c = collectionOf(t, cat);
  if (!c) return undefined;
  return t.collection!.no === undefined ? c.name : `${c.name}, No. ${t.collection!.no}`;
}

export function setOf(t: Title, cat: Catalogue): Title[] {
  if (!t.set) return [];
  const vols = cat.titles
    .filter(x => x.set?.slug === t.set!.slug)
    .sort((a, b) => a.set!.no - b.set!.no || (a.collection?.no ?? 0) - (b.collection?.no ?? 0));
  return vols.length > 1 ? vols : [];
}

export const themeOf = (_route: Route): string | undefined => undefined;
export const artOf = (_route: Route): string | undefined => undefined;

export const shelves = (cat: Catalogue): Collection[] => [...cat.press.collections,
  ...(cat.titles.some(t => !t.collection) ? [cat.press.originals] : [])];

export interface Slot { t: Title; c: Collection; part?: string }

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

const partRank = (s: Slot) => {
  const i = s.c.parts.findIndex(p => p.slug === s.part);
  return i < 0 ? s.c.parts.length : i;
};

const inCollection = (c: Collection, cat: Catalogue): Slot[] => cat.titles
  .filter(t => !cat.press.unlisted?.includes(t.slug))
  .flatMap(t => placesOf(t, cat).filter(s => s.c === c))
  .sort((a, b) => c === cat.press.originals
    ? b.t.listed.localeCompare(a.t.listed)
    : partRank(a) - partRank(b)
      || (a.t.collection?.slug === c.slug ? 0 : 1) - (b.t.collection?.slug === c.slug ? 0 : 1)
      || (a.t.collection?.slug ?? "").localeCompare(b.t.collection?.slug ?? "")
      || (a.t.collection?.no ?? 0) - (b.t.collection?.no ?? 0));

const shortSlug = (c: Collection) => c.slug.replace(/^lerins-/, "");
export const collectionId = shortSlug;
export const partId = (c: Collection, part: string) => `${shortSlug(c)}-${part}`;

export interface Section { id: string; name: string; short: string; roman: string; tagline?: string; c: Collection; partSlug: string; slots: Slot[] }

const SHORT: Record<string, string> = {
  "baptism-of-the-old-world": "Old World Reader",
  "indo-european-inheritance": "Indo-European",
  "classical-world": "Classical",
  "ancient-near-east": "Near East",
  "chivalry-and-enchantment": "Romance",
  "great-interpreters": "Interpreters",
};
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

const SPLIT = "old-world-library";

export const sections = (cat: Catalogue): Section[] => {
  const list = shelves(cat).flatMap(c => {
    const all = inCollection(c, cat);
    return c.slug !== SPLIT ? [{ id: collectionId(c), name: c.name, short: c.short, roman: "", tagline: c.tagline, c, partSlug: c.slug, slots: all }]
      : c.parts.map((p, idx) => ({
        id: partId(c, p.slug),
        name: p.name,
        short: SHORT[p.slug] ?? p.name,
        roman: ROMAN[idx] ?? String(idx + 1),
        tagline: p.tagline,
        c,
        partSlug: p.slug,
        slots: all.filter(s => s.part === p.slug),
      }));
  }).filter(x => x.slots.length);
  // Bookend the catalogue (owner, 2026-12-30): Featured opens on Beowulf + The Old World Reader,
  // and The Old World Reader closes the shelves at the foot after Lérins Hidden Books.
  const readerIdx = list.findIndex(x => x.partSlug === "baptism-of-the-old-world");
  if (readerIdx >= 0) list.push(...list.splice(readerIdx, 1));
  return list;
};

export const FIRST_SECTIONS = 2;

export const sectionsThrough = (cat: Catalogue, id: string): number =>
  sections(cat).findIndex(x => x.id === id || x.slots.some(s => s.part !== undefined && partId(x.c, s.part) === id)) + 1;

const sectionOf = (t: Title, cat: Catalogue) =>
  sections(cat).find(x => x.c.slug === t.collection?.slug && x.slots.some(s => s.t === t && s.part === t.collection!.part))
  ?? sections(cat).find(x => x.slots.some(s => s.t === t));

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

export const nav = { go(path: string, replace = false) { if (replace) location.replace(path); else location.assign(path); } };

export function pathOf(route: Route): string {
  switch (route.kind) {
    case "home": return "/";
    case "about": return "/about/";
    case "contact": return "/contact/";
    case "schedule": return "/schedule/";
    case "title": return `/titles/${route.title.slug}/`;
    default: return "/404.html";
  }
}

export function routeOf(path: string, cat: Catalogue): Route {
  const p = path.replace(/index\.html$/, "").replace(/\/?$/, "/");
  if (p === "/") return { kind: "home" };
  if (p === "/about/") return { kind: "about" };
  if (p === "/contact/") return { kind: "contact" };
  if (p === "/schedule/" && cat.schedule) return { kind: "schedule" };
  const m = /^\/titles\/([a-z0-9-]+)\/$/.exec(p);
  const title = m ? cat.titles.find(t => t.slug === m[1]) : undefined;
  return title ? { kind: "title", title } : { kind: "missing" };
}

interface Image { src: string; width: number; height: number; alt: string }

export interface Meta {
  title: string;
  description: string;
  path: string;
  image: Image;
  book?: Title;
}

const OG_IMAGE: Image = { src: "/oldworld/brand/og-lockup.jpg", width: 1200, height: 630,
  alt: "Old World Library, fifth-century BC Athenian silver owl tetradrachm emblem on obsidian" };
const cardImage = (t: Title, press: string): Image => t.card
  ? { src: t.card, width: 1200, height: 630, alt: `The cover of ${t.title} beside its title, from ${press}` }
  : { src: `/covers/${t.cover}.jpg`, width: 800, height: 1199, alt: `Cover of ${t.title}` };

export function metaOf(route: Route, cat: Catalogue): Meta {
  const { press } = cat;
  const aboutLead = plainText(press.about[0]);
  const fallbackDesc = press.tagline || press.lead || aboutLead;
  switch (route.kind) {
    case "home":
      return { title: press.tagline ? `${press.name} · ${press.tagline}` : press.name, description: aboutLead, path: "/", image: OG_IMAGE };
    case "about":
      return { title: `About · ${press.name}`, description: aboutLead, path: "/about/", image: OG_IMAGE };
    case "contact":
      return { title: `Contact · ${press.name}`, description: aboutLead, path: "/contact/", image: OG_IMAGE };
    case "schedule":
      return { title: `Release schedule · ${press.name}`,
        description: "When each new book across Lérins Press, American Paperbacks, and Old World Library is expected, week by week. Every date is an estimate.",
        path: "/schedule/", image: OG_IMAGE };
    case "title": {
      const t = route.title;
      const c = collectionOf(t, cat);
      return { title: `${t.title} · ${press.name}`,
        description: t.lead.join(" ") || (c ? `${seriesLine(t, cat)}. ${c.tagline}.` : fallbackDesc),
        path: pathOf(route), image: cardImage(t, press.name), book: t };
    }
    default:
      return { title: `No such page · ${press.name}`, description: fallbackDesc, path: "/404.html", image: OG_IMAGE };
  }
}

export const prose = (s: string): unknown[] =>
  s.split(/(<i>[^<]*<\/i>)/).filter(Boolean).map(part => {
    const m = /^<i>([^<]*)<\/i>$/.exec(part);
    return m ? html`<i>${m[1]}</i>` : part;
  });

export const plainText = (s: string) => s.replace(/<\/?i>/g, "");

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

export function jsonLd(route: Route, cat: Catalogue): object {
  const { press } = cat;
  const abs = (p: string) => new URL(p, press.url + "/").href;
  const org = {
    "@type": "Organization", "@id": abs("/#press"), name: press.name, url: abs("/"),
    logo: abs("/oldworld/brand/crest-400.webp"), ...(press.tagline ? { slogan: press.tagline } : {}),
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

const soon = (short = false) => html`<span class=${short ? "soon soon-small" : "soon"}>Coming soon</span>`;
const avail = () => html`<span class="soon soon-small avail">Available now</span>`;
const paperback = (t: Title) => html`<a class="btn btn-paper" href=${t.amazon} rel="noopener"
  target="_blank"><span>Paperback on Amazon<span class="sr"> of ${t.title}</span></span></a>`;
const hardcover = (t: Title) => html`<a class="btn btn-hard" href=${t.hardcover} rel="noopener" target="_blank"><span>Hardcover
    on Amazon<span class="sr"> of ${t.title}</span></span></a>`;
const kindle = (t: Title) => html`<a class="btn btn-kindle" href=${t.kindle} rel="noopener" target="_blank"><span>Kindle on
    Amazon<span class="sr"> edition of ${t.title}</span></span></a>`;
const buy = (t: Title) => !saleLink(t) ? soon() : html`
  ${t.amazon ? paperback(t) : nothing}
  ${t.hardcover ? hardcover(t) : nothing}
  ${t.kindle ? kindle(t) : nothing}`;
const firstBuy = (t: Title) => t.amazon ? paperback(t) : t.hardcover ? hardcover(t) : t.kindle ? kindle(t) : soon();

const CUTS: Record<string, string> = {
  "baptism-of-the-old-world": "cut-baptism",
  "indo-european-inheritance": "cut-indo-european",
  "classical-world": "cut-classical",
  "ancient-near-east": "cut-near-east",
  "chivalry-and-enchantment": "cut-chivalry",
  "great-interpreters": "cut-interpreters",
};

const cut = (x: Section) => {
  const name = CUTS[x.partSlug];
  return name ? html`<li class="cut" aria-hidden="true"><img src="/oldworld/cuts/${name}.webp" width="320" height="320" alt="" loading="lazy" decoding="async"></li>` : nothing;
};

const card = ({ t, c }: Slot) => html`<li class="card">
  <a class="card-link" href="/titles/${t.slug}/">
    ${cover(t, "(max-width: 600px) 45vw, 230px")}
    ${t.collection?.slug !== c.slug ? html`<span class="card-no card-cross">Lérins Press</span>`
      : c.slug !== SPLIT ? html`<span class="card-no card-cross">${t.collection.no !== undefined ? `${c.short}, No. ${t.collection.no}` : c.short}</span>`
      : t.collection.no !== undefined ? html`<span class="card-no">No. ${t.collection.no}</span>`
      : html`<span class="card-no card-cross">Lérins Press</span>`}
    <span class="card-title">${t.title}</span>
    ${t.subtitle ? html`<span class="card-sub">${t.subtitle}</span>` : nothing}
    ${t.author ? html`<span class="card-author">${t.author}</span>` : nothing}
  </a>
  ${saleLink(t) ? html`<p class="card-buy">${avail()}</p>` : nothing}
</li>`;
const run = (slots: Slot[], end: unknown = nothing) => html`<ul class="shelf">${slots.map(card)}${end}</ul>`;

const anchor = (id: string, name: string) => html`<a class="anchor" href="#${id}"
  aria-label="Copy link to ${name}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path
  d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg></a>`;

const studyBadge = (label = "Annotated Study Edition") => html`<a class="study-badge" href="/about/#two-editions"><span class="study-badge-mark" aria-hidden="true">◆</span><span>${label}</span><span class="study-badge-what">What is this?</span></a>`;

const section = (x: Section) => {
  const own = x.slots.filter(s => s.t.collection?.slug === x.c.slug);
  const isStudySection = own.length > 0 && own.every(s => isStudyEdition(s.t));
  return html`<section class="collection" aria-labelledby=${x.id}>
  <div class="shelf-head-wrap">
    ${isStudySection ? html`<p class="shelf-tier">${studyBadge("Annotated Study Edition Series")}</p>` : nothing}
    <div class="head-line head-line-c"><h2 class="collection-head" id=${x.id}>${x.name}</h2>${anchor(x.id, x.name)}</div>
    ${x.tagline ? html`<p class="collection-tag">${x.tagline}</p>` : nothing}
  </div>
  ${run(x.slots, cut(x))}
</section>`;
};

const searchButton = (cls: string) => html`<button class=${cls} type="button" data-search aria-label="Search books"
  aria-keyshortcuts="/ Control+K"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.6-4.6"/></svg><span
  class="search-btn-text">Search</span><kbd aria-hidden="true">/</kbd></button>`;

const modeButton = () => html`<button class="mode-btn" type="button" data-mode-switch aria-label="Switch between dark and light theme"
  ><svg class="mode-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path
  d="M12 2.5v2.3M12 19.2v2.3M2.5 12h2.3M19.2 12h2.3M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/></svg><svg
  class="mode-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2Z"/></svg></button>`;

/** Sticky Chronicle Ribbon: engraved shelf stops with a burnished bronze reading rule. */
function menu(cat: Catalogue): TemplateResult {
  const stops = [{ id: "featured", short: "Featured" }, ...sections(cat)];
  return html`<nav class="filter" id="books" aria-label="Shelves">
    <div class="chronicle"><ul class="chips">
      ${stops.map(x => html`<li><a href="#${x.id}">${x.short}</a></li>`)}
    </ul></div>
    ${searchButton("search-btn search-btn-bar")}
  </nav>`;
}

/** Illuminated shelf color tints for featured carousel cards. */
export const TINTS: Record<string, [string, string]> = {
  "beowulf-heroic-poems": ["#755e36", "#161c1a"],
  "baptism-world-before-the-cross": ["#8c5b32", "#171419"],
  "baptism-clash-of-worlds": ["#8c332d", "#1a1417"],
  "baptism-fall-and-the-keepers": ["#7c5834", "#181519"],
  "baptism-of-the-north": ["#46645a", "#131918"],
  "baptism-chivalry-magic-and-the-grail": ["#7a5c32", "#17161a"],
};
const arrow = (d: string) => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${d}></path></svg>`;

function featured(cat: Catalogue): TemplateResult {
  const items = cat.press.featured.map(s => cat.titles.find(t => t.slug === s)).filter((t): t is Title => !!t);
  if (!items.length) return html``;
  const n = items.length;
  return html`<section class="featured" id="featured" aria-roledescription="carousel" aria-labelledby="featured-head">
    <h2 class="rule-head" id="featured-head"><span>Featured editions</span></h2>
    <div class="featured-track" tabindex="0" aria-live="off">
      ${items.map((t, i) => {
        const href = `/titles/${t.slug}/`;
        const c = collectionOf(t, cat);
        const [lit, deep] = TINTS[t.slug] ?? ["#7a5c32", "#17151a"];
        return html`<article class="slide" style=${`--lit:${lit};--deep:${deep}`} aria-roledescription="slide" aria-label="${i + 1} of ${n}: ${t.title}">
          <a class="slide-cover" href=${href} tabindex="-1" aria-hidden="true">
            ${cover(t, "(max-width: 720px) 34vw, 290px", i === 0)}</a>
          <div class="slide-text">
            <p class="slide-kicker">${[t.set ? `${t.set.name} · ${t.set.volume}` : (c ? seriesLine(t, cat) : ""),
              saleLink(t) ? "Available now" : ""].filter(Boolean).join(" · ")}</p>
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
      <img class="hero-crest" src="/oldworld/brand/crest-400.webp" width="240" height="240" alt="Old World Library Athenian owl tetradrachm emblem" fetchpriority="high" decoding="async">
      <h1 class="hero-name" tabindex="-1"><span class="owl-cap">O</span>ld <span class="owl-cap">W</span>orld <span class="owl-cap">L</span>ibrary</h1>
      <span class="hero-rule" aria-hidden="true"><span></span></span>
      ${press.tagline ? html`<p class="hero-tag">${press.tagline}</p>` : nothing}
      ${press.lead ? html`<p class="hero-lead">${press.lead}</p>` : nothing}
      <figure class="hero-frieze">
        <img src="/oldworld/brand/hero-frieze.webp" width="1536" height="440" alt="Marble relief frieze from the Mausoleum at Halicarnassus" fetchpriority="high" decoding="async">
      </figure>
      ${press.pitch?.length ? html`<div class="hero-pitch">
        ${press.pitch.map(p => html`<p>${prose(p)}</p>`)}
        <p class="hero-pitch-more"><a href="/about/">About Old World Library</a></p>
      </div>` : nothing}
    </section>
    ${featured(cat)}
    ${bridgeBand()}
    ${menu(cat)}
    ${all.slice(0, shown).map(section)}
    ${shown < all.length ? html`<p class="more" aria-hidden="true"></p>` : nothing}
    <figure class="epigraph">
      <blockquote>“${press.motto.english}”</blockquote>
      <figcaption>${press.motto.source}</figcaption>
    </figure>`;
}

function copyLink(e: Event) {
  const button = e.currentTarget as HTMLButtonElement;
  const done = (word: string) => {
    button.textContent = word;
    setTimeout(() => { button.textContent = "Copy link"; }, 2000);
  };
  navigator.clipboard?.writeText(button.dataset.url ?? location.href)
    .then(() => done("Copied"), () => done("Could not copy"));
}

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

const partOf = (t: Title, cat: Catalogue) =>
  collectionOf(t, cat)?.parts.find(p => p.slug === t.collection!.part);
const partName = (t: Title, cat: Catalogue) => partOf(t, cat)?.name;

const partWords = (p: Part | undefined) => p?.about?.length ? html`<aside class="part-words"
  aria-label="About ${p.name}"><p class="part-words-name">${p.name}</p>${
  p.about.map(x => html`<p>${x}</p>`)}</aside>` : nothing;

function volumeSet(t: Title, vols: Title[]): TemplateResult | typeof nothing {
  if (vols.length < 2) return nothing;
  const many = vols.length > 5;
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

type GalleryItem = NonNullable<Title["gallery"]>[number];
const isSpread = (g: GalleryItem) => isSpreadSrc(g.src);
const plateLabel = (g: GalleryItem) => isSpread(g) ? "Inside the book" : g.caption?.headline ?? "From the publisher";

function titlePage(t: Title, cat: Catalogue): TemplateResult {
  const c = collectionOf(t, cat);
  const vols = setOf(t, cat);
  const at = sectionOf(t, cat);
  const ids = contentsIds(t);
  const plates = t.gallery ?? [];
  const slides = ["Front cover", ...(t.backCover ? ["Back cover"] : []), ...plates.map(plateLabel)];
  const firstSpread = plates.findIndex(isSpread);
  const inside = firstSpread < 0 ? -1 : firstSpread + (t.backCover ? 2 : 1);
  return html`
    <nav class="back" aria-label="Back">
      <a href="/#books">Back to all books</a>
      ${at ? html`<a href="/#${at.id}">Back to ${at.short}</a>` : nothing}
    </nav>
    <article class="book">
      <div class="book-cover">${keyed(t.slug, slides.length > 1 ? html`<div class="cover-stage">
        <div class="cover-track" tabindex="0" role="region" aria-label="Book images">
          <button type="button" class="cover-zoom cover-slide"
            data-cover-panel="front" data-cover-label="Front cover"
            data-zoom-src="/covers/${t.cover}.webp"
            data-zoom-hd=${t.coverHd ? `/covers/${t.cover}-hd.webp` : nothing}
            data-zoom-alt="Front cover of ${t.title}" data-zoom-caption="Front cover"
            aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) min(70vw, 260px), 340px", true)}</button>${t.backCover ? html`
          <button type="button" class="cover-zoom cover-slide cover-zoom-back"
            data-cover-panel="back" data-cover-label="Back cover"
            data-zoom-src="/covers/${t.backCover}.webp"
            data-zoom-hd=${t.backCoverHd ? `/covers/${t.backCover}-hd.webp` : nothing}
            data-zoom-alt="Back cover of ${t.title}" data-zoom-caption="Back cover"
            aria-label="Zoom back cover of ${t.title}">${coverPicture(t.backCover, `Back cover of ${t.title}`,
              t.backCoverSize ?? t.coverSize, "(max-width: 720px) min(70vw, 260px), 340px", false, false)}</button>` : nothing}${
          plates.map(g => html`
          <button type="button" class="cover-zoom cover-slide cover-plate"
            data-cover-panel=${isSpread(g) ? "spread" : "plate"} data-cover-label=${plateLabel(g)}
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
        data-zoom-alt="Front cover of ${t.title}" data-zoom-caption="Front cover"
        aria-label="Zoom front cover of ${t.title}">${cover(t, "(max-width: 720px) min(70vw, 260px), 340px", true)}</button><p class="cover-hint">Click cover to zoom</p>`)}${t.coverCredit ? html`
        <p class="cover-credit">Front after <a href=${t.coverCredit.source} rel="noopener" target="_blank">a photograph</a>
          by ${t.coverCredit.by}, <a href=${t.coverCredit.licenceUrl} rel="license noopener" target="_blank">${
          t.coverCredit.licence}</a>, adapted.</p>` : nothing}${partWords(partOf(t, cat))}</div>
      <div class="book-text">
        ${c ? html`<p class="book-series"><a href="/#${at?.id ?? "books"}">${seriesLine(t, cat)}</a>${
          partName(t, cat) ? html`<span> · ${partName(t, cat)}</span>` : nothing}${
          vols.length > 1 ? html`<span> · <a class="book-series-set" href="#complete-set">${t.set!.volume} of ${vols.length}</a></span>` : nothing}</p>`
          : at ? html`<p class="book-series"><a href="/#${at.id}">${at.name}</a></p>` : nothing}
        <h1 tabindex="-1">${t.title}</h1>
        ${t.subtitle ? html`<p class="book-sub">${t.subtitle}</p>` : nothing}
        ${t.author ? html`<p class="book-by">${t.author}</p>` : nothing}
        ${isStudyEdition(t) ? html`<p class="book-tier">${studyBadge()}</p>` : nothing}
        ${!t.lead.length || t.description[0]?.startsWith(t.lead[0]) ? nothing
          : html`<div class="book-lead">${t.lead.map(p => html`<p>${p}</p>`)}</div>`}
        <p class="actions">${buy(t)}</p>
        ${share(t, cat)}
        ${sisterImprint(t)}
        ${volumeSet(t, vols)}
        ${t.description.length ? html`<div class="book-desc">${t.points?.length ? html`<ul class="book-points">${
          t.points.map(p => html`<li>${prose(p)}</li>`)}</ul>` : nothing}${t.description.map(p => html`<p>${prose(p)}</p>`)}</div>`
          : nothing}
        ${t.gallery?.length ? html`<section class="book-gallery" aria-labelledby="gallery-head">
          <h2 id="gallery-head">From the publisher</h2>
          <div class="book-gallery-grid">${t.gallery.map(g => html`<button type="button" class="gallery-item"
            data-zoom-src="/${g.src}" data-zoom-hd=${g.hd ? `/${g.hd}` : nothing} data-zoom-alt=${g.alt} data-zoom-caption=${g.alt}
            data-zoom-head=${g.caption?.headline ?? nothing} data-zoom-dek=${g.caption?.headline2 ?? nothing}
            data-zoom-body=${g.caption?.body ?? nothing}><img
            src="/${g.src}" alt=${g.alt} width=${g.width ?? nothing} height=${g.height ?? nothing}
            loading="lazy" decoding="async"><span class="gallery-cap">${plateLabel(g)}</span></button>`)}</div>
        </section>` : nothing}
        ${t.authorities?.length ? html`<details class="book-authorities">
          <summary>Selected works cited</summary>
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
            <ul>${g.items.map(it => html`<li>${it}</li>`)}</ul>`)}
        </section>` : nothing}
      </div>
    </article>`;
}

/** Transparent sister-imprint notice when a Lérins Press book is cross-shelved on Old World Library. */
function sisterImprint(t: Title): TemplateResult | typeof nothing {
  const slug = t.collection?.slug;
  if (!slug || slug === "old-world-library") return nothing;
  if (slug === "lerins-hidden-books") {
    return html`<aside class="book-imprint" aria-label="Home imprint">Lérins Hidden Books is a Lérins Press collection, shelved here for Old World readers. View this edition at <a href="https://lerinspress.com/titles/${t.slug}/" rel="noopener">lerinspress.com</a>.</aside>`;
  }
  if (slug === "lerins-natural-law") {
    return html`<aside class="book-imprint" aria-label="Home imprint">Published under our parent house, Lérins Press, and cross-shelved across Old World Library and American Paperbacks. View this edition at <a href="https://lerinspress.com/titles/${t.slug}/" rel="noopener">lerinspress.com</a> or <a href="https://americanpaperbacks.com/titles/${t.slug}/" rel="noopener">americanpaperbacks.com</a>.</aside>`;
  }
  return html`<aside class="book-imprint" aria-label="Home imprint">Published under our parent house, Lérins Press, and cross-shelved here for Old World readers. View this edition at <a href="https://lerinspress.com/titles/${t.slug}/" rel="noopener">lerinspress.com</a>.</aside>`;
}

const LINK_RE = /(merecatholicity\.com|Lérins Press|American Paperbacks)/;
const LINK_URLS: Record<string, string> = {
  "merecatholicity.com": "https://merecatholicity.com/",
  "Lérins Press": "https://lerinspress.com/",
  "American Paperbacks": "https://americanpaperbacks.com/",
};
const siteLinked = (p: string) => prose(p).flatMap(part => typeof part === "string"
  ? part.split(LINK_RE).map(seg => LINK_URLS[seg]
    ? html`<a href=${LINK_URLS[seg]} rel="noopener">${seg}</a>` : seg)
  : part);

function editionsGuide(): TemplateResult {
  return html`<section class="editions" aria-labelledby="two-editions">
    <div class="ed-head">
      <h2 id="two-editions">Two kinds of editions</h2>
      <p class="ed-lead">Old World Library carries texts in two editorial tiers. Flagship Annotated Study Editions are built for philological and historical work. Annotated Editions are cross-shelved from Lérins Press for clean, direct reading. Both print named translations and editions with clear typography. The difference is the depth of apparatus printed beside the text.</p>
    </div>
    <div class="ed-grid">
      <section class="ed-card ed-card-study" aria-labelledby="tier-study">
        <p class="ed-kicker">Flagship reference tier</p>
        <h3 id="tier-study">Annotated Study Edition</h3>
        <p class="ed-sub">Built around original-language lexicons, Vulgate and Septuagint witnesses, and cited specialist scholarship.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/beowulf-heroic-poems/01-hero.webp" data-zoom-hd="/aplus/beowulf-heroic-poems/01-hero-hd.webp" data-zoom-alt="Beowulf and the Old English Heroic Poems front cover showing the Annotated Study Edition line" data-zoom-caption="Beowulf and the Old English Heroic Poems, Annotated Study Edition cover">
            <img src="/aplus/beowulf-heroic-poems/01-hero.webp" width="1464" height="906" alt="Beowulf and the Old English Heroic Poems front cover showing the Annotated Study Edition line" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/beowulf-heroic-poems/02-on-the-page.webp" data-zoom-hd="/aplus/beowulf-heroic-poems/02-on-the-page-hd.webp" data-zoom-alt="Sample page from Beowulf showing facing Old English verse, revised prose, and Bosworth-Toller lexical notes" data-zoom-caption="On the page in Beowulf: facing Old English Klaeber text, modern prose, and lexical footnotes">
            <img src="/aplus/beowulf-heroic-poems/02-on-the-page.webp" width="1464" height="906" alt="Sample page from Beowulf showing facing Old English verse, revised prose, and Bosworth-Toller lexical notes" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/beowulf-heroic-poems/">Beowulf and the Old English Heroic Poems</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Lexical notes checked against Bosworth-Toller, Klaeber, Liddell-Scott-Jones, Lewis and Short, Cleasby-Vigfusson, or Monier-Williams</li>
          <li>Biblical allusions traced to the Latin Vulgate and Greek Septuagint alongside patristic and medieval reception</li>
          <li>Historic translator notes separated from the editors' commentary, with a collapsible Selected Works Cited list</li>
          <li>Includes every core Old World Library title, Lérins Hidden Books, The Natural Law Reader, and the cross-shelved ancient, medieval, and Shakespeare study editions</li>
        </ul>
      </section>
      <section class="ed-card" aria-labelledby="tier-reading">
        <p class="ed-kicker">Reading tier</p>
        <h3 id="tier-reading">Annotated Edition</h3>
        <p class="ed-sub">A clean reading text in a classic translation with an historical introduction and concise footnotes.</p>
        <div class="ed-plates">
          <button type="button" class="ed-plate" data-zoom-src="/aplus/don-quixote/01-hero.webp" data-zoom-hd="/aplus/don-quixote/01-hero-hd.webp" data-zoom-alt="Don Quixote by Miguel de Cervantes front cover showing the Annotated Edition line" data-zoom-caption="Don Quixote, Annotated Edition cover">
            <img src="/aplus/don-quixote/01-hero.webp" width="1464" height="906" alt="Don Quixote by Miguel de Cervantes front cover showing the Annotated Edition line" loading="lazy" decoding="async">
          </button>
          <button type="button" class="ed-plate" data-zoom-src="/aplus/don-quixote/03-on-the-page.webp" data-zoom-hd="/aplus/don-quixote/03-on-the-page-hd.webp" data-zoom-alt="Sample page from Don Quixote showing John Ormsby's translation and concise editors' notes on Castilian customs" data-zoom-caption="On the page in Don Quixote: John Ormsby's translation with concise notes on Spanish arms, customs, and feasts">
            <img src="/aplus/don-quixote/03-on-the-page.webp" width="1464" height="906" alt="Sample page from Don Quixote showing John Ormsby's translation and concise editors' notes on Castilian customs" loading="lazy" decoding="async">
          </button>
        </div>
        <p class="ed-example"><a href="/titles/don-quixote/">Don Quixote</a> · click either plate to zoom</p>
        <ul class="ed-list">
          <li>Complete work in a named classic translation, preserving the translator's own footnotes where present</li>
          <li>Concise historical introduction placing the author, period, and translation</li>
          <li>Short editors' footnotes clarifying foreign terms, historical customs, and references without crowding the page</li>
          <li>Includes cross-shelved Lérins Press reading editions such as Don Quixote, Newman, and Chesterton</li>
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
          <p>Study editions include a Selected Works Cited list on this site and in the back of the book naming the lexicons and modern scholarship cited. Reading editions carry a shorter description with no scholarly bibliography.</p>
        </div>
        <div class="ed-cue">
          <h4>In the sample pages</h4>
          <p>Open Look Inside or the plates below the cover. Study editions show multi-layer lexical, textual, and patristic notes at the foot of the page. Reading editions show lighter, single-layer notes.</p>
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
    <p class="about-close"><a href="/#books">Browse the catalogue</a></p>`;
}

function missing(): TemplateResult {
  return html`<article class="prose">
    <h1 tabindex="-1">No such page</h1>
    <p><a href="/">Return to Old World Library</a></p>
  </article>`;
}

const contact = () => html`<article class="prose contact">
  <h1 tabindex="-1">Contact</h1>
  <p>Write to the editors about an edition or to report a correction.</p>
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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayOf = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return { y, m, d }; };
export const weekName = (iso: string) => { const { m, d } = dayOf(iso); return `${MONTHS[m - 1].slice(0, 3)} ${d}`; };
const monthName = (iso: string) => { const { y, m } = dayOf(iso); return `${MONTHS[m - 1]} ${y}`; };
const longDate = (iso: string) => { const { y, m, d } = dayOf(iso); return `${MONTHS[m - 1]} ${d}, ${y}`; };

function schedulePage(cat: Catalogue): TemplateResult {
  const s = cat.schedule!;
  const bySlug = new Map(cat.titles.map(t => [t.slug, t]));
  const lane = (items: ScheduleItem[], fmt: "hardcover" | "paper") => items.length ? html`<ul class="sched-list">
    ${items.map(it => {
      const local = bySlug.get(it.slug);
      const title = local?.title ?? cat.scheduleTitles?.[it.slug] ?? it.slug;
      const out = it.out || (!!local && !it.volume && !!(fmt === "hardcover" ? local.hardcover : (local.amazon || local.kindle)));
      const prepared = !out && !!it.prepared;
      const link = local
        ? html`<a href="/titles/${it.slug}/">${title}</a>`
        : html`<a href="https://lerinspress.com/titles/${it.slug}/" data-house-link rel="noopener">${title}</a>`;
      return html`<li class=${out ? "sched-out" : prepared ? "sched-prepared" : nothing}>${link}${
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
      when each book across Lérins Press, American Paperbacks, and Old World Library is expected, and which are out.</p>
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

export function page(route: Route, cat: Catalogue, shown = FIRST_SECTIONS): TemplateResult {
  const { press } = cat;
  const body = route.kind === "home" ? home(cat, shown)
    : route.kind === "title" ? titlePage(route.title, cat)
    : route.kind === "about" ? about(cat)
    : route.kind === "contact" ? contact()
    : route.kind === "schedule" ? schedulePage(cat)
    : missing();
  const here = (...k: Route["kind"][]) => k.includes(route.kind) ? "page" : nothing;
  const links = () => html`
    <a href="/" aria-current=${here("home")}>Books</a>
    <a href="/about/" aria-current=${here("about")}>About</a>
    <a href="/contact/" aria-current=${here("contact")}>Contact</a>`;
  return html`
    <a class="skip" href="#main">Skip to content</a>
    <header class="masthead">
      <a class="brand" href="/">
        <img class="brand-crest" src="/oldworld/brand/crest-144.webp" width="44" height="44" alt="" decoding="async">
        <span class="brand-text">
          <span class="brand-name">${press.name}</span>
          ${press.tagline ? html`<span class="brand-tag">${press.tagline}</span>` : nothing}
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
      <img class="colophon-crest" src="/oldworld/brand/crest-144.webp" width="56" height="56" alt="" loading="lazy" decoding="async">
      <p class="colophon-name">${press.name}</p>
      <p class="colophon-parent">An imprint of <a href=${press.parent.url} data-house-link rel="noopener">${press.parent.name}</a></p>
      ${press.lead ? html`<p class="colophon-lead">${press.lead}</p>` : nothing}
      <nav class="colophon-links" aria-label="Footer">${links()}
        <a href="/schedule/" aria-current=${here("schedule")}>Release schedule</a>
        <a href="/sitemap.xml">Sitemap</a>
        <button type="button" class="colophon-search" data-search>Search</button>
        <a href="https://merecatholicity.com" rel="noopener">Mere Catholicity Project</a></nav>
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
        <p class="nl-bridge-lead">How Sophocles, Aristotle, and Cicero built a law above kings that outlived Rome, entered Aquinas, and shaped the American Founding.</p>
        <div class="nl-also">
          <p class="nl-also-label">See The Natural Law Reader also at:</p>
          <div class="nl-also-list">
            <a class="nl-mention" href="https://lerinspress.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="lerins" data-preview-img="/oldworld/brand/preview-lerins.webp" data-preview-bg="#0f1113" data-preview-name="Lérins Press" data-preview-handle="LerinsPress.com" data-preview-tag="The publishing arm of Mere Catholicity" rel="noopener">LerinsPress.com</a>
            <a class="nl-mention" href="https://americanpaperbacks.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="america" data-preview-img="/oldworld/brand/preview-america.webp" data-preview-bg="#ffffff" data-preview-name="American Paperbacks" data-preview-handle="AmericanPaperbacks.com" data-preview-tag="From Jamestown to the Moon" rel="noopener">AmericanPaperbacks.com</a>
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
      <p class="nl-slip-copy">How Sophocles, Aristotle, and Cicero built a law above kings that shaped Christendom and the American Founding.</p>
      <div class="nl-slip-mentions">
        <p class="nl-also-label">See The Natural Law Reader also at:</p>
        <div class="nl-mention-stack">
          <a class="nl-mention" href="https://lerinspress.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="lerins" data-preview-img="/oldworld/brand/preview-lerins.webp" data-preview-bg="#0f1113" data-preview-name="Lérins Press" data-preview-handle="LerinsPress.com" data-preview-tag="The publishing arm of Mere Catholicity" rel="noopener">LerinsPress.com</a>
          <a class="nl-mention" href="https://americanpaperbacks.com/titles/natural-law-ancient-foundations/" data-house-link data-preview-site="america" data-preview-img="/oldworld/brand/preview-america.webp" data-preview-bg="#ffffff" data-preview-name="American Paperbacks" data-preview-handle="AmericanPaperbacks.com" data-preview-tag="From Jamestown to the Moon" rel="noopener">AmericanPaperbacks.com</a>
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
      <span class="house-item is-here" aria-current="true">
        <span class="house-name">Old World Library</span>
        <span class="house-desc">Antiquity, myth, empire, and the making of Christendom</span>
      </span>
      <a class="house-item" href="https://americanpaperbacks.com/" data-house-link rel="noopener">
        <span class="house-name">American Paperbacks ↗</span>
        <span class="house-desc">Colonial sources, the Founding, the Civil War, and the Schoolhouse</span>
      </a>
    </div>
  </nav>`;
}
