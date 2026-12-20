// The drawings' films, checked after the build (node america/check-films.ts): three drawings ink from pencil
// as the reader comes to them, the masthead's name, the footer's mark (owner, 2026-12-20: "the header and
// footer animations across all pages are good") and the strip closing the home page ("the footer hero
// animation i wanted to keep"); every other drawing stays its pencil sketch ("keep pencil
// sketches for everything else"), names no film, and fetches its pencil only as it nears the screen
// (data-pencil). The page's script carries the player, its stylesheet the inked drawing, and each of the
// films ships with its small size and its ink. Exit 1, listing every miss, so one run tells the reader all
// that is wrong.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist-america");
const misses: string[] = [];
const miss = (what: string) => misses.push(what);
const read = (path: string) => readFileSync(join(DIST, path), "utf8");

/** The drawing, its film, and the full film's width (its data-film-w). */
const at = (film: string, width: number) => `data-film="/american/films/${film}.mp4" data-film-w="${width}"`;
const FILMED = [["name", 1200], ["mark", 1560], ["frieze", 1600]] as const;

const page = read("index.html");
for (const [film, width] of FILMED)
  if (!page.includes(at(film, width))) miss(`dist-america/index.html has no ${film} film, of ${width}`);
const filmed = [...page.matchAll(/data-film="\/american\/films\/([^".]+)\.mp4"/g)].map(m => m[1]);
const stray = filmed.filter(f => !FILMED.some(([name]) => name === f));
if (stray.length) miss(`dist-america/index.html films drawings that stay pencil: ${stray.join(", ")}`);
if (read("404.html").includes('data-film="/american/films/kite')) miss("dist-america/404.html films the kite");
// The pencils below the first screen wait to near it: the strip under the books, a shelf's woodcut, the mark.
const foot = /<div class="frieze-foot"[^>]*>[\s\S]*?<\/div>/.exec(page)?.[0] ?? "";
if (!foot.includes("data-pencil")) miss("dist-america/index.html's frieze-foot does not wait (data-pencil)");
if (!/<li class="cut"[^>]*>(<!--[^>]*-->)?<span [^>]*data-pencil/.test(page)) miss("no shelf's woodcut waits (data-pencil)");
if (!/class="colophon-name"[^>]*data-pencil/.test(page)) miss("the footer's mark does not wait (data-pencil)");
if (!read("404.html").includes('class="cut-kite-ink" data-pencil')) miss("dist-america/404.html's kite does not wait");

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
for (const [film] of FILMED) for (const end of [".mp4", "-sm.mp4", "-ink.webp"])
  if (!there(`${film}${end}`)) miss(`${films.slice(ROOT.length + 1)}/${film}${end} is missing`);
const left = (existsSync(films) ? readdirSync(films) : []).filter(f => !FILMED.some(([name]) => f.startsWith(`${name}.`) || f.startsWith(`${name}-`)));
if (left.length) miss(`${films.slice(ROOT.length + 1)} holds films nothing plays: ${left.join(", ")}`);

if (misses.length) {
  console.error(`the drawings' films are not as they should be:\n  ${misses.join("\n  ")}`);
  process.exit(1);
}
console.log("drawing films: the name, the mark and the foot strip ink, every other drawing a waiting pencil, the files in order");