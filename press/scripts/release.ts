// Mark a Lérins Press book on sale across titles.json, press.json, and schedule.json in one atomic pass.
//
//   node scripts/release.ts <slug> [--hardcover <ASIN|URL>] [--paper <ASIN|URL>] [--kindle <ASIN|URL>] [--date YYYY-MM-DD] [--no-feature]
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { saleLink, type Catalogue, type Press, type Schedule, type Title } from "../src/types.ts";
import { applyRelease, type ReleaseOpts } from "../src/validate.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const USAGE =
  'usage: node scripts/release.ts <slug> [--hardcover <ASIN|URL>] [--paper <ASIN|URL>] [--kindle <ASIN|URL>] [--date YYYY-MM-DD] [--no-feature]';

function parseArgs(argv: string[]): ReleaseOpts {
  let slug = "";
  const opts: ReleaseOpts = { slug: "" };
  const take = (i: number, flag: string): string => {
    const val = argv[i + 1];
    if (!val || val.startsWith("--")) throw new Error(`missing value for ${flag}`);
    return val;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--hardcover") { opts.hardcover = take(i, a); i++; }
    else if (a === "--paper") { opts.paper = take(i, a); i++; }
    else if (a === "--kindle") { opts.kindle = take(i, a); i++; }
    else if (a === "--date") { opts.date = take(i, a); i++; }
    else if (a === "--no-feature") { opts.feature = false; }
    else if (a.startsWith("-")) throw new Error(`unknown option: ${a}`);
    else if (!slug) { slug = a; }
    else throw new Error(`unexpected argument: ${a}`);
  }
  if (!slug) throw new Error(USAGE);
  opts.slug = slug;
  return opts;
}

function main(): void {
  let opts: ReleaseOpts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    if ((err as Error).message !== USAGE) console.error(USAGE);
    process.exit(1);
  }

  const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as T;
  const press = readJson<Press>("content/press.json");
  const rawTitles = readJson<Title[]>("content/titles.json");
  let schedule: Schedule | undefined;
  try {
    statSync(join(ROOT, "content/schedule.json"));
    schedule = readJson<Schedule>("content/schedule.json");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }

  const cat: Catalogue = { press, titles: rawTitles, ...(schedule ? { schedule } : {}) };
  const updated = applyRelease(cat, opts);

  writeFileSync(join(ROOT, "content/titles.json"), JSON.stringify(rawTitles, null, 2) + "\n");
  writeFileSync(join(ROOT, "content/press.json"), JSON.stringify(press, null, 2) + "\n");
  if (cat.schedule) {
    writeFileSync(join(ROOT, "content/schedule.json"), JSON.stringify(cat.schedule, null, 1) + "\n");
  }

  const formats = [
    updated.hardcover ? "hardcover" : "",
    updated.amazon ? "paper" : "",
    updated.kindle ? "kindle" : "",
  ].filter(Boolean).join(", ");
  let setSummary = "";
  if (updated.set) {
    const vols = rawTitles.filter(v => v.set?.slug === updated.set!.slug);
    const avail = vols.filter(v => !!saleLink(v)).length;
    setSummary = ` | set ${updated.set.slug}: ${avail}/${vols.length} volumes now available`;
  }
  console.log(`released ${updated.slug} (${updated.released}) [${formats}]${setSummary}`);
}

main();
