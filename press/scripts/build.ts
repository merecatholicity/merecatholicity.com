// Build the press into dist/: one prerendered HTML page per route, the client bundle,
// the stylesheet, the covers, each title's link-preview card, the sitemap, the RSS feed and
// robots.txt.
//
//   node scripts/build.ts            (PRESS_URL=... to build for another origin)
//   node scripts/build.ts america    American Paperbacks, into dist-america/: the same books
//                                    (src/cut.ts), drawn wholly by its own folder, america/
//
// Deterministic: nothing here reads the clock. Dates come from content/titles.json, and
// asset names carry content hashes, so a rebuild of the same sources gives the same bytes.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transformSync } from "esbuild";
import { render } from "@lit-labs/ssr";
import { collectResultSync } from "@lit-labs/ssr/lib/render-result.js";
import { saleLink, type Catalogue, type Press, type Route, type Schedule, type Title } from "../src/types.ts";
import { cutCatalogue, type Site } from "../src/cut.ts";
import type { Look } from "../src/look.ts";
import { validateCatalogue } from "../src/validate.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VIEW = process.argv[2];
if (VIEW && VIEW !== "america") throw new Error(`no site "${VIEW}"`);
const OUT = VIEW ? `dist-${VIEW}` : "dist";
const DIST = join(ROOT, OUT);
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

// Where this site's look lives. The two share nothing here but the shape of it: a change to one
// site's pages, styles, scripts or pictures cannot reach the other (tests/js/press_split.test.ts).
const OWN = VIEW ? { src: `${VIEW}/src`, cards: `${VIEW}/cards.ts`, static: `${VIEW}/static` }
  : { src: "src", cards: "scripts/cards.ts", static: "static" };
const { artOf, headTags, jsonLd, metaOf, page, pathOf, shelves, themeOf } =
  await import(join(ROOT, OWN.src, "views.ts")) as typeof import("../src/views.ts");
const { look } = await import(join(ROOT, OWN.src, "look.ts")) as { look: Look };
const { cardMaker } = await import(join(ROOT, OWN.cards)) as typeof import("./cards.ts");

const whole: Catalogue = { press: JSON.parse(read("content/press.json")) as Press,
  titles: (JSON.parse(read("content/titles.json")) as Title[]).slice().sort((a, b) => b.listed.localeCompare(a.listed)) };

// The release schedule (content/schedule.json, written by the press's planning): only weeks,
// slugs, volume words and what is out.
try { statSync(join(ROOT, "content/schedule.json")); whole.schedule = JSON.parse(read("content/schedule.json")) as Schedule; }
catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
validateCatalogue(whole);
// A view is cut from the catalogue once the whole of it holds, and is held to the same rules.
const cat = VIEW ? cutCatalogue(whole, JSON.parse(read(`${VIEW}/site.json`)) as Site) : whole;
if (VIEW) validateCatalogue(cat);
const { press, titles } = cat;
if (process.env.PRESS_URL) press.url = process.env.PRESS_URL.replace(/\/$/, "");

/** A JPEG's width and height, from its first frame header (SOF0 to SOF15, less the markers
 *  that share the range: DHT, JPG and DAC). */
function jpegSize(buf: Buffer): [number, number] {
  for (let i = 2; i + 9 < buf.length; ) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error("no JPEG frame header");
}

