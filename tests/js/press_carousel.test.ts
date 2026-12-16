/* The title page's cover carousel (press/src/lightbox.ts, views.ts titlePage) holds every picture
 * the page has, not the front and back alone (owner, 2026-12-16: "it is not obvious there are more
 * than two images ... it should still scroll and cycle through the images"), and a book with pages
 * to show wears a "Look inside" ribbon that opens the viewer on its first spread.
 *
 * What would break silently: a carousel clamped to two slides (the old Math.min(1, ...)) stops at
 * the back and never reaches a spread; the carousel and the "From the publisher" grid showing the
 * same pictures would put each in the viewer twice; and the ribbon on a book with no pages to show
 * would promise what is not there. The drawing itself is webtest's (headless, 1394 and 390). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'press');
const lb = readFileSync(join(root, 'src', 'lightbox.ts'), 'utf8');
const views = readFileSync(join(root, 'src', 'views.ts'), 'utf8');
const css = readFileSync(join(root, 'src', 'press.css'), 'utf8');

test('the carousel counts its own slides, never two', () => {
  assert.ok(!/Math\.min\(1, (?:activeIdx|nextIdx|Math\.round\(track|far )/.test(lb), "no clamp to the front and back");
  assert.ok(/const slidesOf = \(track: Element \| null \| undefined\): HTMLElement\[\] =>/.test(lb));
  assert.ok(/count\.textContent = `\$\{clamped \+ 1\} \/ \$\{n\}`;/.test(lb), 'the count reads N of all');
});

test('the arrows cycle round, and every dot goes to its picture', () => {
  assert.ok(/goToCoverSlide\(coverBox, \(\(\(coverIndexOf\(track\) \+ delta\) % n\) \+ n\) % n\);/.test(lb), 'past the last comes the front');
  assert.ok(/closest<HTMLElement>\("\[data-cover-go\]"\)/.test(lb));
  assert.ok(!/data-cover-side/.test(lb + views), 'the old front/back buttons are gone everywhere');
});

test('each picture is in the viewer once, and closing returns the carousel to it', () => {
  assert.ok(/const at = new Map<string, number>\(\);/.test(lb) && /const seen = at\.get\(src\);/.test(lb), 'one item a picture');
  assert.ok(/if \(current\?\.slide\?\.box\.isConnected\) goToCoverSlide\(current\.slide\.box, current\.slide\.index, true\);/.test(lb));
});

test('the ribbon is only on a book with a spread, opens on it, and stands aside inside', () => {
  assert.ok(/const inside = firstSpread < 0 \? -1 : firstSpread \+ \(t\.backCover \? 2 : 1\);/.test(views));
  assert.ok(/\$\{inside >= 0 \? html`/.test(views), 'no spread, no ribbon');
  assert.ok(/closest<HTMLElement>\("\[data-cover-look\]"\)[\s\S]{0,400}openFrom\(slide, lookBtn/.test(lb), 'it opens the viewer on the spread');
  assert.ok(/\.book-cover:is\(\[data-active-side="spread"\], \[data-active-side="plate"\]\) \.look-inside-wrap \{ opacity: 0; visibility: hidden; \}/.test(css));
});
