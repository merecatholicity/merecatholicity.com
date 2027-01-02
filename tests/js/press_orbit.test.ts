/* Featured reads' ring on a desktop (press/src/orbit.ts, 2027-01-02): the books stand in an oval round
 * the featured one and turn a place at a time.
 *
 * What would break silently: the featured book standing anywhere but the front of the ring; the next
 * book waiting on the side the ring turns away from; the turn from the last book to the first (or a
 * press on a book just behind) going the long way round; the script and the stylesheet asking
 * different questions of the window, so one lays out a ring and the other a row. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RING_MEDIA, place, restAt, shortWay } from '../../press/src/orbit.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('the featured book stands at the front, the next to its right, the far one at the back', () => {
  const front = place(3, 3, 12);
  near(front.x, 0); near(front.y, 1); near(front.near, 1);
  assert.ok(place(4, 3, 12).x > 0 && place(2, 3, 12).x < 0);
  near(place(9, 3, 12).near, 0);
  near(place(0, 12, 12).near, 1);
});

test('the ring turns the short way, past the last book to the first', () => {
  assert.equal(shortWay(11, 0, 12), 1);
  assert.equal(shortWay(0, 11, 12), -1);
  assert.equal(shortWay(2, 5, 12), 3);
  near(shortWay(10.5, 0, 12), 1.5);
});

test('a let-go ring settles at the nearest book, and a throw carries it on by one at most', () => {
  assert.equal(restAt(3.3, 0), 3);
  assert.equal(restAt(3.6, 0), 4);
  assert.equal(restAt(3.3, 0.004), 4);
  assert.equal(restAt(3.3, -0.006), 2);
  assert.equal(restAt(3.4, 1), 4);
});

test('the script and the stylesheet ask the window the same question', () => {
  const css = readFileSync(new URL('../../press/src/press.css', import.meta.url), 'utf8');
  assert.ok(css.includes(`@media ${RING_MEDIA} {`));
});