/** A WebP's width and height from its RIFF VP8X, VP8, or VP8L chunk. */
function webpSize(buf: Buffer): [number, number] {
  if (buf.length < 26 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP")
    throw new Error("not a WebP file");
  for (let i = 12; i + 8 <= buf.length; ) {
    const tag = buf.toString("ascii", i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    const p = i + 8;
    if (tag === "VP8X" && p + 10 <= buf.length) {
      const w = 1 + (buf[p + 4] | (buf[p + 5] << 8) | (buf[p + 6] << 16));
      const h = 1 + (buf[p + 7] | (buf[p + 8] << 8) | (buf[p + 9] << 16));
      return [w, h];
    }
    if (tag === "VP8 " && p + 10 <= buf.length && buf[p + 3] === 0x9d && buf[p + 4] === 0x01 && buf[p + 5] === 0x2a) {
      return [buf.readUInt16LE(p + 6) & 0x3fff, buf.readUInt16LE(p + 8) & 0x3fff];
    }
    if (tag === "VP8L" && p + 5 <= buf.length && buf[p] === 0x2f) {
      const bits = buf.readUInt32LE(p + 1);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    i = p + size + (size & 1);
  }
  throw new Error("no WebP dimension chunk");
}

// Every cover in its five files (make cover), and its size scaled to the 1000-wide WebP the
// page names, so each <img> holds exactly its own place while it waits to load.
const noZoom: string[] = [];
const SPREAD_HD_MIN = 4000;
for (const t of titles) {
  for (const f of [`${t.cover}.webp`, `${t.cover}-480.webp`, `${t.cover}-360.webp`, `${t.cover}-wash.webp`, `${t.cover}.jpg`]) {
    try { statSync(join(ROOT, "content/covers", f)); }
    catch { throw new Error(`${t.slug}: missing content/covers/${f} (make cover)`); }
  }
  const [w, h] = jpegSize(readFileSync(join(ROOT, "content/covers", `${t.cover}.jpg`)));
  t.coverSize = [1000, Math.round(h * 1000 / w)];
  // The sharp renderings the viewer swaps in on zoom. REQUIRED for every picture the viewer opens
  // (owner, 2026-12-16: "our skill just handles this, for all images in the click to zoom"):
  // without one, a zoom scales the page's 1000-px image and the type goes soft. The private
  // press's tools/press_site.py writes them with every image it puts here (and --hd BOOK).
  t.coverHd = existsSync(join(ROOT, "content/covers", `${t.cover}-hd.webp`)) || undefined;
  if (!t.coverHd && !t.cover.startsWith("soon-")) noZoom.push(`${t.slug}: covers/${t.cover}-hd.webp`);

  if (t.backCover) {
    for (const f of [`${t.backCover}.webp`, `${t.backCover}-480.webp`, `${t.backCover}-360.webp`, `${t.backCover}.jpg`]) {
      try { statSync(join(ROOT, "content/covers", f)); }
      catch { throw new Error(`${t.slug}: missing content/covers/${f} (make backcover)`); }
    }
    const [bw, bh] = jpegSize(readFileSync(join(ROOT, "content/covers", `${t.backCover}.jpg`)));
    t.backCoverSize = [1000, Math.round(bh * 1000 / bw)];
    t.backCoverHd = existsSync(join(ROOT, "content/covers", `${t.backCover}-hd.webp`)) || undefined;
    if (!t.backCoverHd) noZoom.push(`${t.slug}: covers/${t.backCover}-hd.webp`);
  }

  if (t.gallery) {
    for (const g of t.gallery) {
      const file = join(ROOT, "content", g.src);
      try { statSync(file); }
      catch { throw new Error(`${t.slug}: missing content/${g.src}`); }
      const buf = readFileSync(file);
      const [gw, gh] = buf.toString("ascii", 0, 4) === "RIFF" ? webpSize(buf) : jpegSize(buf);
      g.width = gw;
      g.height = gh;
      const hd = g.src.replace(/\.(webp|jpe?g|png)$/, "-hd.webp");
      if (hd !== g.src && existsSync(join(ROOT, "content", hd))) g.hd = hd;
      if (!g.hd) noZoom.push(`${t.slug}: ${hd}`);
      // an open book's pages at the viewer's 400% of its widest box (1080 px): HD_SPREAD_DPI 350
      else if (/-spread-/.test(g.src) && webpSize(readFileSync(join(ROOT, "content", g.hd)))[0] < SPREAD_HD_MIN) {
        noZoom.push(`${t.slug}: ${g.hd} is under ${SPREAD_HD_MIN} px wide`);
      }
    }
  }
}
if (noZoom.length) {
  throw new Error(`no sharp zoom rendering for ${noZoom.length} picture(s) the viewer opens (in the private press: ` +
    `python3 -I tools/press_site.py --hd BOOK --site <worktree>):\n  ${noZoom.join("\n  ")}`);
}

// The recommendation shelves' covers, the same way (no wash: they are on no carousel). A shelf's
// address is /<slug>/, so it may not take a word the site's own pages use.
const TAKEN = new Set(["about", "contact", "privacy", "terms", "collections", "titles", "covers", "aplus", "assets", "fonts"]);
for (const shelf of press.recommended) {
  if (TAKEN.has(shelf.slug)) throw new Error(`recommended/${shelf.slug}: the site's own address`);
  for (const r of shelf.items) {
    for (const f of [`${r.cover}.webp`, `${r.cover}-480.webp`, `${r.cover}-360.webp`, `${r.cover}.jpg`]) {
      try { statSync(join(ROOT, "content/covers", f)); }
      catch { throw new Error(`${shelf.slug}/${r.slug}: missing content/covers/${f} (make placeholders)`); }
    }
    const [w, h] = jpegSize(readFileSync(join(ROOT, "content/covers", `${r.cover}.jpg`)));
    r.coverSize = [1000, Math.round(h * 1000 / w)];
  }
}

rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, "assets"), { recursive: true });

const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex").slice(0, 10);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const abs = (p: string) => new URL(p, press.url + "/").href;

// The client bundle.
// The client bundle, and the search cut from it as a chunk of its own (src/searchbox.ts imports it
// only when a reader reaches for it). esbuild names both by their bytes, like everything under assets/.
const js = await build({
  entryPoints: [join(ROOT, OWN.src, "app.ts")], bundle: true, format: "esm", minify: true, splitting: true,
  outdir: join(DIST, "assets"), entryNames: "app-[hash]", chunkNames: "chunk-[hash]",
  target: "es2022", write: false, legalComments: "none", logLevel: "warning",
  // the search's styles ride in the scripts, never in a page: the dialog's in the entry (src/searchbox.ts
  // puts them in at the first press), the rows' in the search's chunk (src/search.ts)
  define: {
    SEARCH_SHELL_CSS: JSON.stringify(transformSync(read(`${OWN.src}/search-shell.css`), { loader: "css", minify: true }).code.trim()),
    SEARCH_CSS: JSON.stringify(transformSync(read(`${OWN.src}/search.css`), { loader: "css", minify: true }).code.trim()),
  },
});
// The entry keeps the build's own name (press.yml's read-back looks for app-<hex>.js): nothing
// imports the entry, so renaming it breaks no import; the chunk keeps esbuild's.
let jsName = "";
for (const f of js.outputFiles) {
  if (/[/\\]app-[^/\\]+\.js$/.test(f.path)) {
    jsName = `assets/app-${hash(f.text)}.js`;
    writeFileSync(join(DIST, jsName), f.text);
  } else writeFileSync(f.path, f.text);
}
// The search must stay out of the first load: only the entry may be fetched by every page. The film's
// player, hls.js, is a chunk of its own too (america/src/hero.ts imports it only when the film starts): three
// files on American Paperbacks, the entry, the search and hls.js; the Lérins site has no film: two.
const want = VIEW === "america" ? 3 : 2;
if (!jsName || js.outputFiles.length !== want) throw new Error(`expected ${want} files (the entry, the search chunk${want === 3 ? " and the hls.js chunk" : ""}), got ${js.outputFiles.map(f => f.path).join(", ")}`);

// The site's faces (its look.ts), each named by its hash like everything under assets/
// (static/_headers makes those immutable). The stylesheet names one by a placeholder the build
// fills. A name set in a cut face with a character the cut lacks is refused.
// A plate's caption headline is set in it too (the image viewer, src/lightbox.ts).
const plateHeads = titles.flatMap(t => (t.gallery ?? []).flatMap(g => g.caption ? [g.caption.headline] : []));
let preloads = "", sheet = read(look.css);
for (const f of look.faces) {
  if (f.chars) {
    const has = new Set(read(f.chars));
    for (const name of [press.name, press.originals.name, ...press.recommended.map(r => r.name), ...press.collections.map(c => `${c.name} Collection`), ...plateHeads])
      for (const ch of name)
        if (!has.has(ch)) throw new Error(`"${name}": "${ch}" is not in ${f.chars} (run scripts/subset-cinzel.sh)`);
  }
  const bytes = readFileSync(join(ROOT, f.from));
  const name = `assets/${f.as}-${hash(bytes)}.woff2`;
  writeFileSync(join(DIST, name), bytes);
  cpSync(join(ROOT, f.licence), join(DIST, "assets", f.licenceAs));
  if (!sheet.includes(f.css)) throw new Error(`${look.css}: no call for ${f.css}`);
  sheet = sheet.replaceAll(f.css, `/${name}`);
  if (f.preload) preloads += `<link rel="preload" href="/${name}" as="font" type="font/woff2" crossorigin>\n`;
}

// The stylesheet is small, so it rides in each page's head, minified: a separate file would
// hold the first paint back for a round trip (Lighthouse's render-blocking request).
const css = transformSync(sheet, { loader: "css", minify: true }).code.trim();

if (VIEW) {
  // It carries its own titles' pictures and no one else's.
  const files = new Set<string>();
  for (const t of titles) {
    for (const name of [t.cover, t.backCover]) for (const end of [".webp", "-480.webp", "-360.webp", "-wash.webp", "-hd.webp", ".jpg"])
      if (name && existsSync(join(ROOT, "content/covers", name + end))) files.add(`covers/${name}${end}`);
    for (const g of t.gallery ?? []) { files.add(g.src); if (g.hd) files.add(g.hd); }
  }
  for (const f of files) cpSync(join(ROOT, "content", f), join(DIST, f));
  cpSync(join(ROOT, OWN.static), DIST, { recursive: true });
} else {
  cpSync(join(ROOT, "content/covers"), join(DIST, "covers"), { recursive: true });
  try {
    if (statSync(join(ROOT, "content/aplus")).isDirectory())
      cpSync(join(ROOT, "content/aplus"), join(DIST, "aplus"), { recursive: true });
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  cpSync(join(ROOT, "static"), DIST, { recursive: true });
}

// Each title's link-preview card (scripts/cards.ts), named by its hash: a crawler caches a
// preview by its URL, so a changed cover or title must arrive under a new one. The name rides
// the catalogue, so the head a hop rewrites names it too.
mkdirSync(join(DIST, "cards"));
// Drawing a card is most of a build's time, so each is kept in .cache/ under a hash of all it is
// drawn from (the cover, the words it sets, cards.ts itself): a rebuild draws only what changed.
const card = cardMaker(ROOT, press);
const CACHE = join(ROOT, ".cache/cards");
mkdirSync(CACHE, { recursive: true });
const cardsSource = readFileSync(join(ROOT, OWN.cards));
for (const t of titles) {
  const coverJpg = readFileSync(join(ROOT, "content/covers", `${t.cover}.jpg`));
  const key = hash(Buffer.concat([cardsSource, coverJpg, Buffer.from(JSON.stringify(
    [press.name, t.title, t.subtitle, t.author, saleLink(t), t.coverSize]))]));
  const cached = join(CACHE, `${key}.jpg`);
  let jpg: Buffer;
  try { jpg = readFileSync(cached); }
  catch { jpg = await card(t, coverJpg); writeFileSync(cached, jpg); }
  t.card = `/cards/${t.slug}-${hash(jpg)}.jpg`;
  writeFileSync(join(DIST, t.card), jpg);
}

// The catalogue the client hops with: a file of its own, named by its bytes, so the browser keeps
// it for good and no page's HTML carries it (it was four fifths of every page).
const data = JSON.stringify(cat);
const dataName = `assets/catalogue-${hash(data)}.json`;
writeFileSync(join(DIST, dataName), data);

function document(route: Route): string {
  const meta = metaOf(route, cat);
  const body = collectResultSync(render(page(route, cat)));
  // a shelf's page is served in its colours (if themed) and with its lead painting (src/theme.ts)
  const theme = themeOf(route);
  const art = artOf(route);
  return `<!doctype html>
<html lang="en"${theme ? ` data-theme="${theme}"` : ""}${art ? ` data-art="${art}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(meta.title)}</title>
<link rel="canonical" href="${abs(meta.path)}">
<meta name="theme-color" content="${look.themeColor}">
${look.head ? `<script>${look.head}</script>\n` : ""}${headTags(meta, cat).map(([a, k, v]) => `<meta ${a}="${k}" content="${esc(v)}">`).join("\n")}
<script type="application/ld+json">${JSON.stringify(jsonLd(route, cat)).replace(/</g, "\\u003c")}</script>
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${preloads}<link rel="alternate" type="application/rss+xml" title="${esc(press.name)}" href="/rss.xml">
<style>${css}</style>
<script type="module" src="/${jsName}"></script>
</head>
<body>
<div id="app" data-catalogue="/${dataName}">${body}</div>
</body>
</html>
`;
}

const routes: Route[] = [{ kind: "home" }, { kind: "about" }, { kind: "contact" }, { kind: "privacy" }, { kind: "terms" },
  ...(cat.schedule ? [{ kind: "schedule" as const }] : []),
  ...(look.onePage ? [] : shelves(cat).map(collection => ({ kind: "collection" as const, collection }))),
  ...press.recommended.flatMap(shelf => [{ kind: "recs" as const, shelf },
    ...shelf.items.map(item => ({ kind: "rec" as const, shelf, item }))]),
  ...titles.map(title => ({ kind: "title" as const, title }))];
for (const route of routes) {
  const dir = join(DIST, pathOf(route));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), document(route));
}
writeFileSync(join(DIST, "404.html"), document({ kind: "missing" }));

// Every id on a page is its own: a shared link names a head by its id (views.ts collectionId,
// partId, contentsIds), and two alike would land a reader on the wrong one in silence. A shelf is
// checked drawn whole, as the reader who scrolls to its end has it.
for (const route of routes) {
  const ids = [...collectResultSync(render(page(route, cat, Infinity))).matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) throw new Error(`${pathOf(route)}: the id "${twice[0]}" stands twice`);
}

// Every volume in a multi-volume set must render #complete-set with links to all siblings.
const setGroups = new Map<string, Title[]>();
for (const t of titles) {
  if (!t.set) continue;
  const list = setGroups.get(t.set.slug) ?? [];
  list.push(t);
  setGroups.set(t.set.slug, list);
}
for (const t of titles) {
  if (!t.set) continue;
  const html = readFileSync(join(DIST, pathOf({ kind: "title", title: t }), "index.html"), "utf8");
  if (!html.includes('id="complete-set"'))
    throw new Error(`${t.slug}: rendered title page is missing id="complete-set"`);
  for (const v of setGroups.get(t.set.slug)!) {
    if (!html.includes(`href="/titles/${v.slug}/"`))
      throw new Error(`${t.slug}: rendered #complete-set is missing link to sibling ${v.slug}`);
  }
}

// Every prepared or released single-volume title on the schedule must render the "Look inside" stripe.
if (cat.schedule) {
  const readySlugs = new Set<string>();
  for (const w of cat.schedule.weeks) {
    for (const it of [...w.hardcover, ...w.paper]) {
      if ((it.prepared || it.out) && !it.volume) readySlugs.add(it.slug);
    }
  }
  for (const slug of readySlugs) {
    const t = titles.find(x => x.slug === slug);
    if (!t) continue;
    const html = readFileSync(join(DIST, pathOf({ kind: "title", title: t }), "index.html"), "utf8");
    if (!html.includes('class="look-inside"'))
      throw new Error(`${t.slug}: prepared or released title page is missing the "Look inside" stripe`);
  }
}

// The sitemap: every page, with the date it last changed (a title's page changes when it goes
// on sale).
const changed = (t: Title) => t.released && t.released > t.listed ? t.released : t.listed;
const newest = titles.map(changed).sort().at(-1) ?? "2026-11-11";
const lastmod = (r: Route) => r.kind === "title" ? changed(r.title)
  : r.kind === "schedule" && cat.schedule ? cat.schedule.revised : newest;
writeFileSync(join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${routes.map(r => `  <url><loc>${abs(pathOf(r))}</loc><lastmod>${lastmod(r)}</lastmod></url>`).join("\n")}
</urlset>
`);

// The feed: one item per title ON SALE, newest release first. A coming-soon title is not in it:
// its item appears the day it goes on sale, so a subscriber is told when a book can be bought.
// The guid names that event (#available), not the page, so a reader that saw the page under the
// earlier feed, which carried every title, still shows the release as new.
const onSale = titles.filter(t => saleLink(t) && t.released)
  .sort((a, b) => b.released!.localeCompare(a.released!) || (a.collection?.no ?? 0) - (b.collection?.no ?? 0));
const rfc822 = (iso: string) => new Date(`${iso}T12:00:00Z`).toUTCString().replace("GMT", "+0000");
const item = (t: Title) => {
  const link = abs(`/titles/${t.slug}/`);
  const jpg = join(ROOT, "content/covers", `${t.cover}.jpg`);
  const full = t.subtitle ? `${t.title}: ${t.subtitle}` : t.title;
  return `  <item>
    <title>${esc(full)}</title>
    <link>${link}</link>
    <guid isPermaLink="false">${link}#available</guid>
    <pubDate>${rfc822(t.released!)}</pubDate>
    <dc:creator>${esc(t.author)}</dc:creator>
    <description>${esc(metaOf({ kind: "title", title: t }, cat).description)}</description>
    <enclosure url="${abs(`/covers/${t.cover}.jpg`)}" length="${statSync(jpg).size}" type="image/jpeg"/>
  </item>`;
};
writeFileSync(join(DIST, "rss.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
<channel>
  <title>${esc(press.name)}</title>
  <link>${abs("/")}</link>
  <description>${esc(press.tagline)}</description>
  <language>en</language>
  <lastBuildDate>${rfc822(onSale[0]?.released ?? newest)}</lastBuildDate>
  <atom:link href="${abs("/rss.xml")}" rel="self" type="application/rss+xml"/>
${onSale.map(item).join("\n")}
</channel>
</rss>
`);

writeFileSync(join(DIST, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${abs("/sitemap.xml")}\n`);

const count = (d: string): number => readdirSync(d).reduce((n, f) =>
  n + (statSync(join(d, f)).isDirectory() ? count(join(d, f)) : 1), 0);
console.log(`built ${OUT}/: ${routes.length} pages, ${titles.length} titles, ${count(DIST)} files (${press.url})`);
