// American Paperbacks' catalogue: the press's own books (content/titles.json), only those of the
// collections america/site.json names, under that file's words. The books' data is all the two sites
// share. Its pages, styles, scripts, pictures and words are its own, under america/.
// Pure, and never in the browser: scripts/build.ts cuts, and the browser gets the cut catalogue.
import type { Catalogue, Collection, Press } from "./types.ts";

/** That site's folder in dist/ (scripts/mount.ts), where src/worker.ts finds that host's pages:
 *  an address of neither site. */
export const MOUNT = "/_america";
export const MOUNT_OLDWORLD = "/_oldworld";

/** A second site's own words, whole: what press.json is to the press. */
export interface Site extends Omit<Press, "collections" | "recommended" | "affiliate" | "home"> {
  /** The collections it keeps, in its own shelf order, under its own names. A collection's parts are
   *  how its books are arranged, so they come with the books. */
  collections: Omit<Collection, "parts">[];
  /** Its carousel until its own books are on sale: each release joins press.json's `featured`, and
   *  from there stands ahead of these (unless `featuredLocked` holds the carousel strictly to this list). */
  featured: string[];
  featuredLocked?: boolean;
}

export function cutCatalogue(cat: Catalogue, site: Site): Catalogue {
  const collections = site.collections.map(own => {
    const c = cat.press.collections.find(x => x.slug === own.slug);
    if (!c) throw new Error(`site: no collection "${own.slug}"`);
    return { ...own, parts: c.parts };
  });
  const kept = new Set(collections.map(c => c.slug));
  const titles = cat.titles
    .filter(t => (t.collection && kept.has(t.collection.slug)) || (t.alsoIn?.some(a => kept.has(a.collection)) ?? false))
    .map(t => {
      const { alsoIn, ...rest } = t;
      const also = alsoIn?.filter(a => kept.has(a.collection));
      return also?.length ? { ...rest, alsoIn: also } : rest;
    });
  const here = new Set(titles.map(t => t.slug));
  for (const slug of site.featured)
    if (!here.has(slug)) throw new Error(`site: featured "${slug}" is no title of its collections`);
  // Share the one release schedule across all three storefronts without duplicating schedule.json:
  // carry only the title strings for scheduled slugs outside this storefront's cut.
  const allBySlug = new Map(cat.titles.map(t => [t.slug, t.title]));
  const scheduleTitles: Record<string, string> = {};
  if (cat.schedule) {
    for (const w of cat.schedule.weeks) {
      for (const it of [...w.hardcover, ...w.paper]) {
        if (!here.has(it.slug) && !scheduleTitles[it.slug]) {
          const name = allBySlug.get(it.slug);
          if (name) scheduleTitles[it.slug] = name;
        }
      }
    }
  }
  return {
    press: {
      ...site, collections, recommended: [], affiliate: { tag: "", thanks: [] },
      featured: site.featuredLocked
        ? [...site.featured]
        : [...new Set([...cat.press.featured.filter(s => here.has(s)), ...site.featured])],
      ...(cat.press.home ? { home: cat.press.home.filter(s => here.has(s)) } : {}),
    },
    titles,
    ...(cat.schedule ? { schedule: cat.schedule } : {}),
    ...(Object.keys(scheduleTitles).length ? { scheduleTitles } : {}),
  };
}
