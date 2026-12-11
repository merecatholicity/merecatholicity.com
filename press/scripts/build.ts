// Build the press into dist/: one prerendered HTML page per route, the client bundle,
// the stylesheet, the covers, each title's link-preview card, the sitemap, the RSS feed and
// robots.txt.
//
//   node scripts/build.ts            (PRESS_URL=... to build for another origin)
//
// Deterministic: nothing here reads the clock. Dates come from content/titles.json, and
// asset names carry content hashes, so a rebuild of the same sources gives the same bytes.
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, transformSync } from "esbuild";
import { render } from "@lit-labs/ssr";
import { collectResultSync } from "@lit-labs/ssr/lib/render-result.js";
import { saleLink, type Catalogue, type Press, type Route, type Schedule, type Title } from "../src/types.ts";
import { cardMaker } from "./cards.ts";
import { headTags, jsonLd, metaOf, page, pathOf, shelves, themeOf } from "../src/views.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const press = JSON.parse(read("content/press.json")) as Press;
if (process.env.PRESS_URL) press.url = process.env.PRESS_URL.replace(/\/$/, "");
const titles = (JSON.parse(read("content/titles.json")) as Title[])
  .slice().sort((a, b) => b.listed.localeCompare(a.listed));
const cat: Catalogue = { press, titles };

