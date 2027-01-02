/* No pills on lerinspress.com (press/src/press.css, owner, 2027-01-02): a button, chip, badge or bar is a
 * rounded rectangle. What would break silently: a new control written with the old 999px corners. Only
 * something round on purpose (an arrow, a close, a dot, the zoom's track) may have them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ROUND = ['.featured-dot::before', '.anchor', '.cover-arrow', '.cover-dotbtn::before', '.lb-close, .lb-nav', '.lb-zoom-btn',
  '.lb-zoom-track::before', '.lb-zoom-fill', '.lb-zoom-thumb', '.lb-foot-step'];

test('only what is round on purpose has fully round corners', () => {
  const css = readFileSync(new URL('../../press/src/press.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, , body]) => /border-radius:\s*999px/.test(body!)).map(([, sel]) => sel!.trim());
  assert.deepEqual(found.filter(sel => !ROUND.includes(sel)), []);
  for (const sel of ['.btn', '.soon', '.chips a', '.shelf-all a', '.search-btn', '.share a, .share button'])
    assert.match(css, new RegExp(`(?:^|\\})\\s*${sel.replace(/[.]/g, '\\.')} \\{[^}]*border-radius: var\\(--radius\\)`), sel);
});
