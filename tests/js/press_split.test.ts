/* Two sites, one catalogue (owner, 2026-12-20: "The only thing shared should be the item listing
 * descriptions, titles, covers look inside images"): American Paperbacks is drawn wholly from
 * press/america/, the press wholly from press/src and press/static.
 *
 * What would break silently: an import, a picture or a stylesheet reaching across, so that theming one
 * site changes the other. Only the books' data shapes (src/types.ts) and the shape of a look
 * (src/look.ts, its type alone) are read from both sides. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const press = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'press');
const code = (dir: string) => (readdirSync(join(press, dir), { recursive: true }) as string[])
  .filter(f => /\.(ts|css)$/.test(f)).map(f => join(dir, f));
const read = (f: string) => readFileSync(join(press, f), 'utf8');
/** Each relative import of a file, as [its path from press/, whether it is of types alone]. */
const imports = (f: string) => [...read(f).matchAll(/(import type [^;]*?from |from |import\()\s*"(\.[^"]+)"/g)]
  .map(m => [relative(press, resolve(press, dirname(f), m[2])), m[1].startsWith('import type')] as const);

test("American Paperbacks imports nothing of the press's but the books' shapes", () => {
  const files = code('america');
  assert.ok(files.length > 15);
  for (const f of files) for (const [to, typeOnly] of imports(f))
    assert.ok(to.startsWith('america/') || to === 'src/types.ts' || (to === 'src/look.ts' && typeOnly), `${f} imports ${to}`);
});

test("Old World Library imports nothing of the press's or America's but the books' shapes", () => {
  const files = code('oldworld');
  assert.ok(files.length > 15);
  for (const f of files) for (const [to, typeOnly] of imports(f))
    assert.ok(to.startsWith('oldworld/') || to === 'src/types.ts' || (to === 'src/look.ts' && typeOnly), `${f} imports ${to}`);
});

test("the press imports nothing of American Paperbacks' or Old World Library's", () => {
  for (const f of [...code('src'), 'scripts/cards.ts']) for (const [to] of imports(f))
    assert.ok(!to.startsWith('america/') && !to.startsWith('oldworld/'), `${f} imports ${to}`);
});

test('each names its own pictures, and every one American Paperbacks or Old World Library names is there', () => {
  for (const f of code('america')) assert.doesNotMatch(read(f), /(?<!\/american)\/(art|brand)\//, f);
  for (const f of code('oldworld')) assert.doesNotMatch(read(f), /(?<!\/oldworld)\/(art|brand)\//, f);
  for (const f of code('src')) assert.doesNotMatch(read(f), /\/(american|oldworld)\//, f);
  const own = join(press, 'america/static');
  for (const f of code('america'))
    for (const m of read(f).matchAll(/\/american\/(?:art|brand)\/[a-z0-9-]+\.(?:webp|jpg|svg)/g)) assert.ok(existsSync(join(own, m[0])), `${f}: ${m[0]}`);
  const ownOld = join(press, 'oldworld/static');
  for (const f of code('oldworld'))
    for (const m of read(f).matchAll(/\/oldworld\/(?:art|brand|cuts)\/[a-z0-9-]+\.(?:webp|jpg|svg)/g)) assert.ok(existsSync(join(ownOld, m[0])), `${f}: ${m[0]}`);
});

test('light or dark is settled before the first paint, by the reader, else by their device', async () => {
  const css = read('america/src/site.css');
  const vars = (sel: string) => [...css.slice(css.indexOf(sel)).split('}')[0].matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]);
  // a colour one of them forgets would keep the other's: pale words on white
  assert.deepEqual(vars(':root {'), vars(':root[data-mode="dark"], .press-lightbox {'));
  assert.match(read('scripts/build.ts'), /<meta name="theme-color"[^\n]*\n\$\{look\.head \?/);
  assert.equal(/head:/.test(read('src/look.ts').split('export const look')[1]), false, 'the press has one look');
  const { look, LIGHT, DARK, MODE_KEY } = await import('../../press/america/src/look.ts');
  const open = (kept: string | null | 'refused', device: boolean) => {
    const root = { dataset: {} as { mode?: string }, classList: { add: (c: string) => assert.equal(c, 'lazy-art') } }, bar = { content: LIGHT };
    new Function('localStorage', 'matchMedia', 'document', look.head!)(
      { getItem: (k: string) => { if (kept === 'refused') throw new Error(); return k === MODE_KEY ? kept : null; } },
      () => ({ matches: device }), { documentElement: root, querySelector: () => bar });
    return [root.dataset.mode ?? 'light', bar.content];
  };
  assert.deepEqual(open(null, true), ['dark', DARK]);
  assert.deepEqual(open(null, false), ['light', LIGHT]);
  assert.deepEqual(open('light', true), ['light', LIGHT]);
  assert.deepEqual(open('dark', false), ['dark', DARK]);
  assert.deepEqual(open('refused', true), ['dark', DARK]);

  const owlCss = read('oldworld/src/site.css');
  const owlVars = (sel: string) => [...owlCss.slice(owlCss.indexOf(sel)).split('}')[0].matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]);
  assert.deepEqual(owlVars(':root {'), owlVars(':root[data-mode="dark"], .press-lightbox {'));
});