// The release schedule (content/schedule.json, written by the press's planning): only weeks,
// slugs, volume words and what is out. Each slug must be a title here, each week a Monday in
// order, so a stale or mistyped schedule fails the build rather than drawing a blank line.
try { statSync(join(ROOT, "content/schedule.json")); cat.schedule = JSON.parse(read("content/schedule.json")) as Schedule; }
catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
if (cat.schedule) {
  const slugs = new Set(titles.map(t => t.slug));
  const top = Object.keys(cat.schedule).filter(k => !["revised", "weeks", "fuzzyFrom"].includes(k));
  if (top.length) throw new Error(`schedule: ${top.join(", ")}: only revised, weeks and fuzzyFrom are public`);
  const fuzzy = cat.schedule.fuzzyFrom;
  if (fuzzy !== undefined && !cat.schedule.weeks.some(w => w.week === fuzzy))
    throw new Error(`schedule: fuzzyFrom ${fuzzy} is no week of the schedule`);
  let prev = "";
  for (const w of cat.schedule.weeks) {
    const d = new Date(`${w.week}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(w.week) || d.getUTCDay() !== 1 || w.week <= prev)
      throw new Error(`schedule: ${w.week} is not a Monday after ${prev || "the start"}`);
    prev = w.week;
    for (const it of [...w.hardcover, ...w.paper]) {
      if (!slugs.has(it.slug)) throw new Error(`schedule: ${w.week} names ${it.slug}, which is no title`);
      const extra = Object.keys(it).filter(k => !["slug", "volume", "out"].includes(k));
      if (extra.length) throw new Error(`schedule: ${it.slug} carries ${extra.join(", ")}: only slug, volume and out are public`);
    }
  }
}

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

// Every cover in its five files (make cover), and its size scaled to the 1000-wide WebP the
// page names, so each <img> holds exactly its own place while it waits to load.
for (const t of titles) {
  for (const f of [`${t.cover}.webp`, `${t.cover}-480.webp`, `${t.cover}-360.webp`, `${t.cover}-wash.webp`, `${t.cover}.jpg`]) {
    try { statSync(join(ROOT, "content/covers", f)); }
    catch { throw new Error(`${t.slug}: missing content/covers/${f} (make cover)`); }
  }
  const [w, h] = jpegSize(readFileSync(join(ROOT, "content/covers", `${t.cover}.jpg`)));
  t.coverSize = [1000, Math.round(h * 1000 / w)];
}

// The recommendation shelves' covers, the same way (no wash: they are on no carousel). A shelf's
// address is /<slug>/, so it may not take a word the site's own pages use.
const TAKEN = new Set(["about", "contact", "privacy", "terms", "collections", "titles", "covers", "assets", "fonts"]);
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
  entryPoints: [join(ROOT, "src/app.ts")], bundle: true, format: "esm", minify: true, splitting: true,
  outdir: join(DIST, "assets"), entryNames: "app-[hash]", chunkNames: "chunk-[hash]",
  target: "es2022", write: false, legalComments: "none", logLevel: "warning",
  // the search's styles ride in the scripts, never in a page: the dialog's in the entry (src/searchbox.ts
  // puts them in at the first press), the rows' in the search's chunk (src/search.ts)
  define: {
    SEARCH_SHELL_CSS: JSON.stringify(transformSync(read("src/search-shell.css"), { loader: "css", minify: true }).code.trim()),
    SEARCH_CSS: JSON.stringify(transformSync(read("src/search.css"), { loader: "css", minify: true }).code.trim()),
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
// The search must stay out of the first load: only the entry may be fetched by every page.
if (!jsName || js.outputFiles.length !== 2) throw new Error(`expected the entry and the search chunk, got ${js.outputFiles.map(f => f.path).join(", ")}`);

// The wordmark's face, cut to the characters the press's and the shelves' names use
// (content/fonts, scripts/subset-cinzel.sh: 6.8 KB, against the whole Latin face's 15), named by
// its hash like everything under assets/ (static/_headers makes those immutable). The stylesheet
// names it by a placeholder the build fills. A name with a character the cut lacks is refused.
const FONTS = join(ROOT, "node_modules/@fontsource/cinzel");
const fontChars = new Set(read("content/fonts/cinzel-chars.txt"));
for (const name of [press.name, press.originals.name, ...press.recommended.map(r => r.name), ...press.collections.map(c => `${c.name} Collection`)])
  for (const ch of name)
    if (!fontChars.has(ch)) throw new Error(`"${name}": "${ch}" is not in content/fonts/cinzel-chars.txt (run scripts/subset-cinzel.sh)`);
const font = readFileSync(join(ROOT, "content/fonts/cinzel-500-subset.woff2"));
const fontName = `assets/cinzel-500-${hash(font)}.woff2`;
writeFileSync(join(DIST, fontName), font);
cpSync(join(FONTS, "LICENSE"), join(DIST, "assets/cinzel-OFL.txt"));
// The recommendation shelves' thanks heading's script (Pinyon Script, SIL OFL): its Latin cut alone, named by
// its hash, and fetched only by a page that sets it.
const script = readFileSync(join(ROOT, "node_modules/@fontsource/pinyon-script/files/pinyon-script-latin-400-normal.woff2"));
const scriptName = `assets/pinyon-script-400-${hash(script)}.woff2`;
writeFileSync(join(DIST, scriptName), script);
cpSync(join(ROOT, "node_modules/@fontsource/pinyon-script/LICENSE"), join(DIST, "assets/pinyon-script-OFL.txt"));

// The stylesheet is small, so it rides in each page's head, minified: a separate file would
// hold the first paint back for a round trip (Lighthouse's render-blocking request).
const css = transformSync(read("src/press.css").replaceAll("/assets/fonts/cinzel-latin-500-normal.woff2", `/${fontName}`)
  .replaceAll("/assets/fonts/pinyon-script-latin-400-normal.woff2", `/${scriptName}`),
  { loader: "css", minify: true }).code.trim();

cpSync(join(ROOT, "content/covers"), join(DIST, "covers"), { recursive: true });
cpSync(join(ROOT, "static"), DIST, { recursive: true });

// Each title's link-preview card (scripts/cards.ts), named by its hash: a crawler caches a
// preview by its URL, so a changed cover or title must arrive under a new one. The name rides
// the catalogue, so the head a hop rewrites names it too.
mkdirSync(join(DIST, "cards"));
// Drawing a card is most of a build's time, so each is kept in .cache/ under a hash of all it is
// drawn from (the cover, the words it sets, cards.ts itself): a rebuild draws only what changed.
const card = cardMaker(ROOT, press);
const CACHE = join(ROOT, ".cache/cards");
mkdirSync(CACHE, { recursive: true });
const cardsSource = readFileSync(join(ROOT, "scripts/cards.ts"));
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
  // a themed shelf's page is served in its colours and with its painting (src/theme.ts)
  const theme = themeOf(route);
  return `<!doctype html>
<html lang="en"${theme ? ` data-theme="${theme}" data-art="${theme}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(meta.title)}</title>
<link rel="canonical" href="${abs(meta.path)}">
<meta name="theme-color" content="#0f1113">
${headTags(meta, cat).map(([a, k, v]) => `<meta ${a}="${k}" content="${esc(v)}">`).join("\n")}
<script type="application/ld+json">${JSON.stringify(jsonLd(route, cat)).replace(/</g, "\\u003c")}</script>
<link rel="icon" href="/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/${fontName}" as="font" type="font/woff2" crossorigin>
<link rel="alternate" type="application/rss+xml" title="${esc(press.name)}" href="/rss.xml">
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
  ...shelves(cat).map(collection => ({ kind: "collection" as const, collection })), 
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

// A part's own line is one line (its shelf head's) and its words a list of paragraphs (its
// titles' pages, under the cover), where it has them (types.ts Part). A title's `alsoIn` names a
// collection and a part of it that exist, and never the part it already stands in: a name that
// missed would drop the book from that shelf in silence.
for (const c of press.collections)
  for (const p of c.parts) {
    if (p.tagline !== undefined && (typeof p.tagline !== "string" || !p.tagline || p.tagline.includes("\n")))
      throw new Error(`${c.slug}/${p.slug}: "tagline" is one line of words`);
    if (p.about !== undefined && (!Array.isArray(p.about) || p.about.some(x => typeof x !== "string" || !x)))
      throw new Error(`${c.slug}/${p.slug}: "about" is a list of paragraphs`);
  }
for (const t of titles)
  for (const a of t.alsoIn ?? []) {
    const c = press.collections.find(x => x.slug === a.collection);
    if (!c) throw new Error(`${t.slug}: alsoIn names no collection "${a.collection}"`);
    if (!c.parts.some(p => p.slug === a.part)) throw new Error(`${t.slug}: alsoIn names no part "${a.part}" of ${c.slug}`);
    if (t.collection?.slug === a.collection && t.collection.part === a.part)
      throw new Error(`${t.slug}: alsoIn names the part it already stands in`);
  }

// Multi-volume sets: each volume's `set` is valid, every set has 2+ volumes with consistent
// names, consecutive 1..N numbers and distinct volume labels, and unlinked volume siblings fail.
const sets = new Map<string, Title[]>();
for (const t of titles) {
  if (!t.set) continue;
  const s = t.set;
  if (!/^[a-z0-9-]+$/.test(s.slug)) throw new Error(`${t.slug}: set.slug "${s.slug}" must be lowercase kebab-case`);
  if (typeof s.name !== "string" || !s.name || s.name.includes("\n"))
    throw new Error(`${t.slug}: set.name must be one line of words`);
  if (typeof s.volume !== "string" || !s.volume || s.volume.includes("\n"))
    throw new Error(`${t.slug}: set.volume must be one line of words`);
  if (!Number.isInteger(s.no) || s.no < 1)
    throw new Error(`${t.slug}: set.no must be a positive integer`);
  if (s.note !== undefined && (typeof s.note !== "string" || !s.note.length || s.note.includes("\n")))
    throw new Error(`${t.slug}: set.note must be one line of words`);
  const list = sets.get(s.slug) ?? [];
  list.push(t);
  sets.set(s.slug, list);
}
for (const [setSlug, vols] of sets) {
  if (vols.length < 2) throw new Error(`set "${setSlug}": must contain at least 2 volumes`);
  const name = vols[0].set!.name;
  if (vols.some(v => v.set!.name !== name))
    throw new Error(`set "${setSlug}": every volume must share the exact same set.name`);
  const nos = vols.map(v => v.set!.no).sort((a, b) => a - b);
  if (nos.some((n, i) => n !== i + 1))
    throw new Error(`set "${setSlug}": set.no must be 1..${vols.length} without gaps or duplicates`);
  if (new Set(vols.map(v => v.set!.volume)).size !== vols.length)
    throw new Error(`set "${setSlug}": volume labels must be distinct`);
}
const unlinkedSets = new Map<string, Title[]>();
for (const t of titles) {
  if (t.set) continue;
  const m = /^(.+),\s*Volume\s+(?:\d+|[IVXLCDM]+)$/i.exec(t.title);
  const key = m ? m[1].trim().toLowerCase()
    : t.subtitle?.startsWith("Volume") ? t.title.trim().toLowerCase() : undefined;
  if (!key) continue;
  const list = unlinkedSets.get(key) ?? [];
  list.push(t);
  unlinkedSets.set(key, list);
}
for (const group of unlinkedSets.values()) {
  if (group.length >= 2)
    throw new Error(`${group.map(x => x.slug).join(", ")}: multi-volume titles must declare "set" so listings link the whole set`);
}

// A title on sale has an Amazon link of some format and its release date, or neither.
for (const t of titles)
  if (!saleLink(t) !== !t.released) throw new Error(`${t.slug}: an Amazon link and "released" go together`);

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
console.log(`built dist/: ${routes.length} pages, ${titles.length} titles, ${count(DIST)} files (${press.url})`);
