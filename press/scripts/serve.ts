// Serve the built sites the way a static host would, on 127.0.0.1 only, and rebuild on a save.
//
//   node scripts/serve.ts           every site: the press at PORT (8090), American Paperbacks at PORT + 100
//   node scripts/serve.ts america   that view alone (`press`: the press alone)
//
// Here the PORT picks the storefront, as the domain does on the live site (src/worker.ts).
// A path without a file serves its index.html, a page path without its trailing slash
// redirects to it, and anything else gets 404.html with a 404. A save reruns
// the build of the site it belongs to (OWN, below); reload the page to see it.
import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync, watch } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT ?? 8090);
/** Each site: its word on the command line, its view (scripts/build.ts's argument), its folder, its port. */
const ALL = [
  { name: "press", view: [] as string[], dist: "dist", port: PORT },
  { name: "america", view: ["america"], dist: "dist-america", port: PORT + 100 },
  { name: "oldworld", view: ["oldworld"], dist: "dist-oldworld", port: PORT + 200 },
];
const only = process.argv[2];
const SITES = only ? ALL.filter(s => s.name === only) : ALL;
if (!SITES.length) throw new Error(`no site "${only}": ${ALL.map(s => s.name).join(" or ")}`);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".avif": "image/avif", ".jpg": "image/jpeg", ".png": "image/png",
  ".webp": "image/webp", ".ico": "image/x-icon",
};

const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

for (const site of SITES) createServer((req, res) => {
  const DIST = join(ROOT, site.dist);
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, path);
  let status = 200;
  if (!isFile(file)) {
    if (isFile(join(file, "index.html"))) {
      if (!path.endsWith("/")) {
        res.writeHead(301, { Location: path + "/" + url.search }).end();
        return;
      }
      file = join(file, "index.html");
    } else {
      file = join(DIST, "404.html");
      status = 404;
    }
  }
  // A request that lands while a rebuild has emptied dist/ gets a 503, not a dead server.
  const stream = createReadStream(file);
  stream
    .on("open", () => {
      res.writeHead(status, {
        "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-store",
      });
      stream.pipe(res);
    })
    .on("error", () => { if (!res.headersSent) res.writeHead(503).end("rebuilding, reload"); else res.end(); });
}).on("error", e => {
  // a taken port costs that site alone, never the other
  if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
  console.error(`${site.name}: port ${site.port} is in use, so this site is not served (PORT=... moves both)`);
}).listen(site.port, "127.0.0.1", () => console.log(`${site.name} at http://localhost:${site.port}/`));

/** What each site is drawn from: the books are both's, and everything else its own (america/ is
 *  American Paperbacks' whole look), so a save rebuilds only the site it can change. */
const OWN: Record<string, string[]> = { press: ["content", "src", "static"], america: ["content", "america"], oldworld: ["content", "oldworld"] };
for (const site of SITES) {
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  const rebuild = () => {
    if (running) { timer = setTimeout(rebuild, 200); return; }
    running = true;
    spawn(process.execPath, [join(ROOT, "scripts/build.ts"), ...site.view], { stdio: "inherit" })
      .on("exit", () => { running = false; });
  };
  for (const dir of OWN[site.name]) watch(join(ROOT, dir), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 150);
  });
}
