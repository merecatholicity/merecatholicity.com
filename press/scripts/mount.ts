// Put the America view (dist-america/) into dist/, the one folder the worker serves: its pages under
// _america/, where src/worker.ts looks for that host, and its files beside the press's, which hold
// the same names (a hash of their bytes, or one cover). A shared name with other bytes is refused.
//
//   node scripts/build.ts && node scripts/build.ts america && node scripts/mount.ts
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { MOUNT } from "../src/cut.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FROM = join(ROOT, "dist-america"), DIST = join(ROOT, "dist"), TO = join(DIST, MOUNT);
/** The folders both hosts read at one address: wrangler.jsonc's run_worker_first leaves out the same. */
const SHARED = new Set(["assets", "cards", "covers", "aplus", "art", "brand"]);

const walk = (d: string): string[] => readdirSync(d).flatMap(f => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : [relative(FROM, p)];
});

rmSync(TO, { recursive: true, force: true });
let pages = 0, added = 0;
for (const f of walk(FROM)) {
  if (f === "_headers") continue;
  const shared = SHARED.has(f.split("/")[0]);
  const to = join(shared ? DIST : TO, f);
  if (shared && existsSync(to)) {
    if (!readFileSync(to).equals(readFileSync(join(FROM, f)))) throw new Error(`${f}: the two sites hold different files of this name`);
    continue;
  }
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(FROM, f), to);
  if (shared) added++; else pages++;
}
console.log(`mounted the America view at dist${MOUNT}/: ${pages} files, and ${added} more beside the press's`);
