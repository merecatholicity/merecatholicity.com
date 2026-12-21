// The home page's film, checked after the build (node america/check-hero.ts): the page carries the player,
// its still as an image painted first, and the four sizes of the film are in dist-america/; no page loads a
// streaming player (the film is plain MP4 since 2026-12-20), and the headers keep the film's folder for ever.
// Exit 1, listing every miss, so one run tells the reader all that is wrong.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist-america");
const misses: string[] = [];
const miss = (what: string) => misses.push(what);
const read = (path: string) => readFileSync(join(DIST, path), "utf8");

const page = read("index.html");
for (const needle of ['data-film-base="/american/video/hero-v2/"', 'class="hero-still"', 'fetchpriority="high"', 'class="hero-tag"', 'class="hero-name"'])
  if (!page.includes(needle)) miss(`dist-america/index.html has no ${needle}`);
// A phone paints the film's last frame, the ink, and fetches no film (src/phone.ts).
if (!/<source media="\(max-width: 720px\), \(hover: none\) and \(pointer: coarse\)"[^>]*hero-ink-480\.webp/.test(page))
  miss("dist-america/index.html gives a phone no ink still for the hero");
if (page.includes('class="frieze" aria-hidden')) miss('dist-america/index.html still draws the hero\'s frieze');

for (const file of ["142p", "284p", "426p", "568p"].map(h => `/american/video/hero-v2/${h}.mp4`)
  .concat([480, 960, 1920].map(w => `/american/brand/hero-pencil-${w}.webp`))
  .concat([480, 720, 960, 1280, 1920].map(w => `/american/brand/hero-ink-${w}.webp`)))
  if (!existsSync(join(DIST, file))) miss(`dist-america${file} is missing`);

// No streaming player rides any page: two scripts in all, the entry and the search, and none carries hls.js.
const assets = join(DIST, "assets");
const scripts = existsSync(assets) ? readdirSync(assets).filter(f => f.endsWith(".js")) : [];
const textOf = (file: string) => readFileSync(join(assets, file), "utf8");
const entry = /<script type="module" src="\/assets\/(app-[^"]+\.js)"><\/script>/.exec(page)?.[1];
if (scripts.some(f => textOf(f).includes("hlsManifestParsed"))) miss("an asset still carries hls.js");
if (!entry) miss("dist-america/index.html names no app-*.js entry");
if (!entry || !textOf(entry).includes("hero-video")) miss(`${entry || "the entry"} draws no hero-video`);

// The build copies static/ to the site's root; read that file, or the source when it does not.
const headers = existsSync(join(DIST, "_headers")) ? read("_headers") : readFileSync(join(ROOT, "static/_headers"), "utf8");
if (!headers.includes("/american/video/*")) miss("_headers keeps no rule for /american/video/*");

if (misses.length) {
  console.error(`the home page's film is not as it should be:\n  ${misses.join("\n  ")}`);
  process.exit(1);
}
console.log("hero film: the page, its still, its four sizes and the headers are in order");
