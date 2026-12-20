// A second storefront cut from the one catalogue: the same titles.json and press.json, holding only
// the collections a view names (content/views/<name>.json). Every page, the filter, the carousel and
// the search draw from the catalogue they are handed, so a cut one needs no code of its own there.
// Pure, and never in the browser: scripts/build.ts cuts, and the browser gets the cut catalogue.
import type { Catalogue } from "./types.ts";

/** The America view's folder in dist/ (scripts/mount.ts), where src/worker.ts finds that host's pages:
 *  an address of neither site. */
export const MOUNT = "/_america";

export interface View {
  /** The address its canonical links, share links and link previews are written with. */
  url: string;
  /** The collections it keeps, by slug, in its own shelf order. */
  collections: string[];
  /** Its carousel until its own books are on sale: each release joins press.json's `featured`, and
   *  from there stands ahead of these. */
  featured: string[];
}

export function cutCatalogue(cat: Catalogue, view: View): Catalogue {
  const collections = view.collections.map(slug => {
    const c = cat.press.collections.find(x => x.slug === slug);
    if (!c) throw new Error(`view: no collection "${slug}"`);
    return c;
  });
  const kept = new Set(view.collections);
  const titles = cat.titles.filter(t => t.collection && kept.has(t.collection.slug)).map(t => {
    const { alsoIn, ...rest } = t;
    const also = alsoIn?.filter(a => kept.has(a.collection));
    return also?.length ? { ...rest, alsoIn: also } : rest;
  });
  const here = new Set(titles.map(t => t.slug));
  for (const slug of view.featured)
    if (!here.has(slug)) throw new Error(`view: featured "${slug}" is no title of its collections`);
  // The release schedule and the recommendation shelves are the whole press's: a cut has neither.
  return {
    press: {
      ...cat.press, url: view.url, collections, recommended: [], shortMenu: true,
      featured: [...new Set([...cat.press.featured.filter(s => here.has(s)), ...view.featured])],
      ...(cat.press.home ? { home: cat.press.home.filter(s => here.has(s)) } : {}),
    },
    titles,
  };
}
