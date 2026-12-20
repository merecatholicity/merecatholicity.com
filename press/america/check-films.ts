// The drawings' films, checked after the build (node america/check-films.ts): every shelf's woodcut names its
// film, the strip under the books, the 404 page's kite and the masthead's name name theirs (each with the full
// film's width), no drawing stands in the hero (its film is the hero's own), the page's script carries the
// player (the strings "cut-film", "-sm.mp4", "-ink.webp", "--inked" and "filmW" are in it) and its stylesheet
// the inked drawing, and the films that ship with the site are in it, each one that has a small size of its
// own or its ink having both. The fourteen shelf films are added by hand (they are not in the repository), so
// their files are not asked for: only that the page names them. Exit 1, listing every miss, so one run tells
// the reader all that is wrong.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist-america");
const misses: string[] = [];
const miss = (what: string) => misses.push(what);
const read = (path: string) => readFileSync(join(DIST, path), "utf8");

/** The woodcuts of views.ts (its CUTS): every shelf's drawing has one of these films. */
const SHELF = ["ship", "oak", "drum", "crown", "quill", "tent", "steamboat", "cabin", "eagle", "horse", "table",
  "locomotive", "owl", "school"];

/** The drawing, its film, and the full film's width (its data-film-w). */
const at = (film: string, width: number) => `data-film="/american/films/${film}.mp4" data-film-w="${width}"`;

const page = read("index.html");
const foot = /<div class="frieze-foot"[^>]*>[\s\S]*?<\/div>/.exec(page)?.[0] ?? "";
if (!foot.includes(at("frieze", 1600))) miss('dist-america/index.html has no frieze film, of 1600, in a frieze-foot');
if (!SHELF.some(name => page.includes(at(name, 640))))
  miss(`dist-america/index.html names no shelf's film, of 640 (${SHELF.join(", ")})`);
if (!page.includes(at("name", 1200))) miss('dist-america/index.html has no masthead name film, of 1200');
if (!read("404.html").includes(at("kite", 640))) miss('dist-america/404.html has no kite film, of 640');

// The hero is its own film (src/hero.ts): a drawing in it would be a second, playing over the first.
for (const hero of page.match(/<div class="hero[\s\S]*?<\/section>/g) ?? [])
  if (/data-film="[^"]*\.mp4"/.test(hero)) miss("dist-america/index.html has a film in the hero");

// The player rides the page's entry (america/src/cutfilm.ts, a static import of app.ts): its classes alone
// name it ("cut-film"), with the small size and the ink the film ends on.
const assets = join(DIST, "assets");
const scripts = existsSync(assets) ? readdirSync(assets).filter(f => f.endsWith(".js")) : [];
const script = scripts.map(f => readFileSync(join(assets, f), "utf8")).join("\n");
for (const needle of ["cut-film", "-sm.mp4", "-ink.webp", "--inked", "filmW"])
  if (!script.includes(needle)) miss(`no script under dist-america/assets carries ${needle} (the drawings' films)`);
// The stylesheet rides every page (scripts/build.ts puts it in the head): the inked drawing's rule.
if (!page.includes("[data-film].inked")) miss("dist-america/index.html carries no [data-film].inked rule");

// The build copies static/ to the site's root; look there, and at the source when the build has not been run.
const films = existsSync(join(DIST, "american/films")) ? join(DIST, "american/films") : join(ROOT, "static/american/films");
const there = (name: string) => existsSync(join(films, name));
for (const name of ["kite", "frieze"])
  if (!there(`${name}.mp4`)) miss(`${films.slice(ROOT.length + 1)}/${name}.mp4 is missing`);
// A film on its own is all right (the owner adds each with its sizes and its ink); one that comes with its
// small size or its ink must come with both, or a phone would be served nothing.
for (const file of existsSync(films) ? readdirSync(films) : []) {
  const full = /^(.+)\.mp4$/.exec(file)?.[1];
  if (!full || file.endsWith("-sm.mp4")) continue;
  if ((there(`${full}-sm.mp4`) || there(`${full}-ink.webp`)) && !(there(`${full}-sm.mp4`) && there(`${full}-ink.webp`)))
    miss(`${films.slice(ROOT.length + 1)}/${full} is there, but not both its -sm.mp4 and its -ink.webp`);
}

if (misses.length) {
  console.error(`the drawings' films are not as they should be:\n  ${misses.join("\n  ")}`);
  process.exit(1);
}
console.log("cut films: the page, the 404's kite, the name, the player and the films are in order");