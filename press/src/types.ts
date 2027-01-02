// The catalogue's data, as content/press.json and content/titles.json hold it.
// The build embeds both in every page, so the browser never fetches them.

export interface Press {
  name: string;
  tagline: string;
  /** Optional one-line company vision placed under the hero artwork on the home page. */
  lead?: string;
  /** Optional short home-page statement placed below the hero artwork and above Featured Editions. */
  pitch?: string[];
  /** The Scripture that closes the statement (Lérins Press, the owner's words, 2027-01-02). */
  verse?: { words: string; source: string };
  url: string;
  parent: { name: string; url: string };
  motto: { latin: string; english: string; source: string };
  about: string[];
  /** What closes the About page (Lérins Press, the owner's words, 2027-01-02): Baxter's sentence, the book it
   *  leads to, by slug, and the sites to see next. */
  aboutEnd?: { quote: string; source: string; title: string; seeAlso: { sites: string[]; what: string }[] };
  /** The press's own accounts (none yet): the footer's links and the JSON-LD sameAs. */
  social: { name: string; url: string }[];
  /** The titles the home page's carousel shows, in order, by slug. */
  featured: string[];
  /** Holds the carousel to `featured` exactly: a release no longer puts its book at the head (owner, 2027-01-02). */
  featuredLocked?: boolean;
  /** The Featured view, the home page's shelves (owner, 2026-12-16): the titles it shows, by slug. The press's
   *  forecast's top third (the titles that make about 80% of its sales) plus each shelf's best where the top third
   *  has none, so every collection is shown; each shelf then offers its own page for the rest. Absent, it shows all. */
  home?: string[];
  /** Titles a storefront keeps (their own pages, their set's volume list, search) but leaves off its shelves, by slug:
   *  Old World Library shelves The Natural Law Reader Vols. 1 and 2 only, while Vols. 1 and 2 still list Vols. 3 and 4. */
  unlisted?: string[];
  /** Originals, the last shelf: every title in no collection (the press's own books).
   *  Shaped as a collection so the filter and its page treat it as one, but it has no numbers
   *  and no series line. */
  originals: Collection;
  /** The recommendation shelves (Catechisms): other publishers' books the press
   *  recommends, bought on Amazon through its affiliate links. Each its own page (/<slug>/), a
   *  pill after Originals in this order, and under All after Originals, once the press's own
   *  books are all drawn (owner, 2026-11-28). */
  recommended: Recommendations[];
  /** The Amazon Associates links' tag and thanks, one for every recommendation shelf. */
  affiliate: Affiliate;
  /** The press's collections, in shelf order: a title joins one by its slug. */
  collections: Collection[];
}

/** A named group of books inside the press (Lérins Newman), its parts in order. Defined once
 *  on the publishing side (its collection.yml) and copied here. */
export interface Collection {
  slug: string;
  name: string;
  /** The filter's label: the name less "Lérins". */
  short: string;
  tagline: string;
  /** Its colour on the publishing side: the placeholder cover's frame (make placeholders). */
  accent: string;
  about: string[];
  /** Its parts in order. A collection without parts is one run. */
  parts: Part[];
  /** The books that open its shelf on the home page, in this order, by slug (each in `home` too); the
   *  rest follow by part and number. Its own page keeps the numbers' order. */
  homeFirst?: string[];
}

/** A run of a collection's books under its own head (Lérins America's Colonies). A part may
 *  carry its own line (`tagline`, set in italic under its name on the shelf) and its own words
 *  (`about`, paragraphs shown on the part's title pages, under the cover, and never on a shelf);
 *  a part without them is its name alone. */
export interface Part {
  slug: string;
  name: string;
  tagline?: string;
  about?: string[];
}

/** The Amazon Associates program, as the recommendation shelves use it. */
export interface Affiliate {
  /** The tracking ID, set on every Amazon link (views.ts `affiliate`), whatever tag it carried. */
  tag: string;
  /** The thanks and the affiliate disclosure, shown on each shelf and beside every Amazon link
   *  (words between ** are set in bold). */
  thanks: string[];
}

/** A page of other publishers' books the press recommends (Catechisms): a shelf of
 *  cards, each opening its own page (/<slug>/<item>/). */
export interface Recommendations {
  /** The page's address, /<slug>/: never a word the site's own pages use. */
  slug: string;
  name: string;
  /** The filter's label. */
  short: string;
  tagline: string;
  about: string[];
  items: Recommended[];
}

/** One recommended book: its Amazon pages (affiliate links), its cover under covers/ (make
 *  cover: WebP at 1000, 480 and 360 and an 800-wide .jpg), and the press's own words on it. */
export interface Recommended {
  slug: string;
  title: string;
  subtitle?: string;
  publisher: string;
  /** The binding and the publisher's number, where an edition comes in several. */
  binding?: string;
  cover: string;
  /** Its Amazon pages (affiliate links), one per format (Leatherbound, Bonded leather, Hardcover),
   *  in the order the buttons stand: green, then blue. The card names every format, so a reader
   *  sees what each listing is before opening it. */
  buy: { format: string; url: string }[];
  lead: string[];
  description: string[];
  /** The cover's size at 1000 wide, read from its .jpg by the build: never written in press.json. */
  coverSize?: [number, number];
}

