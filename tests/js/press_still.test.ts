/* A page that holds still (owner, 2027-01-02). What would break silently: a shelf's colours fade in over two
 * seconds as the reader scrolls, and if anything in that fade has a size, the page is laid out again each
 * frame, the browser scrolls back to hold the reader's place, and the text hops by a pixel. And the covers'
 * pop on hover is one and the same on the three storefronts, made of nothing that takes room. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rules = (path: string) => [...readFileSync(new URL(`../../press/${path}`, import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel!.trim(), body!] as const);
const LAYOUT = /(?:^|[\s,:])(?:all|width|height|margin[\w-]*|padding[\w-]*|top|left|right|bottom|inset|gap|font[\w-]*|line-height|letter-spacing)\s+[\d.]/;

test("a shelf's theme changes no size on lerinspress.com", () => {
  const css = rules('src/press.css');
  const span = css.filter(([sel]) => sel.endsWith('.ornament span'));
  assert.equal(span.length, 2);
  for (const [sel, body] of span) {
    const moves = /transition:([^;]*)/.exec(body)?.[1] ?? '';
    assert.doesNotMatch(moves, LAYOUT, sel);
    if (sel.startsWith(':root')) assert.doesNotMatch(body, /width|height|margin|padding/, sel);
  }
  for (const [sel, body] of css.filter(([sel]) => sel === ':root'))
    assert.doesNotMatch(/transition:([^;]*)/.exec(body)?.[1] ?? '', LAYOUT, sel);
});

test('a cover lifts 3px and its title turns gold under the mouse, on all three storefronts', () => {
  for (const path of ['src/press.css', 'america/src/site.css', 'oldworld/src/site.css']) {
    const body = (sel: string) => rules(path).filter(([s]) => s === sel).map(([, b]) => b).join(';');
    assert.match(body('.card-link:hover .cover img'), /transform: translateY\(-3px\)/, path);
    assert.match(body('.card-link:hover .cover img'), /(?:border|outline)-color: color-mix\(in srgb, var\(--gold\) 65%, transparent\)/, path);
    assert.match(body('.card-link:hover .card-title'), /color: var\(--gold\)/, path);
    assert.match(rules(path).map(([s, b]) => (/\.cover img$/.test(s) ? b : '')).join(';'), /transition: transform 0\.22s ease/, path);
  }
});
