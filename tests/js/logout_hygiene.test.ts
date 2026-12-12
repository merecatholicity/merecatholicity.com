/* Finding 4: cross-tab logout, push ownership hygiene, and unconditional
 * credential cleanup across app/push.ts, app/appchrome.ts, app/shell.ts,
 * client/dm-crypto.ts, client/comments.ts, client/admin-core.ts, and
 * client/profile.ts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import * as api from '../../app/api.ts';
import * as store from '../../app/store.ts';
import * as transport from '../../app/transport.ts';
import {
  AUTH_CHANNEL,
  broadcastLogout,
  browserPushEnv,
  pushOwnerTag,
  sha256HexSync,
} from '../../app/push.ts';
import { clientModule, clientRoot } from '../_support/client.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');

function stripTs(src: string): string {
  const warn = process.emitWarning;
  process.emitWarning = () => {};
  try { return stripTypeScriptTypes(src, { mode: 'strip' }); }
  finally { process.emitWarning = warn; }
}

function makeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(seed));
  return {
    get length() { return map.size; },
    key(i: number) { return [...map.keys()][i] ?? null; },
    getItem(k: string) { return map.has(k) ? map.get(k)! : null; },
    setItem(k: string, v: string) { map.set(k, String(v)); },
    removeItem(k: string) { map.delete(k); },
    clear() { map.clear(); },
  };
}

class FakeBroadcastChannel {
  static buses = new Map<string, Set<FakeBroadcastChannel>>();
  name: string;
  listeners: Array<(ev: MessageEvent) => void> = [];
  closed = false;
  constructor(name: string) {
    this.name = name;
    let set = FakeBroadcastChannel.buses.get(name);
    if (!set) { set = new Set(); FakeBroadcastChannel.buses.set(name, set); }
    set.add(this);
  }
  addEventListener(type: string, fn: (ev: MessageEvent) => void) {
    if (type === 'message') this.listeners.push(fn);
  }
  postMessage(data: unknown) {
    if (this.closed) return;
    const set = FakeBroadcastChannel.buses.get(this.name);
    if (!set) return;
    for (const peer of set) {
      if (peer === this || peer.closed) continue;
      for (const fn of peer.listeners) fn({ data } as MessageEvent);
    }
  }
  close() {
    this.closed = true;
    FakeBroadcastChannel.buses.get(this.name)?.delete(this);
  }
}

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  value: string;
  href: string;
  type: string;
  disabled: boolean;
  open: boolean;
  children: FakeEl[];
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: (e: unknown) => void): void;
  dispatchEvent(ev: { type: string; preventDefault?: () => void }): boolean;
  querySelector(sel: string): FakeEl | null;
  querySelectorAll(sel: string): FakeEl[];
}

function makeFakeElement(tag: string, cls?: string | null, text?: string | number | null): FakeEl {
  const children: FakeEl[] = [];
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const attrs = new Map<string, string>();
  return {
    tagName: tag.toUpperCase(),
    className: cls || '',
    textContent: text != null ? String(text) : '',
    value: '',
    href: '',
    type: '',
    disabled: false,
    open: false,
    children,
    setAttribute(k: string, v: string) { attrs.set(k, v); },
    getAttribute(k: string) { return attrs.get(k) ?? null; },
    appendChild(c: FakeEl) { children.push(c); return c; },
    addEventListener(type: string, fn: (e: unknown) => void) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatchEvent(ev: { type: string; preventDefault?: () => void }) {
      for (const fn of listeners.get(ev.type) || []) fn(ev);
      return true;
    },
    querySelector(sel: string): FakeEl | null {
      const wantCls = sel.startsWith('.') ? sel.slice(1) : '';
      for (const c of children) {
        if (wantCls && String(c.className || '').split(/\s+/).includes(wantCls)) return c;
        if (typeof c.querySelector === 'function') {
          const hit = c.querySelector(sel);
          if (hit) return hit;
        }
      }
      return null;
    },
    querySelectorAll(sel: string): FakeEl[] {
      const out: FakeEl[] = [];
      const wantCls = sel.startsWith('.') ? sel.slice(1) : '';
      for (const c of children) {
        if (wantCls && String(c.className || '').split(/\s+/).includes(wantCls)) out.push(c);
        if (typeof c.querySelectorAll === 'function') out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
  };
}

function makeDomEnv() {
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  class FakeHTMLElement {
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    classList = { toggle() {}, add() {}, remove() {} };
    setAttribute() {}
    getAttribute() { return null; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    appendChild(n: unknown) { return n; }
    addEventListener() {}
    removeEventListener() {}
  }
  const doc = {
    documentElement: new FakeHTMLElement(),
    head: new FakeHTMLElement(),
    body: new FakeHTMLElement(),
    createElement: (tag: string) => makeFakeElement(tag),
    createElementNS: (_ns: string, tag: string) => makeFakeElement(tag),
    createTextNode: (t: string) => ({ textContent: t }),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener() {},
    dispatchEvent(ev: { type: string }) {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
      return true;
    },
  };
  const loc: { href: string; pathname: string; replace(u: string): void } = {
    href: 'https://merecatholicity.com/community.html',
    pathname: '/community.html',
    replace(u: string) { loc.href = u; },
  };
  const win: Record<string, unknown> = {
    __mcShell: true,
    document: doc,
    location: loc,
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = winListeners.get(type) || [];
      list.push(fn);
      winListeners.set(type, list);
    },
    removeEventListener() {},
    dispatchEvent(ev: unknown) {
      const e = ev as { type: string };
      for (const fn of winListeners.get(e.type) || []) fn(ev);
      return true;
    },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
  };
  const customElements = {
    defined: new Map<string, unknown>(),
    define(name: string, ctor: unknown) { this.defined.set(name, ctor); },
    get(name: string) { return this.defined.get(name); },
  };
  const AudioCtor = class { preload = ''; paused = true; src = ''; addEventListener() {}; };
  const htmlTag = (s: TemplateStringsArray, ...v: unknown[]) => ({ strings: s, values: v });
  return { win, doc, FakeHTMLElement, customElements, AudioCtor, htmlTag };
}

function loadAppChrome(env: ReturnType<typeof makeDomEnv>, getLs: () => Storage, getSs: () => Storage, getLoc: () => unknown) {
  let js = stripTs(read('app', 'appchrome.ts'));
  js = js.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
  js = js.replace(/\bexport\s+function\s+/g, 'function ');
  js = js.replace(/\bexport\s*\{[^}]*\};\s*/g, '');
  const fn = new Function(
    'window', 'document', 'HTMLElement', 'LitElement', 'html', 'customElements',
    'BroadcastChannel', 'localStorage', 'sessionStorage', 'location',
    'pushOwnerTag', 'broadcastLogout', 'urlBase64ToUint8Array', 'healPushSubscription', 'browserPushEnv',
    'ICON', 'TABS', 'McAppbar', 'McTabbar', 'activeTab', 'badgeCount', 'badgeLabel', 'badgeText',
    'mountBars', 'onCommunity', 'pageTitle', 'socialOn', 'visibleTabs', 'TAB_CHANGES',
    'mountLibrary', 'notifLabel', 'notifHref', 'tapExcursion', 'tapVerdict', 'tapEchoMs',
    'installArtWarm', 'HOME_PRESS', 'lastReadPos', 'mountLauncher',
    'return (function () { ' + js + '\nreturn { scrubLogoutStorage, McSettings }; })();',
  );
  // Pass dynamic getters via a small wrapper or re-bind localStorage/sessionStorage/location through a proxy-free getter in globalThis?
  // Note: `new Function` binds parameters by value, so we pass a live delegating Storage wrapper!
  const lsProxy = {
    get length() { return getLs().length; },
    key: (i: number) => getLs().key(i),
    getItem: (k: string) => getLs().getItem(k),
    setItem: (k: string, v: string) => getLs().setItem(k, v),
    removeItem: (k: string) => getLs().removeItem(k),
    clear: () => getLs().clear(),
  };
  const ssProxy = {
    get length() { return getSs().length; },
    key: (i: number) => getSs().key(i),
    getItem: (k: string) => getSs().getItem(k),
    setItem: (k: string, v: string) => getSs().setItem(k, v),
    removeItem: (k: string) => getSs().removeItem(k),
    clear: () => getSs().clear(),
  };
  const locProxy = {
    get href() { return (getLoc() as { href: string }).href; },
    set href(v: string) { (getLoc() as { href: string }).href = v; },
    get pathname() { return (getLoc() as { pathname: string }).pathname; },
    replace(v: string) { (getLoc() as { replace: (u: string) => void }).replace(v); },
  };
  const stub = () => {};
  return fn(
    env.win, env.doc, env.FakeHTMLElement, env.FakeHTMLElement, env.htmlTag, env.customElements,
    FakeBroadcastChannel, lsProxy, ssProxy, locProxy,
    pushOwnerTag, broadcastLogout, stub, stub, stub,
    {}, [], env.FakeHTMLElement, env.FakeHTMLElement, () => '', () => 0, () => '', () => '',
    stub, () => false, () => '', () => true, () => [], 'mc-tab',
    stub, () => '', () => '', () => 0, () => '', () => 0,
    stub, [], () => null, stub,
  ) as {
    scrubLogoutStorage: (s: Storage | null | undefined, ss?: Storage | null | undefined) => void;
    McSettings: { prototype: { performLogout: (this: { _pushSupported: () => boolean; _disablePush: (k: string) => Promise<void> }) => Promise<void> } };
  };
}

