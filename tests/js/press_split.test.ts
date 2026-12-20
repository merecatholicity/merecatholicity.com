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

test("the press imports nothing of American Paperbacks'", () => {
  for (const f of [...code('src'), 'scripts/cards.ts']) for (const [to] of imports(f))
    assert.ok(!to.startsWith('america/'), `${f} imports ${to}`);
});

test('each names its own pictures, and every one American Paperbacks names is there', () => {
  for (const f of code('america')) assert.doesNotMatch(read(f), /(?<!\/american)\/(art|brand)\//, f);
  for (const f of code('src')) assert.doesNotMatch(read(f), /\/american\//, f);
  const own = join(press, 'america/static');
  for (const f of code('america'))
    for (const m of read(f).matchAll(/\/american\/(?:art|brand)\/[a-z0-9-]+\.(?:webp|jpg)/g)) assert.ok(existsSync(join(own, m[0])), `${f}: ${m[0]}`);
  for (const m of /STILLS[^{]*\{([\s\S]*?)\n\};/.exec(read('america/src/art.ts'))![1].matchAll(/\["([a-z-]+)"/g))
    for (const end of ['d', 'm']) assert.ok(existsSync(join(own, `american/art/${m[1]}-${end}.webp`)), m[1]);
});