/** A title's membership in a multi-volume work or series, linking every volume's listing and cover. */
export interface VolumeSetRef {
  slug: string;
  name: string;
  no: number;
  volume: string;
  note: string;
}

export interface Title {
  slug: string;
  title: string;
  subtitle?: string;
  /** Empty for a work with no one author (the Didache, a confession). */
  author: string;
  format: string;
  /** Editorial tier label ("Annotated Study Edition" for flagship study editions, "Annotated Edition"
   *  for standard reading editions). When omitted, `isStudyEdition` classifies built and planned tiers. */
  editionLabel?: "Annotated Study Edition" | "Annotated Edition";
  /** A workbook, ruled to write in (the journaling editions): its paperback button reads "Buy
   *  Workbook". */
  workbook?: true;
  /** Deferred without a scheduled release date: shows "TBD" instead of "Coming soon" (owner, 2026-12-21). */
  tbd?: true;
  /** ISO date the title joined the catalogue: the RSS item's date and the sitemap's lastmod. */
  listed: string;
  /** ISO date it went on sale, set with its first Amazon link (`saleLink`): the RSS item's date. The feed carries only the
   *  titles on sale, so a subscriber hears of a book the week it can be bought, not when it is
   *  announced as coming soon. */
  released?: string;
  /** The paperback's Amazon page, where there is one. A title with no Amazon page of any format
   *  is not out yet: it shows "Coming soon". */
  amazon?: string;
  /** The hardcover's Amazon page, where there is one. */
  hardcover?: string;
  /** The Kindle edition's Amazon page, where there is one. */
  kindle?: string;
  /** Basename under covers/: an .avif for the page and a .jpg for feeds and link previews. */
  cover: string;
  /** Basename under covers/ for the trimmed back cover (e.g. "newman-oxford-sermons-back"). */
  backCover?: string;
  /** Who the front's picture is after, when its licence asks for credit (CC BY): shown under the
   *  cover on the title's own page. `source` is the picture's page, `licenceUrl` its licence. */
  coverCredit?: { by: string; source: string; licence: string; licenceUrl: string };
  /** A+ / interior showcase plates under content/aplus/<slug>/, shown below the description. An
   *  A+ plate carries its module's words as `caption` (owner, 2026-12-16; written by library-private's
   *  press_site.py --captions from the book's aplus.json): the image viewer shows them with it. */
  gallery?: { src: string; alt: string; caption?: PlateCaption; width?: number; height?: number; hd?: string }[];
  /** The short blurb: the card and the head of the title's page. Empty until it is written: the
   *  page then shows the collection's own words. */
  lead: string[];
  /** The description in the form of its Amazon listing (owner, 2026-11-28): short paragraphs, under
   *  `points`. A title's work may be set in <i>, the only markup allowed (`prose` draws it). A book
   *  not yet finished carries a preliminary in the same form, replaced by its listing's own words
   *  when the book is done, so the site and Amazon say the same thing. */
  description: string[];
  /** What the Editors add, a line each, drawn as a list above the description: the bullet summary
   *  KDP asks to open a public-domain book's description with (80 characters a point). */
  points?: string[];
  /** The table of contents, shown under the description: groups in the book's order, each with
   *  its part's heading where the book has one. No page numbers. */
  contents?: { part?: string; items: string[] }[];
  /** Selected Works Cited in finished editions, grouped by section heading (populated from the
   *  book's works-cited.md; entries may use <i>…</i> for italicized titles via `prose`). Shown in a
   *  collapsible block between the gallery/description and the table of contents when present. */
  authorities?: { field: string; scholars: string[] }[];
  /** Its place in a collection: the collection's slug, its number there, and its part. A book
   *  with no number (Lérins Hidden Books' The Deuterocanonical Books, owner 2026-12-13: never
   *  "No. 0") shows no "No." anywhere and stands first on its shelf. */
  collection?: { slug: string; no?: number; part: string };
  /** The other parts it is also shelved in, by collection and part slug: one book, one page, one
   *  cover and one number (its own collection's), drawn in each of those parts as well as its own,
   *  never twice in one. */
  alsoIn?: { collection: string; part: string }[];
  /** Its place in a multi-volume work or reader set, linking every volume's listing and cover. */
  set?: VolumeSetRef;
  /** The link-preview card's path (1200x630, scripts/cards.ts). The build fills it: never
   *  written in titles.json. */
  card?: string;
  /** The cover's size in pixels at 1000 wide, read from its .jpg by the build: never written in
   *  titles.json. Every cover is a 6x9 front, but their bleeds differ by a few pixels. */
  coverSize?: [number, number];
  /** The back cover's size in pixels at 1000 wide, computed by scripts/build.ts: never written in titles.json. */
  backCoverSize?: [number, number];
  /** Set by scripts/build.ts when covers/<cover>-hd.webp (and <backCover>-hd.webp) exist: the
   *  sharp renderings the image viewer swaps in once the reader zooms. Never written in titles.json;
   *  a gallery plate's own `hd` (its `<stem>-hd.webp`) is found the same way. */
  coverHd?: boolean;
  backCoverHd?: boolean;
}