function loadShell(env: ReturnType<typeof makeDomEnv>, ls: Storage, onStoreForget?: () => void) {
  let js = stripTs(read('app', 'shell.ts'));
  js = js.replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
  js = js.replace(/^import\s+['"][^'"]+['"];\s*$/gm, '');
  js = js.replace(/\bexport\s+function\s+/g, 'function ');
  const noop = () => {};
  const storeObj = onStoreForget ? { ...store, forget() { onStoreForget(); store.forget(); } } : store;
  const fn = new Function(
    'window', 'document', 'HTMLElement', 'LitElement', 'html', 'customElements', 'Audio',
    'BroadcastChannel', 'localStorage',
    'store', 'api', 'transport', 'core',
    'installWireCheck', 'installLive', 'installCall', 'installPtr', 'installHaptic', 'installBadges',
    'installLazyViews', 'holdSection', 'installChrome', 'installPushHeal',
    'pushOwnerTag', 'broadcastLogout', 'AUTH_CHANNEL',
    js + '\nreturn { handleCrossTabLogout };',
  );
  return fn(
    env.win, env.doc, env.FakeHTMLElement, env.FakeHTMLElement, env.htmlTag, env.customElements, env.AudioCtor,
    FakeBroadcastChannel, ls,
    storeObj, api, transport, {},
    noop, noop, noop, noop, noop, noop,
    noop, () => () => true, () => ({ sync: noop, pending: noop, swap: noop }), noop,
    pushOwnerTag, broadcastLogout, AUTH_CHANNEL,
  ) as { handleCrossTabLogout: (win?: unknown) => void };
}

