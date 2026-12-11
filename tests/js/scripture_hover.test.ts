/* Scripture hover tooltip lifecycle: clicking a verse link in the forum
 * soft-navigates to kjv.html (or douay-rheims.html) without firing mouseout on
 * the removed anchor, and tearing down mcBoot() aborts bootSig — detaching the
 * hover listeners. Without explicit dismiss + teardown cleanup, the fixed
 * .scripture-tip stayed appended to document.body and followed the reader
 * across the entire site. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

type FakeEl = {
  tagName: string;
  id: string;
  className: string;
  hidden: boolean;
  style: Record<string, string>;
  offsetWidth: number;
  offsetHeight: number;
  parentNode: FakeEl | null;
  children: FakeEl[];
  attrs: Record<string, string>;
  isConnected: boolean;
  _text: string;
  textContent: string;
  appendChild(child: FakeEl): FakeEl;
  removeChild(child: FakeEl): FakeEl;
  getAttribute(k: string): string | null;
  setAttribute(k: string, v: string): void;
  closest(sel: string): FakeEl | null;
  contains(node: FakeEl | null): boolean;
  getBoundingClientRect(): { left: number; top: number; bottom: number; right: number };
  getClientRects(): { left: number; top: number; bottom: number; right: number }[];
};

function makeFakeEl(tag: string): FakeEl {
  const el: FakeEl = {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    hidden: false,
    style: {},
    offsetWidth: 200,
    offsetHeight: 80,
    parentNode: null,
    children: [],
    attrs: {},
    isConnected: true,
    _text: '',
    get textContent(): string {
      if (this.children.length === 0) return this._text;
      return this.children.map((c) => c.textContent).join('');
    },
    set textContent(v: string) {
      this._text = String(v);
      this.children = [];
    },
    appendChild(child: FakeEl) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child: FakeEl) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    },
    getAttribute(k: string) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = String(v);
    },
    closest(sel: string) {
      if (sel === 'a.scripture-link') {
        let cur: FakeEl | null = this;
        while (cur) {
          if (cur.tagName === 'A' && cur.className.split(/\s+/).includes('scripture-link')) return cur;
          cur = cur.parentNode;
        }
      }
      return null;
    },
    contains(node: FakeEl | null) {
      let cur: FakeEl | null = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    getBoundingClientRect() {
      return { left: 40, top: 100, bottom: 120, right: 140 };
    },
    getClientRects() {
      return [{ left: 40, top: 100, bottom: 120, right: 140 }];
    },
  };
  return el;
}

function makeLink(slug = 'genesis', ch = '9', v1 = '27', v2 = '27', bible?: string): FakeEl {
  const a = makeFakeEl('a');
  a.className = 'body-link scripture-link';
  a.setAttribute('data-slug', slug);
  a.setAttribute('data-ch', ch);
  a.setAttribute('data-v1', v1);
  a.setAttribute('data-v2', v2);
  if (bible) a.setAttribute('data-bible', bible);
  return a;
}

const KJV_FIXTURE = {
  books: [
    {
      slug: 'genesis',
      name: 'Genesis',
      chapters: [
        [], [], [], [], [], [], [], [],
        Array.from({ length: 27 }, (_, i) => i === 26
          ? 'God shall enlarge Japheth, and he shall dwell in the tents of Shem; and Canaan shall be his servant.'
          : `Verse ${i + 1}.`),
      ],
    },
  ],
};

function installEnv(fetchImpl: (url: string) => Promise<{ json(): Promise<unknown> }>) {
  const docTarget = new EventTarget();
  const winTarget = new EventTarget();
  const head = makeFakeEl('head');
  const body = makeFakeEl('body');

  const fakeDoc = {
    head,
    body,
    createElement: (tag: string) => makeFakeEl(tag),
    createTextNode: (t: string) => {
      const n = makeFakeEl('#text');
      n._text = String(t);
      return n;
    },
    getElementById: (id: string) => head.children.find((c) => c.id === id) || null,
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
    dispatchEvent: docTarget.dispatchEvent.bind(docTarget),
  };
  const fakeWin = {
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: (q: string) => ({ matches: q === '(hover: hover)' }),
    mcAsset: (p: string) => p,
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
    dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
    mcRich: undefined as unknown,
  };

  Object.assign(globalThis, { document: fakeDoc, window: fakeWin, fetch: fetchImpl });
  return { fakeDoc, fakeWin, body };
}

function mouseEv(type: string, target: FakeEl, relatedTarget: FakeEl | null = null): Event {
  const ev = new Event(type);
  Object.defineProperties(ev, {
    target: { value: target },
    relatedTarget: { value: relatedTarget },
    clientX: { value: 60 },
    clientY: { value: 110 },
  });
  return ev;
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

test('scripture hover tip dismisses on click, mc-navigate, scroll, blur, Escape, and removes itself on bootSig abort', async () => {
  const drGate: { resolve: ((v: { json(): Promise<unknown> }) => void) | null } = { resolve: null };
  const { fakeDoc, fakeWin, body } = installEnv((url) => {
    if (url.includes('dr.json')) {
      return new Promise((res) => { drGate.resolve = res; });
    }
    return Promise.resolve({ json: () => Promise.resolve(KJV_FIXTURE) });
  });

  const richtextUrl = new URL('../../app/richtext.ts', import.meta.url).href;
  await import(richtextUrl);
  const rich = fakeWin.mcRich as { initScriptureHover(sig: AbortSignal): void };
  assert.ok(rich && typeof rich.initScriptureHover === 'function');

  const tips = () => body.children.filter((c) => c.className === 'scripture-tip');

  // 1. Hover shows tooltip with verse text
  const ctl1 = new AbortController();
  rich.initScriptureHover(ctl1.signal);
  const link = makeLink();
  fakeDoc.dispatchEvent(mouseEv('mouseover', link));
  await flush();
  assert.equal(tips().length, 1, 'tooltip appended to body');
  assert.equal(tips()[0].hidden, false, 'tooltip visible on hover');
  assert.match(tips()[0].textContent, /Genesis 9:27/);
  assert.match(tips()[0].textContent, /God shall enlarge Japheth/);

  // 2. Moving inside child of the same link does NOT hide it
  const inner = makeFakeEl('strong');
  link.appendChild(inner);
  fakeDoc.dispatchEvent(mouseEv('mouseout', link, inner));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(tips()[0].hidden, false, 'moving into child node keeps tooltip open');

  // 3. Clicking the link hides the tooltip immediately (before soft-nav teardown)
  fakeDoc.dispatchEvent(new Event('click'));
  assert.equal(tips()[0].hidden, true, 'click hides tooltip immediately');

  // 4. Re-hover, then soft navigation (mc-navigate) hides immediately
  fakeDoc.dispatchEvent(mouseEv('mouseover', link));
  await flush();
  assert.equal(tips()[0].hidden, false);
  fakeDoc.dispatchEvent(new Event('mc-navigate'));
  assert.equal(tips()[0].hidden, true, 'mc-navigate hides tooltip immediately');

  // 5. Re-hover, then pointerdown / scroll / blur / Escape each hide immediately
  for (const [label, fire] of [
    ['pointerdown', () => fakeDoc.dispatchEvent(new Event('pointerdown'))],
    ['scroll', () => fakeWin.dispatchEvent(new Event('scroll'))],
    ['blur', () => fakeWin.dispatchEvent(new Event('blur'))],
    ['Escape', () => {
      const ke = new Event('keydown');
      Object.defineProperty(ke, 'key', { value: 'Escape' });
      fakeDoc.dispatchEvent(ke);
    }],
  ] as const) {
    fakeDoc.dispatchEvent(mouseEv('mouseover', link));
    await flush();
    assert.equal(tips()[0].hidden, false, `visible before ${label}`);
    fire();
    assert.equal(tips()[0].hidden, true, `${label} hides tooltip immediately`);
  }

  // 6. Detaching the hovered anchor (e.g. live re-render) and moving over non-link hides tooltip
  fakeDoc.dispatchEvent(mouseEv('mouseover', link));
  await flush();
  assert.equal(tips()[0].hidden, false);
  link.isConnected = false;
  fakeDoc.dispatchEvent(mouseEv('mouseover', makeFakeEl('p')));
  assert.equal(tips()[0].hidden, true, 'detached anchor dismisses tooltip on next mouseover');
  link.isConnected = true;

  // 7. Boot teardown (signal abort) removes the tooltip node from document.body completely
  fakeDoc.dispatchEvent(mouseEv('mouseover', link));
  await flush();
  assert.equal(tips().length, 1);
  assert.equal(tips()[0].hidden, false);
  ctl1.abort();
  assert.equal(tips().length, 0, 'aborting bootSig removes .scripture-tip from document.body');

  // 8. In-flight Bible JSON fetch resolving AFTER click / abort never resurrects the tooltip
  const ctl2 = new AbortController();
  rich.initScriptureHover(ctl2.signal);
  const drLink = makeLink('genesis', '9', '27', '27', 'dr');
  fakeDoc.dispatchEvent(mouseEv('mouseover', drLink));
  fakeDoc.dispatchEvent(new Event('click'));
  ctl2.abort();
  assert.ok(drGate.resolve, 'dr.json fetch started');
  drGate.resolve({ json: () => Promise.resolve(KJV_FIXTURE) });
  await flush();
  assert.equal(tips().length, 0, 'stale fetch after click+abort does not append or show tooltip');
});
