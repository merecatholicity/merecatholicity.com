// The home page's film, checked after the build (node america/check-hero.ts): the page carries the player
// and the film's playlist, the files it names are in dist-america/, hls.js rides a chunk of its own and
// not the page's entry (or every page would fetch it), and the headers keep the film's folder for ever.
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
for (const needle of ['data-hls="/american/video/hero-v1/master.m3u8"', 'class="hero-tag"', 'class="hero-name"'])
  if (!page.includes(needle)) miss(`dist-america/index.html has no ${needle}`);
if (page.includes('class="frieze" aria-hidden')) miss('dist-america/index.html still draws the hero\'s frieze');

for (const file of ["american/video/hero-v1/568p/seg-2.m4s", "american/brand/hero-pencil.webp"])
  if (!existsSync(join(DIST, file))) miss(`dist-america/${file} is missing`);

// hls.js is loaded by a dynamic import (america/src/hero.ts): exactly one chunk carries it, and the entry
// the server names must not, or every page of the site would fetch it. It is found by MANIFEST_PARSED: its
// parser listens for the event (the "hlsManifestParsed" string is in the chunk alone), and hero.ts asks for
// it as a MEMBER, `.Events.MANIFEST_PARSED`, which hls.js's own source never spells (a film with no end
// could listen, so it is a player that names the event that ends it).
const assets = join(DIST, "assets");
const scripts = existsSync(assets) ? readdirSync(assets).filter(f => f.endsWith(".js")) : [];
const textOf = (file: string) => readFileSync(join(assets, file), "utf8");
const entry = /<script type="module" src="\/assets\/(app-[^"]+\.js)"><\/script>/.exec(page)?.[1];
const carriers = scripts.filter(f => textOf(f).includes('"hlsManifestParsed"'));
if (carriers.length !== 1) miss(`exactly one asset may carry hls.js (MANIFEST_PARSED): ${carriers.join(", ") || "none"}`);
if (!entry) miss("dist-america/index.html names no app-*.js entry");
else if (carriers.includes(entry)) miss(`${entry} carries hls.js: every page would fetch it`);
if (!entry || !textOf(entry).includes("hero-video")) miss(`${entry || "the entry"} draws no hero-video`);

// The build copies static/ to the site's root; read that file, or the source when it does not.
const headers = existsSync(join(DIST, "_headers")) ? read("_headers") : readFileSync(join(ROOT, "static/_headers"), "utf8");
if (!headers.includes("/american/video/*")) miss("_headers keeps no rule for /american/video/*");

if (misses.length) {
  console.error(`the home page's film is not as it should be:\n  ${misses.join("\n  ")}`);
  process.exit(1);
}
console.log("hero film: the page, its playlists, hls.js and the headers are in order");