/** One title's slot in a week of the release schedule (content/schedule.json, written by the
 *  press's planning and nothing else): the title's slug, a volume's own words ("Volume 1",
 *  "Morning") when the title is a set, and `out` once that format is on sale. */
/** A title in a lane: `out` once that format is on sale, `prepared` while it is built and ready to
 *  upload but not yet out (the page's grey "✓ Prepared", owner 2026-12-16), `awaiting` beside `out`
 *  while Amazon has the released book in review and its link is still to come (owner, 2026-12-28). */
export interface ScheduleItem { slug: string; volume?: string; out?: boolean; prepared?: boolean; awaiting?: boolean }

/** A week of the schedule, from its Monday: the hardcover lane and the paper lane (a paperback
 *  and its Kindle edition, released together). */
export interface ScheduleWeek { week: string; hardcover: ScheduleItem[]; paper: ScheduleItem[] }

/** The public release schedule (/schedule/): every week from the first release, each an
 *  estimate. `revised` is the day its weeks last changed. */
export interface Schedule {
  revised: string;
  weeks: ScheduleWeek[];
  /** The Monday from which the dates are looser (the press's planning sets it): the page draws a
   *  dashed rule there and says so. */
  fuzzyFrom?: string;
}

export interface Catalogue {
  press: Press;
  titles: Title[];
  /** The release schedule, when content/schedule.json is there. */
  schedule?: Schedule;
  /** Title text for scheduled books outside a sister storefront's own cut, so all three sites
   *  render the one shared schedule.json without duplicating data. */
  scheduleTitles?: Record<string, string>;
}

export type Route =
  | { kind: "home" }
  | { kind: "about" }
  | { kind: "contact" }
  | { kind: "schedule" }
  | { kind: "collection"; collection: Collection }
  | { kind: "recs"; shelf: Recommendations }
  | { kind: "rec"; shelf: Recommendations; item: Recommended }
  | { kind: "title"; title: Title }
  | { kind: "missing" };

/** A title is ON SALE when any of its formats has an Amazon page: the paperback's, else the
 *  hardcover's, else the Kindle edition's (owner, 2026-11-30: the Newmans go out as hardcovers
 *  first, their paperbacks later). This link, with `released`, is what puts a title in the feed,
 *  the carousel's "Now available" and a shelf card's pill. */
export const saleLink = (t: Pick<Title, "amazon" | "hardcover" | "kindle">): string | undefined =>
  t.amazon || t.hardcover || t.kindle || undefined;

/** An interior spread image under content/aplus/ (render_spreads.py always names it "-spread-"):
 *  drives the "Look inside" ribbon, the "Inside the book" slide label, and the 4000 px HD zoom check. */
export const isSpreadSrc = (src: string): boolean => /-spread-/.test(src);

const STUDY_COLLECTIONS = new Set([
  "old-world-library",
  "lerins-hidden-books",
  "lerins-fathers",
  "lerins-natural-law",
]);
const STUDY_AMERICA_PARTS = new Set(["destiny", "philosophers", "founding"]);
const NON_STUDY_REFORMATION = new Set([
  "grace-abounding-to-the-chief-of-sinners",
  "the-pilgrims-progress",
  "morning-and-evening",
  "all-of-grace-around-the-wicket-gate",
]);
const STUDY_CLASSICS = new Set([
  "hamlet-othello-king-lear-macbeth",
  "romeo-and-juliet-julius-caesar-the-merchant-of-venice",
  "a-midsummer-nights-dream-twelfth-night-much-ado-about-nothing-the-tempest",
  "the-iliad",
  "the-odyssey",
  "the-republic",
  "meditations",
  "the-divine-comedy",
]);

/** Whether a title is a flagship Annotated Study Edition (built or planned) across all three
 *  storefronts. An explicit `editionLabel` wins; otherwise collection, part, and upgrade-queue
 *  rules decide so every current and planned study edition carries the badge. */
export function isStudyEdition(t: Pick<Title, "slug" | "collection" | "editionLabel">): boolean {
  if (t.editionLabel) return t.editionLabel === "Annotated Study Edition";
  const col = t.collection?.slug;
  if (!col) return false;
  if (STUDY_COLLECTIONS.has(col)) return true;
  if (col === "lerins-america") return STUDY_AMERICA_PARTS.has(t.collection!.part);
  if (col === "lerins-reformation") return !NON_STUDY_REFORMATION.has(t.slug);
  if (col === "lerins-classics") return STUDY_CLASSICS.has(t.slug);
  return false;
}

/** The words of an A+ plate: the module's headline (set in the wordmark's Cinzel, so the build holds
 *  it to content/fonts/cinzel-chars.txt), its second headline, and its body. */
export interface PlateCaption {
  headline: string;
  headline2?: string;
  body: string;
}
