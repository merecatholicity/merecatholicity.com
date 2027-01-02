/* The Natural Law slip on lerinspress.com (press/src/bridge.ts, owner, 2027-01-02): it waits until the
 * reader scrolls to the shelves. The two sister storefronts keep their timer.
 *
 * What would break silently: the slip coming up over the hero again, or the head it waits for losing
 * its id, so that it never comes up at all. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { atShelves } from '../../press/src/bridge.ts';

const read = (p: string) => readFileSync(new URL(`../../press/${p}`, import.meta.url), 'utf8');

test('the slip waits for the head of the shelves, and the front page draws that head', () => {
  assert.equal(atShelves(1800, 900), false);
  assert.equal(atShelves(880, 900), false, 'only peeping in at the foot');
  assert.equal(atShelves(500, 900), true);
  assert.equal(atShelves(-4000, 900), true, 'further down the shelves');
  assert.match(read('src/views.ts'), /id="books"/);
  assert.doesNotMatch(read('src/bridge.ts'), /setTimeout\(open/);
});

test('American Paperbacks and Old World Library keep the timer', () => {
  for (const p of ['america/src/bridge.ts', 'oldworld/src/bridge.ts']) assert.match(read(p), /setTimeout\(open, DELAY\)/);
});

test('on all three sites the buttons open Volume 1 and the large preview opens the front page (owner, 2027-01-02)', () => {
  for (const p of ['src', 'america/src', 'oldworld/src']) {
    const bridge = read(`${p}/bridge.ts`), views = read(`${p}/views.ts`);
    assert.match(bridge, /c\.href = new URL\("\/", el\.href\)\.href;/, p);
    assert.doesNotMatch(bridge, /open Volume 1/, p);
    assert.equal(views.match(/See The Natural Law Reader also at:/g)?.length, 2, p);
    const buttons = views.match(/class="nl-mention" href="[^"]+"/g) ?? [];
    assert.equal(buttons.length, 4, p);
    for (const b of buttons) assert.match(b, /\/titles\/natural-law-ancient-foundations\/"$/, p);
  }
});