test('1. sha256HexSync and pushOwnerTag produce non-secret deterministic tags', () => {
  assert.equal(
    sha256HexSync('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    'matches FIPS 180-4 SHA-256 vector for "abc"',
  );
  const utf8 = 'catholicity-✝-ümlaut';
  assert.equal(sha256HexSync(utf8), createHash('sha256').update(utf8, 'utf8').digest('hex'));

  assert.equal(pushOwnerTag(''), '');
  const tagA = pushOwnerTag('secret-key-alpha-1234567890');
  const tagB = pushOwnerTag('secret-key-bravo-1234567890');
  assert.match(tagA, /^pt1:[0-9a-f]{32}$/);
  assert.equal(tagA, pushOwnerTag('secret-key-alpha-1234567890'), 'deterministic');
  assert.notEqual(tagA, tagB, 'distinct per key');
  assert.ok(!tagA.includes('secret-key-alpha'), 'never contains raw key');
  assert.equal(pushOwnerTag(tagA), tagA, 'idempotent on an existing pt1 tag');
});

test('2. browserPushEnv() immediately scrubs legacy raw keys from localStorage into non-secret tags', () => {
  const g = globalThis as Record<string, unknown>;
  const ls = makeStorage({
    'mc-comment-key': 'raw-active-key',
    'mc-push-owner': 'secret-raw-key',
    'mc-push-resub': 'secret-raw-key',
  });
  const prevLs = g.localStorage;
  g.localStorage = ls;
  try {
    const env = browserPushEnv();
    const expected = pushOwnerTag('secret-raw-key');
    assert.equal(env.owner(), expected);
    assert.equal(ls.getItem('mc-push-owner'), expected, 'raw mc-push-owner scrubbed on read');
    assert.equal(env.pending(), expected);
    assert.equal(ls.getItem('mc-push-resub'), expected, 'raw mc-push-resub scrubbed on read');

    env.setPending('another-raw-key');
    assert.equal(ls.getItem('mc-push-resub'), pushOwnerTag('another-raw-key'), 'setPending stores tag, never raw key');
    env.setPending('');
    assert.equal(ls.getItem('mc-push-resub'), null, 'setPending("") clears mc-push-resub');
  } finally {
    g.localStorage = prevLs;
  }
});

test('3. scrubLogoutStorage and performLogout clear credentials unconditionally even if push teardown throws or hangs', async () => {
  const env = makeDomEnv();
  let curLs = makeStorage();
  let curSs = makeStorage();
  let curLoc = { href: 'https://merecatholicity.com/admin.html', pathname: '/admin.html', replace(u: string) { this.href = u; } };
  const { scrubLogoutStorage, McSettings } = loadAppChrome(env, () => curLs, () => curSs, () => curLoc);

  const fakeLs = makeStorage({
    'mc-comment-key': 'secret-k',
    'mc-push-owner': 'pt1:0123456789abcdef0123456789abcdef',
    'mc-push-resub': 'pt1:0123456789abcdef0123456789abcdef',
    'mc-dm-unread': '4',
    'mc-notif-unread': '2',
    'mc-admin': '1',
    'mc-muted': '["a"]',
    'mc-my-id': 'abc',
    'mc-my-prof': '{"nick":"x"}',
    'mc-dm-verified': '["y"]',
    'mc-faith-v2': 'catholic',
    'mc-faith-d2': 'latin',
    'mc-key-nudged': '1',
    'mc-key-boots': '3',
    'mc-draft:page:/x.html': 'unsent',
    'mc-draft:dm:7': 'hello',
    'mc-theme': 'dark',
    'mc-readpos:/book.html': '42',
  });
  const fakeSs = makeStorage({ 'tab-secret': '1' });
  scrubLogoutStorage(fakeLs, fakeSs);
  for (const k of [
    'mc-comment-key', 'mc-push-owner', 'mc-push-resub', 'mc-dm-unread', 'mc-notif-unread',
    'mc-admin', 'mc-muted', 'mc-my-id', 'mc-my-prof', 'mc-dm-verified', 'mc-faith-v2',
    'mc-faith-d2', 'mc-key-nudged', 'mc-key-boots', 'mc-draft:page:/x.html', 'mc-draft:dm:7',
  ]) {
    assert.equal(fakeLs.getItem(k), null, `scrubLogoutStorage removes ${k}`);
  }
  assert.equal(fakeLs.getItem('mc-theme'), 'dark', 'preserves theme');
  assert.equal(fakeLs.getItem('mc-readpos:/book.html'), '42', 'preserves reading position');
  assert.equal(fakeSs.length, 0, 'clears sessionStorage');

  const g = globalThis as Record<string, unknown>;
  const prevBc = g.BroadcastChannel;
  g.BroadcastChannel = FakeBroadcastChannel;
  try {
  for (const mode of ['throws', 'hangs'] as const) {
    FakeBroadcastChannel.buses.clear();
    const rx = new FakeBroadcastChannel(AUTH_CHANNEL);
    const msgs: unknown[] = [];
    rx.addEventListener('message', (ev) => msgs.push(ev.data));

    curLs = makeStorage({
      'mc-comment-key': 'secret-k',
      'mc-push-owner': pushOwnerTag('secret-k'),
      'mc-push-resub': pushOwnerTag('secret-k'),
      'mc-admin': '1',
      'mc-my-id': 'abc',
      'mc-my-prof': '{}',
      'mc-draft:reply:1': 'draft',
    });
    curSs = makeStorage({ x: 'y' });
    curLoc = { href: 'https://merecatholicity.com/admin.html', pathname: '/admin.html', replace(u: string) { curLoc.href = u; } };
    let forgot = 0, liveDisabled = 0, purged = 0;
    env.win.mcStore = { forget() { forgot++; } };
    env.win.mcLive = { member: { disable() { liveDisabled++; } } };
    env.win.mcKit = { purgeAuth() { purged++; } };

    const fakeSettings = {
      _pushSupported: () => true,
      _disablePush: mode === 'throws'
        ? async () => { throw new Error('sw broken'); }
        : () => new Promise<void>(() => { /* intentionally hangs forever */ }),
    };

    const p = McSettings.prototype.performLogout.call(fakeSettings);

    // Credentials, store, live socket, mcKit, and BroadcastChannel MUST be cleared IMMEDIATELY
    // even before the push teardown finishes (crucial when _disablePush hangs!)
    assert.equal(curLs.getItem('mc-comment-key'), null, `${mode}: clears mc-comment-key immediately`);
    assert.equal(curLs.getItem('mc-push-owner'), null, `${mode}: clears mc-push-owner immediately`);
    assert.equal(curLs.getItem('mc-push-resub'), null, `${mode}: clears mc-push-resub immediately`);
    assert.equal(curLs.getItem('mc-admin'), null, `${mode}: clears mc-admin immediately`);
    assert.equal(curLs.getItem('mc-my-id'), null, `${mode}: clears mc-my-id immediately`);
    assert.equal(curLs.getItem('mc-my-prof'), null, `${mode}: clears mc-my-prof immediately`);
    assert.equal(curLs.getItem('mc-draft:reply:1'), null, `${mode}: clears mc-draft:* immediately`);
    assert.equal(curSs.length, 0, `${mode}: clears sessionStorage immediately`);
    assert.equal(forgot, 1, `${mode}: calls mcStore.forget()`);
    assert.equal(liveDisabled, 1, `${mode}: calls mcLive.member.disable()`);
    assert.equal(purged, 1, `${mode}: calls mcKit.purgeAuth()`);
    assert.equal(msgs.length, 1, `${mode}: broadcasts logout over mc-auth`);
    assert.equal((msgs[0] as { type: string }).type, 'logout');

    await p;
    assert.equal(curLoc.href, 'index.html', `${mode}: completes and navigates to index.html`);
    rx.close();
  }
  } finally {
    g.BroadcastChannel = prevBc;
  }
});

test('4. shell cross-tab logout & key getter, dmClearKeys zeroing, comments purgeAuth, and admin-core activeAdminKey guard', () => {
  const g = globalThis as Record<string, unknown>;
  const prevBc = g.BroadcastChannel;
  const prevLs = g.localStorage;
  g.BroadcastChannel = FakeBroadcastChannel;
  FakeBroadcastChannel.buses.clear();

  try {
    const env = makeDomEnv();
    const ls = makeStorage({ 'mc-comment-key': 'live-key-1234567890' });
    g.localStorage = ls;

    let forgot = 0, liveDisabled = 0, purged = 0, sheetClosed = 0;
    const badges: Array<[string, number]> = [];
    env.win.mcKit = { state: { key: 'live-key-1234567890' }, purgeAuth() { purged++; } };
    env.win.mcLive = { member: { disable() { liveDisabled++; } } };
    env.win.mcBadges = { set(w: string, n: number) { badges.push([w, n]); } };
    env.win.mcSheet = { close() { sheetClosed++; } };

    const shell = loadShell(env, ls, () => { forgot++; });

    // Key getter returns key while present in localStorage, and '' once removed even if mcKit.state.key is stale
    assert.equal(transport.freshParam('?'), '?fresh=1', 'freshParam sees key when present in localStorage');
    ls.removeItem('mc-comment-key');
    assert.equal(transport.freshParam('?'), '', 'freshParam returns empty when mc-comment-key is cleared even with stale mcKit.state.key');

    // BroadcastChannel logout on a sensitive page triggers cleanup and location.replace('index.html')
    let replaced = '';
    env.win.location = { pathname: '/admin.html', href: '/admin.html', replace(u: string) { replaced = u; } };
    broadcastLogout();
    assert.equal(forgot, 1);
    assert.equal(liveDisabled, 1);
    assert.deepEqual(badges, [['dm', 0], ['notif', 0]]);
    assert.equal(sheetClosed, 1);
    assert.equal(purged, 1);
    assert.equal(replaced, 'index.html', 'sensitive page redirects to index.html on cross-tab logout');

    // Non-sensitive page does not redirect on handleCrossTabLogout
    replaced = '';
    env.win.location = { pathname: '/community.html', href: '/community.html', replace(u: string) { replaced = u; } };
    shell.handleCrossTabLogout(env.win);
    assert.equal(replaced, '', 'community.html cleans up in place without redirect');

    // Storage event with mc-comment-key removed also invokes handleCrossTabLogout
    env.win.location = { pathname: '/profile.html', href: '/profile.html', replace(u: string) { replaced = u; } };
    (env.win.dispatchEvent as (e: unknown) => void)({ type: 'storage', key: 'mc-comment-key', newValue: null, oldValue: 'live-key-1234567890' });
    assert.equal(replaced, 'index.html', 'storage removal triggers cross-tab logout redirect on profile.html');

    // dmClearKeys zeroes _dmKP.secretKey bytes in place (loaded verbatim via stripTypeScriptTypes)
    const dmCryptoJs = stripTs(clientModule('dm-crypto'))
      .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
      .replace(/\bexport function installDmCrypto\b/, 'function installDmCrypto')
      .replace("import('../app/dm_pqc.ts')", 'Promise.resolve(null)');
    const cryptoState = { key: 'dm-secret-key-1234567890' };
    const secretBytes = new Uint8Array(32).fill(0x5a);
    let kpBuilds = 0;
    const fakeNacl = {
      hash: () => new Uint8Array(64).fill(7),
      box: {
        keyPair: {
          fromSecretKey: () => {
            kpBuilds++;
            return { publicKey: new Uint8Array(32).fill(1), secretKey: new Uint8Array(secretBytes) };
          },
        },
      },
    };
    const installDmCrypto = new Function('window', 'nacl', dmCryptoJs + '\nreturn installDmCrypto;')({ nacl: fakeNacl }, fakeNacl) as
      (b: Record<string, unknown>) => { bind: () => void; exports: { myDmKeypair: () => { secretKey: Uint8Array }; dmClearKeys: () => void } };
    const dmCrypto = installDmCrypto({ NACL_SRC: 'nacl.js', appConfirm: () => {}, el: makeFakeElement, state: cryptoState });
    dmCrypto.bind();
    const kp1 = dmCrypto.exports.myDmKeypair();
    assert.equal(kpBuilds, 1);
    assert.ok(kp1.secretKey.some((b) => b !== 0));
    dmCrypto.exports.dmClearKeys();
    assert.ok(kp1.secretKey.every((b) => b === 0), 'dmClearKeys overwrites secretKey bytes with zero');
    const kp2 = dmCrypto.exports.myDmKeypair();
    assert.equal(kpBuilds, 2, 'myDmKeypair derives fresh keypair after dmClearKeys');
    assert.notEqual(kp2, kp1);

    // admin-core activeAdminKey() blocks every moderation fetch when localStorage key is cleared
    let fetchCalls = 0;
    const adminJs = stripTs(clientModule('admin-core'))
      .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '')
      .replace(/\bexport function installAdminCore\b/, 'function installAdminCore');
    const installAdminCore = new Function(
      'window', 'document', 'fetch',
      adminJs + '\nreturn installAdminCore;',
    )(
      { mcCore: { authIsAdmin: () => true, authGate: () => 'pass' } },
      env.doc,
      async () => { fetchCalls++; return { ok: true, json: async () => ({ ok: true }) }; },
    ) as (b: Record<string, unknown>) => {
      bind: () => void;
      exports: {
        annotateMeta: (p: string) => void;
        buildFingerprint: (m: unknown, ids: unknown) => FakeEl;
        topicAdminItems: (t: unknown, cur: string, onErr: (m: string) => void) => FakeEl[];
      };
    };

    const liveStorageKey = '';
    const adminState = { key: 'stale-in-memory-admin-key', myAdmin: true, adminHint: true };
    const adminMod = installAdminCore({
      API: '/api/comments',
      CATS: [['pub', 'Public'], ['theo', 'Theology']],
      appConfirm: (_msg: string, _opts: unknown, cb: (ok: boolean) => void) => cb(true),
      authSig: () => ({}),
      catByKey: (k: string) => [k, k],
      el: makeFakeElement,
      fetchRetry: async () => { fetchCalls++; throw new Error('unexpected'); },
      getKey: () => liveStorageKey,
      isSharedV4Client: () => false,
      pageKey: () => '/test.html',
      postMenu: (opts: { items: FakeEl[] }) => { const d = makeFakeElement('div'); opts.items.forEach((i) => d.appendChild(i)); return d; },
      renderTrustLine: () => {},
      section: makeFakeElement('section'),
      skeleton: () => makeFakeElement('div'),
      stampFresh: () => {},
      state: adminState,
    });
    adminMod.bind();

    adminMod.exports.annotateMeta('/test.html');
    const fp = adminMod.exports.buildFingerprint({
      id: 1,
      author_hash: 'h1',
      ip: '198.51.100.1',
      locked: false,
      shadowbanned: false,
    }, { h1: [{ ip_display: '198.51.100.1', ip_key: '198.51.100.1', family: 4, banned: false }] });
    fp.open = true;
    fp.dispatchEvent({ type: 'toggle' });
    for (const a of fp.querySelectorAll('.trust-toggle')) {
      a.dispatchEvent({ type: 'click', preventDefault() {} });
    }
    const errMsgs: string[] = [];
    const items = adminMod.exports.topicAdminItems({ id: 9, title: 'Topic', sticky: false, locked: false, readonly: false }, 'pub', (m: string) => errMsgs.push(m));
    items[0].value = 'theo';
    items[0].dispatchEvent({ type: 'change' });
    items[1].dispatchEvent({ type: 'click', preventDefault() {} });
    assert.equal(fetchCalls, 0, 'zero moderation fetch() requests sent when localStorage key is absent');
    assert.equal(adminState.key, '', 'stale state.key cleared by activeAdminKey');
    assert.equal(adminState.myAdmin, false);
    assert.equal(adminState.adminHint, false);
    assert.ok(errMsgs.some((m) => m.includes('Signed out')), 'surfaces signed-out message on denied moderation');

    // Verify comments.ts purgeAuth wiring and clearKey cleanup
    const commentsSrc = clientRoot();
    const clearStart = commentsSrc.indexOf('function clearKey()');
    const clearEnd = commentsSrc.indexOf('function lastAdminAnswer()');
    const clearBody = commentsSrc.slice(clearStart, clearEnd);
    assert.ok(clearBody.includes("'mc-push-owner'") && clearBody.includes("'mc-push-resub'"));
    assert.match(clearBody, /mcLive\.member\.disable\(\)/);
    assert.match(clearBody, /mcBroadcastLogout\(\)/);

    const strippedComments = stripTs(commentsSrc);
    assert.match(strippedComments, /function purgeAuth\(\)/);
    assert.match(strippedComments, /purgeAuth:\s*purgeAuth/);

    // Verify profile.ts rotateKey writes pushOwnerTag rather than raw newKey
    const profileSrc = clientModule('profile');
    const rotBody = profileSrc.slice(profileSrc.indexOf('function rotateKey('), profileSrc.indexOf('function hideKeyBox'));
    assert.ok(rotBody.includes('window.mcPushOwnerTag'));
    assert.ok(!rotBody.includes('localStorage.setItem(k, newKey)'));
  } finally {
    g.BroadcastChannel = prevBc;
    g.localStorage = prevLs;
  }
});
