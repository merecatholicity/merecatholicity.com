/* One worker, two domains (2026-12-20): press/src/worker.ts picks the storefront by the host.
 *
 * What would break silently: americanpaperbacks.com serving the whole press (or the press the cut
 * one), the view's folder reachable by its own name on either host, a redirect showing a reader that
 * folder, a shared folder left out of one of the two lists, and a second export, which the runtime
 * refuses at deploy though wrangler's dry run passes it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as mod from '../../press/src/worker.ts';

const press = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'press');
/** Asks the worker, whose assets answer with the path they were asked for. */
async function ask(url: string, answer = (u: URL) => new Response(u.pathname)) {
  return mod.default.fetch(new Request(url), { ASSETS: { fetch: async (r: Request) => answer(new URL(r.url)) } });
}
const path = async (url: string) => (await ask(url)).text();

test('the host picks the storefront', async () => {
  assert.equal(await path('https://lerinspress.com/titles/x/'), '/titles/x/');
  assert.equal(await path('https://lerinspress.com/sitemap.xml'), '/sitemap.xml');
  assert.equal(await path('https://americanpaperbacks.com/titles/x/'), '/_america/titles/x/');
  assert.equal(await path('https://americanpaperbacks.com/sitemap.xml'), '/_america/sitemap.xml');
  assert.equal(await path('https://americanpaperbacks.com/'), '/_america/');
  assert.equal(await path('https://oldworldlibrary.com/titles/x/'), '/_oldworld/titles/x/');
  assert.equal(await path('https://oldworldlibrary.com/sitemap.xml'), '/_oldworld/sitemap.xml');
  assert.equal(await path('https://oldworldlibrary.com/'), '/_oldworld/');
});

test("the view's folder is no address on either host", async () => {
  for (const p of ['/_america', '/_america/', '/_america/titles/x/', '/_oldworld', '/_oldworld/', '/_oldworld/titles/x/']) {
    assert.equal(await path('https://lerinspress.com' + p), '/no-such-page');
    assert.equal(await path('https://americanpaperbacks.com' + p), '/_america/no-such-page');
    assert.equal(await path('https://oldworldlibrary.com' + p), '/_oldworld/no-such-page');
  }
});

test('a redirect never shows the folder, and www goes to the bare domain', async () => {
  const r = await ask('https://americanpaperbacks.com/titles/x?a=1',
    u => new Response(null, { status: 307, headers: { Location: `${u.pathname}/${u.search}` } }));
  assert.equal(r.headers.get('Location'), '/titles/x/?a=1');
  const www = await ask('https://www.americanpaperbacks.com/about/?a=1');
  assert.deepEqual([www.status, www.headers.get('Location')], [301, 'https://americanpaperbacks.com/about/?a=1']);
  const owl = await ask('https://oldworldlibrary.com/titles/x?a=1',
    u => new Response(null, { status: 307, headers: { Location: `${u.pathname}/${u.search}` } }));
  assert.equal(owl.headers.get('Location'), '/titles/x/?a=1');
  const owlWww = await ask('https://www.oldworldlibrary.com/about/?a=1');
  assert.deepEqual([owlWww.status, owlWww.headers.get('Location')], [301, 'https://oldworldlibrary.com/about/?a=1']);
  const press = await ask('https://www.lerinspress.com/about/?a=1');
  assert.deepEqual([press.status, press.headers.get('Location')], [301, 'https://lerinspress.com/about/?a=1']);
  const slash = await ask('https://lerinspress.com/titles/x?a=1',
    u => new Response(null, { status: 307, headers: { Location: `${u.pathname}/${u.search}` } }));
  assert.equal(slash.headers.get('Location'), '/titles/x/?a=1');
});

test("American Paperbacks' old shelf addresses go to its one page, and the press keeps its shelves", async () => {
  const r = await ask('https://americanpaperbacks.com/collections/america/');
  assert.deepEqual([r.status, r.headers.get('Location')], [301, 'https://americanpaperbacks.com/#books']);
  const owl = await ask('https://oldworldlibrary.com/collections/oldworld/');
  assert.deepEqual([owl.status, owl.headers.get('Location')], [301, 'https://oldworldlibrary.com/#books']);
  assert.equal(await path('https://lerinspress.com/collections/lerins/'), '/collections/lerins/');
});

test("the press's old address, printed in the books, goes to the same page", async () => {
  for (const p of ['/', '/titles/x/?a=1', '/schedule/', '/sitemap.xml']) {
    const r = await ask('https://press.merecatholicity.com' + p);
    assert.deepEqual([r.status, r.headers.get('Location')], [301, 'https://lerinspress.com' + p]);
  }
});

test('each domain of its own carries the headers merecatholicity.com sets on its zone', async () => {
  for (const host of ['lerinspress.com', 'americanpaperbacks.com', 'oldworldlibrary.com']) {
    const h = (await ask(`https://${host}/`)).headers;
    for (const k of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Frame-Options']) assert.ok(h.get(k), `${host} ${k}`);
  }
});

test('the folders that skip the worker are the ones the mount knows', () => {
  const skipped = [...readFileSync(join(press, 'wrangler.jsonc'), 'utf8').matchAll(/"!\/([a-z]+)\/\*"/g)].map(m => m[1]);
  const shared = [...readFileSync(join(press, 'scripts/mount.ts'), 'utf8').matchAll(/(?:SHARED|PRESS_ONLY) = new Set\(\[([^\]]*)\]/g)].map(m => m[1]).join();
  assert.deepEqual(skipped.sort(), [...shared.matchAll(/"([a-z]+)"/g)].map(m => m[1]).sort());
});

test('the worker exports its handler and nothing else', () => {
  assert.deepEqual(Object.keys(mod), ['default']);
});
