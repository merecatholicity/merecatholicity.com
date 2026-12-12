/* Emoji at a phone's own size (2026-12-12, the owner's iMessage comparison:
 * our reaction was ~12px beside iMessage's ~19px tapback). What would break
 * silently: a reaction glyph sized in `em` again, so it rides the small text
 * it sits in (a feed summary row at .86rem made it ~12px); an emoji-only DM
 * no longer shown jumbo. Every check reads the sources. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { clientModule, clientDm } from '../_support/client.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const css = readFileSync(join(root, 'styles', 'main.css'), 'utf8');
const surface = clientModule('surface');
const dmStyles = readFileSync(join(root, 'client', 'dm-styles.ts'), 'utf8');
const dm = clientDm();

test('one reaction size, fixed in rem: the token on :root, the glyph reads it', () => {
  assert.match(css, /:root \{ --mc-rx: [\d.]+rem; --mc-rx-jumbo: [\d.]+rem; \}/);
  assert.match(surface, /node\.classList\.add\('mc-rx'\)/, 'reactionNode marks every glyph it paints');
  assert.match(surface, /'\.mc-rx\{font-size:var\(--mc-rx,/);
  assert.match(surface, /'img\.mc-rx\{height:var\(--mc-rx,/);
});

test('the pills and chips size their glyph nowhere else, and never in em', () => {
  for (const [name, src] of [['surface', surface], ['dm-styles', dmStyles]] as const) {
    assert.doesNotMatch(src, /(mc-react-chip|dm-react-pill|dm-act-emoji) \.mc-emoji\{height/, name + ': a pack picture rides --mc-rx too');
    assert.doesNotMatch(src, /'\.(mc-react-chip|dm-react-pill)\{[^']*font-size:[\d.]+em/, name + ': a chip in em shrinks with its row');
  }
});

test('an emoji-only DM is jumbo: the kernel decides, the bubble paints', () => {
  assert.match(dm, /classList\.toggle\('dm-jumbo', !!\(window\.mcCore && window\.mcCore\.jumboEmoji\(/);
  assert.match(dmStyles, /\.comment-body\.dm-jumbo\{font-size:var\(--mc-rx-jumbo,/);
});

test('every glyph brings its own size rule: reactionNode loads the act block before it paints', () => {
  const body = surface.slice(surface.indexOf('function reactionNode('), surface.indexOf("node.classList.add('mc-rx')"));
  assert.match(body, /ensureActStyles\(\);/, 'a DM pill paints without reactRegister or openActs — the rule must not wait for a hold');
});
