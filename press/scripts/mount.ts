// Put American Paperbacks (dist-america/) into dist/, the one folder the worker serves: its pages under
// _america/, where src/worker.ts looks for that host, and its files beside the press's, which hold
// the same names (a hash of their bytes, or one cover). A shared name with other bytes is refused.
//
//   node scripts/build.ts && node scripts/build.ts america && node scripts/mount.ts
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { MOUNT, MOUNT_OLDWORLD } from "../src/cut.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
/** The folders hosts read at one address, which wrangler.jsonc's run_worker_first leaves out. */
const SHARED = new Set(["assets", "cards", "covers", "aplus", "american", "oldworld"]);
const PRESS_ONLY = new Set(["art", "brand"]);

const walk = (d: string): string[] => readdirSync(d).flatMap(f => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walk(p) : [relative(d, p)];
});

const walkRel = (base: string, d: string = base): string[] => readdirSync(d).flatMap(f => {
  const p = join(d, f);
  return statSync(p).isDirectory() ? walkRel(base, p) : [relative(base, p)];
});

function mountView(label: string, fromDir: string, mountPath: string, assetFolder: string) {
  const FROM = join(ROOT, fromDir), TO = join(DIST, mountPath);
  if (!existsSync(FROM)) return;
  rmSync(TO, { recursive: true, force: true });
  let pages = 0, added = 0;
  for (const f of walkRel(FROM)) {
    if (f === "_headers") continue;
    if (PRESS_ONLY.has(f.split("/")[0])) throw new Error(`${f}: that folder is the press's (put it under ${assetFolder}/)`);
    const shared = SHARED.has(f.split("/")[0]);
    const to = join(shared ? DIST : TO, f);
    if (shared && existsSync(to)) {
      if (!readFileSync(to).equals(readFileSync(join(FROM, f)))) throw new Error(`${f}: two sites hold different files of this name`);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(FROM, f), to);
    if (shared) added++; else pages++;
  }
  console.log(`mounted ${label} at dist${mountPath}/: ${pages} files, and ${added} more beside the press's`);
}

void walk;
mountView("American Paperbacks", "dist-america", MOUNT, "american");
mountView("Old World Library", "dist-oldworld", MOUNT_OLDWORLD, "oldworld");
