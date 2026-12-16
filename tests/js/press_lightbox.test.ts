/* The press's image viewer (press/src/lightbox.ts): its page buttons answer, and zoom is sharp
 * (owner, 2026-12-15, on The King James Apocrypha's page).
 *
 * What would break silently: the Front/Back/1-6 pills and the phone's ‹ › live INSIDE .lb-foot, and
 * the click handler's "a press on the rail or the foot is not a backdrop click" guard once came
 * before them, so every one of those presses did nothing; and the viewer scaled the page's
 * screen-sized image, so at 200-400% the type went soft. The build now names each image's
 * `-hd.webp` (tools/press_site.py --hd in the private press writes them) and the viewer swaps it in
 * on the first zoom, its laid-out size pinned so the larger file never grows the box. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'press');
const lb = readFileSync(join(root, 'src', 'lightbox.ts'), 'utf8');
const views = readFileSync(join(root, 'src', 'views.ts'), 'utf8');
const build = readFileSync(join(root, 'scripts', 'build.ts'), 'utf8');

test('the page buttons are read before the rail-and-foot guard that would swallow them', () => {
  const click = lb.slice(lb.indexOf('dialog.addEventListener("click"'));
  const step = click.indexOf('closest<HTMLElement>("[data-lb-step]")');
  const pill = click.indexOf('closest<HTMLElement>("[data-lb-index]")');
  const guard = click.indexOf('closest(".lb-zoom-rail, .lb-foot")) return;');
  assert.ok(step > 0 && pill > 0 && guard > 0, 'all three are in the click handler');
  assert.ok(step < guard && pill < guard, 'step and pill come first: they live inside .lb-foot');
});

test('zoom swaps in the sharp rendering, pinning the box first, and paging drops it', () => {
  assert.ok(/hd: el\.dataset\.zoomHd \|\| undefined,/.test(lb), 'the item carries its -hd.webp');
  assert.ok(/if \(zoom > MIN_ZOOM\) loadHd\(\);/.test(lb), 'the first zoom asks for it');
  assert.ok(/pre\.decode\(\)\.then\(\(\) => \{[\s\S]*?img\.style\.width = `\$\{img\.offsetWidth\}px`;[\s\S]*?img\.src = item\.hd!;/.test(lb),
    'decoded off-screen, the box pinned, then swapped');
  assert.ok(/hdSeq \+= 1;\s*delete parts\.img\.dataset\.hd;\s*parts\.img\.style\.width = "";\s*parts\.img\.style\.height = "";\s*parts\.img\.src = item\.src;/.test(lb),
    'the next image starts screen-sized and unpinned');
});

test('the build names every -hd.webp that exists, and the page hands it to the viewer', () => {
  assert.ok(/t\.coverHd = existsSync\(join\(ROOT, "content\/covers", `\$\{t\.cover\}-hd\.webp`\)\) \|\| undefined;/.test(build));
  assert.ok(/t\.backCoverHd = existsSync\(join\(ROOT, "content\/covers", `\$\{t\.backCover\}-hd\.webp`\)\) \|\| undefined;/.test(build));
  assert.ok(/if \(hd !== g\.src && existsSync\(join\(ROOT, "content", hd\)\)\) g\.hd = hd;/.test(build));
  assert.equal((views.match(/data-zoom-hd=\$\{/g) || []).length, 4, 'front (twice: with and without a back), back, and each plate');
});
