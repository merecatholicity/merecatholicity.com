/* The press's image viewer (press/src/lightbox.ts): its page buttons answer, and zoom is sharp
 * (owner, 2026-12-15, on The King James Apocrypha's page).
 *
 * What would break silently: the Front/Back/1-6 pills and the phone's ‹ › live INSIDE .lb-foot, and
 * the click handler's "a press on the rail or the foot is not a backdrop click" guard once came
 * before them, so every one of those presses did nothing; and the viewer scaled the page's
 * screen-sized image, so at 200-400% the type went soft. The build now names each image's
 * `-hd.webp` (tools/press_site.py --hd in the private press writes them) and the viewer swaps it in
 * on the first zoom, its laid-out size pinned so the larger file never grows the box.
 *
 * And (owner, 2026-12-16) the viewer sometimes opened dark, a page press only flashing the image:
 * a close that could not fly back to its thumbnail (scrolled off screen) faded with `fill:
 * forwards`, opacity 0, and nothing cancelled it, so it outranked every later open. Every close
 * now cancels all the image's animations, and every open does too, their handlers unhooked first
 * (a close cancelled by a quick reopen fires its oncancel a frame later). */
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
  const guard = click.indexOf('closest(".lb-zoom-rail, .lb-foot, .lb-text")) return;');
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
  assert.equal((views.match(/data-zoom-hd=\$\{/g) || []).length, 5, 'front (twice: in the carousel and alone), back, and each plate (in the carousel and the grid)');
});

/* An A+ plate's words ride with it (owner, 2026-12-16: "they have descriptions that go along with
 * every picture"). What would break silently: the words covering the picture or the foot, a press
 * or a finger on them closing the viewer or starting a swipe, the wheel over them zooming instead
 * of scrolling, and a headline in a character the cut Cinzel lacks (it would fall back glyph by
 * glyph). Geometry is the headless check's (webtest at 1280, 1440, 1920 and 390). */
const css = readFileSync(join(root, 'src', 'press.css'), 'utf8');
const validate = readFileSync(join(root, 'src', 'validate.ts'), 'utf8');

test('a plate hands its caption to the viewer, which shows it as the figure\'s caption', () => {
  assert.ok(/data-zoom-head=\$\{g\.caption\?\.headline \?\? nothing\}/.test(views));
  assert.ok(/data-zoom-body=\$\{g\.caption\?\.body \?\? nothing\}/.test(views));
  assert.ok(/text: head && body \? \{ head, dek: el\.dataset\.zoomDek \?\? "", body \} : undefined,/.test(lb));
  assert.ok(lb.includes('<figure class="lb-frame">') && lb.includes('<figcaption class="lb-text" id="lb-text" hidden>'));
  assert.ok(/if \(text\) parts\.img\.setAttribute\("aria-describedby", "lb-text"\);\s*else parts\.img\.removeAttribute\("aria-describedby"\);/.test(lb),
    'the picture is described by its words, and only while it has some');
  assert.ok(/parts\.dialog\.classList\.toggle\("has-text", !!text\);/.test(lb));
});

test('the words never start a swipe, a close or a zoom, and stand aside while zoomed', () => {
  assert.ok(lb.includes('target?.closest("button, .lb-zoom-rail, .lb-foot, .lb-text")) return;'), 'no drag starts on them');
  assert.ok(/closest\("\.lb-text"\) && zoom <= MIN_ZOOM\) return;\s*e\.preventDefault\(\);/.test(lb), 'the wheel scrolls them');
  assert.ok(/\.press-lightbox\.is-zoomed \.lb-text,\s*\.press-lightbox\.is-closing \.lb-text \{ opacity: 0; pointer-events: none; \}/.test(css));
  assert.ok(/\.lb-text \{[^}]*overflow-y: auto;[^}]*touch-action: pan-y;/.test(css), 'they scroll in their own box under a finger');
  assert.ok(/padding: [^;]*calc\(var\(--lb-foot-h, 46px\) \+ \d+px\);/.test(css), 'they stop above the foot, at its real height');
});

test('a closed viewer leaves no animation on the image to hide the next one', () => {
  const finish = lb.slice(lb.indexOf('function finishClose'), lb.indexOf('function close('));
  assert.ok(finish.includes('for (const a of parts.img.getAnimations()) a.cancel();'));
});

test('a caption headline is held to the cut Cinzel, and a caption to single lines', () => {
  assert.ok(/const plateHeads = titles\.flatMap\(t => \(t\.gallery \?\? \[\]\)\.flatMap\(g => g\.caption \? \[g\.caption\.headline\] : \[\]\)\);/.test(build));
  assert.ok(/\.\.\.plateHeads\]\)/.test(build), 'checked with the names');
  assert.ok(validate.includes('caption needs a single-line headline and body'));
});

test('a new opening stops every animation on the image, unhooked, so a running close cannot shut it', () => {
  const stop = lb.slice(lb.indexOf('function stopImgAnimations'), lb.indexOf('function finishClose'));
  assert.ok(/img\.getAnimations\(\)/.test(stop), 'every animation on the image, not only the last one kept');
  assert.ok(/a\.onfinish = null;\s*a\.oncancel = null;\s*a\.cancel\(\);/.test(stop), 'unhooked, then cancelled');
  const open = lb.slice(lb.indexOf('function openFrom'));
  assert.ok(/const p = ensureDialog\(\);\s*stopImgAnimations\(\);/.test(open), 'and so does every open');
});

test('the picture is no will-change layer: a zoom draws it afresh instead of stretching the 100% raster', () => {
  const css = readFileSync(join(root, 'src', 'press.css'), 'utf8');
  const rules = css.match(/[^{}]*\.lb-img[^{}]*\{[^}]*\}/g) || [];
  assert.ok(rules.length > 0, 'the picture has its rules');
  for (const r of rules) assert.ok(!/will-change:\s*transform/.test(r), `no will-change on the picture: ${r.trim().slice(0, 80)}`);
  assert.ok(!/will-change/.test(lb), 'nor set from the script');
});

/* Every picture the viewer opens has its sharp rendering, or the build refuses (owner, 2026-12-16:
 * "our skill just handles this, for all images in the click to zoom"). What would break silently:
 * a front put on the site by hand, or by a tool that forgot, zooming from the 1000-px page image. */
test('the build refuses a zoomable picture without its -hd.webp, and a spread under 4000 px', () => {
  assert.ok(/if \(!t\.coverHd && !t\.cover\.startsWith\("soon-"\)\) noZoom\.push/.test(build), 'every real front');
  assert.ok(/if \(!t\.backCoverHd\) noZoom\.push/.test(build), 'every back');
  assert.ok(/if \(!g\.hd\) noZoom\.push/.test(build), 'every plate and spread');
  assert.ok(/const SPREAD_HD_MIN = 4000;/.test(build) && /-spread-\/\.test\(g\.src\) && webpSize/.test(build), 'spreads big enough for 400%');
  assert.ok(/if \(noZoom\.length\) \{\s*throw new Error/.test(build), 'and it fails, naming the fix');
});

// The pager (syncCoverUI) writes the count, dots and label by hand, so the cover carousel must be
// a fresh DOM for each book: keyed by slug, or a hop reuses the last book's carousel, its count
// lies ("1 / 4" on Enoch's seven images) and a hop to a book of another count throws mid-render,
// the address changing and the page not (2026-12-16, the Hidden Books set panel).
test('the book cover carousel is keyed by the book, never reused across a hop', () => {
  assert.match(views, /import \{ keyed \} from "lit\/directives\/keyed\.js";/);
  assert.ok(views.includes('<div class="book-cover">${keyed(t.slug, slides.length > 1'));
  assert.ok(lb.includes('count.textContent ='), 'the pager still writes the count by hand');
});

test('stepping between lightbox images decodes first and fades without horizontal jumps', () => {
  const anim = lb.slice(lb.indexOf('function animateStep'), lb.indexOf('function goToIndex'));
  assert.ok(!anim.includes('translateX'), 'no sideways translateX jump when stepping with arrows');
  const go = lb.slice(lb.indexOf('function goToIndex'), lb.indexOf('function stepBy'));
  assert.ok(go.includes('pre.decode()'), 'next image is decoded off-screen before swapping img.src');
});

test('mobile lightbox handles two-finger pinch-zoom, touch pan, and double-tap natively in JS', () => {
  assert.ok(/\.lb-img \{[^}]*touch-action: none;/.test(css), 'lb-img yields multi-touch pointers instead of triggering broken viewport pinch-zoom');
  assert.ok(!/\.lb-img \{[^}]*touch-action: pinch-zoom;/.test(css));
  assert.ok(lb.includes('function beginPinch()'), 'two-finger pinch-zoom is anchored between fingertips');
  assert.ok(lb.includes('activePointers.size === 2'), 'pinch activates on two touch pointers');
  assert.ok(lb.includes('if (zoom > MIN_ZOOM)'), 'single-finger pan works for touch as well as mouse');
  assert.ok(lb.includes('gesturestart'), 'iOS Safari legacy gesture events are prevented on the dialog');
});

test('desktop click-and-drag panning after wheel zoom works across press, america, and oldworld without native image drag', () => {
  for (const [label, lbRel, cssRel] of [
    ['press', 'src/lightbox.ts', 'src/press.css'],
    ['america', 'america/src/lightbox.ts', 'america/src/site.css'],
    ['oldworld', 'oldworld/src/lightbox.ts', 'oldworld/src/site.css'],
  ]) {
    const lsrc = readFileSync(join(root, lbRel), 'utf8');
    const csrc = readFileSync(join(root, cssRel), 'utf8');
    assert.ok(lsrc.includes('draggable="false"'), `${label}: lb-img disables native HTML5 drag`);
    assert.ok(lsrc.includes('dialog.addEventListener("dragstart", e => e.preventDefault())'), `${label}: dragstart prevented on dialog`);
    assert.ok(lsrc.includes('if (e.pointerType !== "mouse")'), `${label}: touch activePointers never polluted by mouse pointers`);
    assert.ok(/\.lb-img \{[^}]*-webkit-user-drag:\s*none;/.test(csrc), `${label}: CSS sets -webkit-user-drag: none on .lb-img`);
    assert.ok(csrc.includes('.press-lightbox.is-panning .lb-img'), `${label}: CSS styles desktop grab/grabbing pan cursor`);
  }
});
