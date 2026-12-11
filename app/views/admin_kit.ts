/* Admin UI kit (Admin UI S0, 2026-12-08, docs/architecture/ADMIN_UI.md).
   The closed primitive set (12 adm-* primitives), SettingsCard reactive
   controller with sessionStorage dirty-draft persistence (D5, honoring
   draft:false for credentials), ADMIN_CSS injection, and mountAdmin().
   Screen files import ONLY from here and admin_registry.ts. Zero `any`. */

import { html, nothing } from 'lit';
import type { LitElement, ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { mountView, pagerTpl, skelTpl } from './util.ts';
import { fetchRetry, stampFresh } from '../transport.ts';
import { findScreen } from './admin_registry.ts';
import type { AdminHubSpec, AdminScreenSpec } from './admin_registry.ts';

/* Guarded mount hook element (D7): attaches classic widgets (postMenu hold,
   attachAuthorPicker, fillBody) once on the parent element without importing
   lit/directives/ref.js (which would split lit-html/directive.js out of app.js
   into an eager shared chunk). Every callback guards itself with a flag on the
   target node so re-renders never pile listeners. */
if (typeof HTMLElement !== 'undefined' && typeof customElements !== 'undefined' && !customElements.get('mc-adm-hook')) {
  class McAdmHook extends HTMLElement {
    private _fn: ((host: HTMLElement) => void) | null = null;
    set fn(v: ((host: HTMLElement) => void) | null) {
      this._fn = v;
      if (this.isConnected && v && this.parentElement) v(this.parentElement);
    }
    get fn() { return this._fn; }
    connectedCallback() {
      if (this._fn && this.parentElement) this._fn(this.parentElement);
    }
  }
  customElements.define('mc-adm-hook', McAdmHook);
}

function admRef(fn: (host: HTMLElement) => void): TemplateResult {
  return html`<mc-adm-hook hidden .fn=${fn}></mc-adm-hook>`;
}

/* ---- Typed kit contract (zero `any`) ---- */

export interface AdminState {
  key: string;
  myHash: string;
  myAdmin: boolean;
  adminHint: boolean;
  profileLoaded: boolean;
}

export interface AuthorPickerHandle {
  hash: () => string;
  clear?: () => void;
}

export interface TopicAdminInput {
  id: number;
  title: string;
  sticky?: boolean | number;
  locked?: boolean | number;
  readonly?: boolean | number;
}

export interface AdminKit {
  state: AdminState;
  API: string;
  MERECAT_API: string;
  CATS?: ReadonlyArray<ReadonlyArray<string>>;
  isAdmin: () => boolean;
  onProfile: (cb: () => void) => void;
  blockedOut: (d: unknown) => boolean;
  displayName: (hash: string) => string;
  profileHref: (hash: string) => string;
  fmtDateTime: (epoch: number) => string;
  fmtTimeCompact?: (epoch: number) => string;
  fmtBytes?: (n: number) => string;
  catByKey?: (key: string) => ReadonlyArray<string> | undefined;
  go: (href: string, replace?: boolean) => void;
  appConfirm: (msg: string, opts: { okLabel?: string; danger?: boolean }, cb: (ok: boolean) => void) => void;
  postMenu: (opts: { items: ReadonlyArray<HTMLElement | null>; hold?: HTMLElement | null; onOpen?: () => void }) => HTMLElement;
  attachAuthorPicker?: (input: HTMLInputElement, actionLabel?: string) => AuthorPickerHandle;
  annotateProfileMeta?: (hash: string, host: HTMLElement) => void;
  wallMediaNode?: (mediaKey: string, post: unknown) => HTMLElement | null;
  dmTtlChoices?: () => ReadonlyArray<{ secs: number; label: string }>;
  topicAdminItems?: (topic: TopicAdminInput, curCat: string) => HTMLElement[];
  authorNode?: (hash: string, nick: string | null | undefined, withSub: boolean) => HTMLElement;
  stampFresh?: () => void;
  reroute?: () => void;
}

export interface AdminScreenElement extends HTMLElement {
  kit: AdminKit | null;
  param?: unknown;
}

export type WidgetCache = Map<string, HTMLElement>;
export function widgetCache(): WidgetCache {
  return new Map<string, HTMLElement>();
}

/* ---- ADMIN_CSS (theme custom properties only, zero hex, zero !important) ---- */

export const ADMIN_CSS = [
  '.adm{display:flex;flex-direction:column;gap:1.25rem;min-width:0;color:var(--ink)}',
  '.adm-head{display:flex;flex-direction:column;gap:.25rem;min-width:0}',
  '.adm-head-row{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:.75rem 1rem;min-width:0}',
  '.adm-head-text{flex:1 1 16rem;min-width:0}',
  '.adm-head-acts{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;flex:none}',
  '.adm-title{font-size:1.5rem;font-weight:500;line-height:1.25;margin:0;padding:0;border:0;color:var(--ink);overflow-wrap:anywhere}',
  '.adm-purpose{font-size:.925rem;line-height:1.45;color:var(--faint);margin:.25rem 0 0;overflow-wrap:anywhere}',
  '.adm-group{display:flex;flex-direction:column;gap:.5rem;min-width:0}',
  '.adm-group-title{font-size:.95rem;font-weight:600;line-height:1.3;margin:.25rem 0 0;color:var(--faint)}',
  '.adm-list{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--rule);border-radius:var(--radius-lg);overflow:hidden;min-width:0}',
  '.adm-card{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--rule);border-radius:var(--radius-lg);padding:1.25rem;min-width:0}',
  '.adm-card[data-kind="danger"]{border-color:color-mix(in srgb,var(--maroon) 45%,var(--rule))}',
  '.adm-card-head{display:flex;flex-direction:column;gap:.25rem;margin-bottom:.75rem;min-width:0}',
  '.adm-card-head-row{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem .75rem;min-width:0}',
  '.adm-card-title{font-size:1.05rem;font-weight:600;line-height:1.3;margin:0;color:var(--ink);overflow-wrap:anywhere}',
  '.adm-card-commit{font-size:.8125rem;color:var(--faint);margin:0;white-space:nowrap}',
  '.adm-card-help{font-size:.875rem;line-height:1.45;color:var(--faint);margin:0;overflow-wrap:anywhere}',
  '.adm-card-body{display:flex;flex-direction:column;gap:0;min-width:0}',
  '.adm-card-foot{margin-top:.75rem;padding-top:.625rem;border-top:1px solid color-mix(in srgb,var(--rule) 55%,transparent)}',
  '.adm-row{display:grid;grid-template-columns:minmax(7.5rem,1fr) minmax(0,auto);grid-template-areas:"main ctl" "more more" "err err";align-items:center;gap:.25rem 1rem;min-height:2.75rem;padding:.625rem 0;border-top:1px solid color-mix(in srgb,var(--rule) 55%,transparent);min-width:0}',
  '.adm-row:first-child{border-top:0;padding-top:0}',
  '.adm-row:last-child{padding-bottom:0}',
  '.adm-row-main{grid-area:main;display:flex;flex-direction:column;gap:.125rem;min-width:0;cursor:pointer}',
  '.adm-row[data-control="fact"] .adm-row-main{cursor:default}',
  '.adm-row-label{font-size:.95rem;font-weight:500;line-height:1.35;color:var(--ink);overflow-wrap:anywhere}',
  '.adm-row-help{font-size:.875rem;line-height:1.4;color:var(--faint);overflow-wrap:anywhere}',
  '.adm-row-ctl{grid-area:ctl;display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;justify-content:flex-end;min-width:0}',
  '.adm-row-more{grid-area:more;font-size:.875rem;color:var(--faint);margin-top:.25rem}',
  '.adm-row-more summary{cursor:pointer;color:var(--maroon);user-select:none}',
  '.adm-row-more p{margin:.35rem 0 0;line-height:1.45;overflow-wrap:anywhere}',
  '.adm-row-error{grid-area:err;font-size:.85rem;color:var(--maroon);margin:.25rem 0 0;line-height:1.35}',
  '.adm-row-error[hidden]{display:none}',
  '.adm-switch{appearance:none;-webkit-appearance:none;width:2.6rem;height:1.5rem;border-radius:999px;background:var(--rule);position:relative;cursor:pointer;flex:none;margin:0;border:0;transition:background 150ms ease}',
  '.adm-switch::after{content:"";position:absolute;top:.175rem;left:.175rem;width:1.15rem;height:1.15rem;border-radius:50%;background:var(--surface);transition:transform 150ms ease}',
  '.adm-switch:checked{background:var(--maroon)}',
  '.adm-switch:checked::after{transform:translateX(1.1rem)}',
  '.adm-switch:disabled{opacity:.5;cursor:not-allowed}',
  '.adm-switch:focus-visible{outline:2px solid var(--maroon);outline-offset:2px}',
  '.adm-num-wrap{display:inline-flex;align-items:center;gap:.4rem;min-width:0}',
  '.adm-input,.adm-textarea,.adm-select{font:inherit;font-size:.95rem;color:var(--ink);background:var(--bg);border:1px solid var(--rule);border-radius:var(--radius);padding:.45rem .65rem;min-height:2.5rem;max-width:100%;min-width:0;scroll-margin-bottom:6rem;transition:border-color 150ms ease,color 150ms ease}',
  '.adm-num{width:7rem;font-variant-numeric:tabular-nums;text-align:right}',
  '.adm-unit{font-size:.875rem;color:var(--faint);white-space:nowrap}',
  '.adm-textarea{width:100%;min-height:8rem;resize:vertical;line-height:1.45}',
  '.adm-row[data-control="text"][data-multiline="1"]{grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "ctl" "more" "err"}',
  '.adm-row[data-control="text"][data-multiline="1"] .adm-row-ctl{width:100%;justify-content:stretch}',
  '.adm-input:focus-visible,.adm-textarea:focus-visible,.adm-select:focus-visible{outline:2px solid var(--maroon);outline-offset:1px;border-color:var(--maroon)}',
  '.adm-input[aria-invalid="true"],.adm-textarea[aria-invalid="true"]{border-color:var(--maroon)}',
  '.adm-sel-host{display:inline-flex;align-items:center;min-width:0;max-width:100%}',
  '.adm-sel-host .mc-selbtn{min-height:2.5rem;border-radius:var(--radius);border:1px solid var(--rule);background:var(--bg);color:var(--ink);font:inherit;font-size:.95rem;padding:.45rem .75rem;max-width:100%}',
  '.adm-fact{font-size:.95rem;font-variant-numeric:tabular-nums;color:var(--ink);text-align:right;overflow-wrap:anywhere}',
  '.adm-savebar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem .75rem;margin-top:.85rem;padding-top:.75rem;border-top:1px solid var(--rule);min-width:0}',
  '.adm-savebar[data-dirty="1"]{position:sticky;bottom:calc(var(--mc-tabbar-h,0px) + env(safe-area-inset-bottom) + .5rem);background:var(--surface);margin:.85rem -1.25rem -1.25rem;padding:.75rem 1.25rem;border-bottom-left-radius:var(--radius-lg);border-bottom-right-radius:var(--radius-lg);z-index:5}',
  'html.mc-kb-open .adm-savebar{position:static}',
  '.adm-savebar-acts{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-left:auto}',
  '.adm-status{font-size:.875rem;line-height:1.4;color:var(--faint);margin:0;min-width:0;overflow-wrap:anywhere}',
  '.adm-status:empty{display:none}',
  '.adm-btn.btn{display:inline-flex;align-items:center;justify-content:center;gap:.35rem;min-width:0;min-height:2.5rem;padding:.45rem .9rem;border-radius:var(--radius);border:1px solid var(--rule);background:var(--surface);color:var(--ink);font:inherit;font-size:.925rem;line-height:1.25;cursor:pointer;text-decoration:none;transition:background 150ms ease,color 150ms ease,border-color 150ms ease}',
  '.adm-btn.btn[data-tone="primary"]{background:var(--accent-fill);border-color:var(--accent-fill);color:var(--accent-on)}',
  '.adm-btn.btn[data-tone="quiet"]{background:transparent;border-color:var(--rule);color:var(--ink)}',
  '.adm-btn.btn[data-tone="danger"]{background:transparent;border-color:var(--maroon);color:var(--maroon)}',
  '.adm-btn.btn[data-tone="danger"]:hover:not(:disabled){background:color-mix(in srgb,var(--maroon) 10%,transparent)}',
  '.adm-btn.btn:disabled{opacity:.5;cursor:not-allowed}',
  '.adm-btn.btn:focus-visible{outline:2px solid var(--maroon);outline-offset:2px}',
  '.adm-item{display:flex;align-items:center;justify-content:space-between;gap:.75rem 1rem;padding:.85rem 1rem;border-top:1px solid color-mix(in srgb,var(--rule) 55%,transparent);min-width:0;text-decoration:none;color:var(--ink);transition:background 150ms ease}',
  '.adm-card-body .adm-item{padding:.75rem 0}',
  '.adm-item:first-child{border-top:0}',
  '.adm-item-link:hover{background:color-mix(in srgb,var(--maroon) 5%,transparent);color:var(--ink)}',
  '.adm-item-main{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:.2rem}',
  '.adm-item-title{font-size:.975rem;font-weight:500;line-height:1.35;color:var(--ink);text-decoration:none;overflow-wrap:anywhere}',
  'a.adm-item-title:hover{color:var(--maroon)}',
  '.adm-link{color:var(--maroon);text-decoration:none}',
  '.adm-link:hover{text-decoration:underline}',
  '.adm-item-meta{font-size:.875rem;line-height:1.4;color:var(--faint);margin:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}',
  '.adm-item-body{font-size:.925rem;line-height:1.45;color:var(--ink-soft);margin:.25rem 0 0;overflow-wrap:anywhere}',
  '.adm-item-acts{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;flex:none}',
  '.adm-item-more{width:100%;margin-top:.5rem;min-width:0}',
  '.adm-item-more:empty{display:none}',
  '.adm-menu-slot{display:inline-flex;align-items:center}',
  '.adm-menu-item{display:flex;align-items:center;width:100%;text-align:left;font:inherit;font-size:.95rem;color:var(--ink);background:none;border:0;border-radius:var(--radius);padding:.55rem .7rem;cursor:pointer}',
  '.adm-menu-item.danger{color:var(--maroon)}',
  '.adm-pill{display:inline-flex;align-items:center;font-size:.8125rem;font-weight:500;line-height:1.2;padding:.2rem .6rem;border-radius:999px;white-space:nowrap;font-variant-numeric:tabular-nums}',
  '.adm-pill[data-tone="ok"]{color:var(--grade-y);background:color-mix(in srgb,var(--grade-y) 13%,transparent)}',
  '.adm-pill[data-tone="warn"]{color:var(--brown);background:color-mix(in srgb,var(--brown) 15%,transparent)}',
  '.adm-pill[data-tone="bad"]{color:var(--maroon);background:color-mix(in srgb,var(--maroon) 13%,transparent)}',
  '.adm-pill[data-tone="off"]{color:var(--faint);background:color-mix(in srgb,var(--faint) 13%,transparent)}',
  '.adm-add{display:flex;flex-wrap:wrap;align-items:flex-end;gap:.65rem;padding-bottom:.85rem;margin-bottom:.5rem;border-bottom:1px solid color-mix(in srgb,var(--rule) 55%,transparent);min-width:0}',
  '.adm-add-field{display:flex;flex-direction:column;gap:.25rem;flex:1 1 11rem;min-width:0}',
  '.adm-add-field label{font-size:.85rem;font-weight:500;color:var(--faint)}',
  '.adm-add-field .adm-input{width:100%}',
  '.adm-empty{font-size:.925rem;color:var(--faint);margin:.25rem 0;line-height:1.45}',
  '.adm-error{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;font-size:.925rem;color:var(--maroon);margin:.25rem 0;line-height:1.45}',
  '.adm-note{font-size:.875rem;line-height:1.5;color:var(--faint);margin:0;overflow-wrap:anywhere}',
  '.adm-danger-item{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;padding:.75rem 0;border-top:1px solid color-mix(in srgb,var(--rule) 55%,transparent);min-width:0}',
  '.adm-danger-item:first-child{border-top:0;padding-top:0}',
  '.adm-danger-item:last-child{padding-bottom:0}',
  '.adm-danger-main{flex:1 1 14rem;min-width:0}',
  '.adm-danger-title{font-size:.95rem;font-weight:600;color:var(--ink);margin:0}',
  '.adm-danger-desc{font-size:.875rem;line-height:1.4;color:var(--faint);margin:.2rem 0 0;overflow-wrap:anywhere}',
  '.adm-danger-acts{display:flex;flex-direction:column;align-items:flex-end;gap:.35rem;flex:none}',
  '.adm-meter{display:flex;flex-direction:column;gap:.35rem;padding:.7rem 0;border-top:1px solid color-mix(in srgb,var(--rule) 55%,transparent);min-width:0}',
  '.adm-meter:first-child{border-top:0;padding-top:0}',
  '.adm-meter:last-child{padding-bottom:0}',
  '.adm-meter-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem .75rem;min-width:0}',
  '.adm-meter-label{font-size:.95rem;font-weight:500;color:var(--ink);overflow-wrap:anywhere}',
  '.adm-meter-val{display:inline-flex;flex-wrap:wrap;align-items:center;gap:.45rem;font-size:.875rem;color:var(--faint);font-variant-numeric:tabular-nums}',
  '.adm-meter-bar{height:.45rem;border-radius:999px;background:color-mix(in srgb,var(--rule) 45%,transparent);overflow:hidden;width:100%}',
  '.adm-meter-fill{display:block;height:100%;border-radius:999px;background:var(--grade-y);transition:width 150ms ease}',
  '.adm-meter-fill[data-band="watch"]{background:var(--brown)}',
  '.adm-meter-fill[data-band="hot"],.adm-meter-fill[data-band="over"]{background:var(--maroon)}',
  '.adm-meter-fill[data-band="na"]{background:var(--faint)}',
  '.adm-meter-details{display:flex;flex-direction:column;gap:.15rem;padding-left:.75rem;border-left:2px solid color-mix(in srgb,var(--rule) 65%,transparent);margin-top:.15rem}',
  '.adm-meter-detail{font-size:.84rem;color:var(--faint);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
  '.adm-meter-note{font-size:.84rem;color:var(--faint);margin:0;overflow-wrap:anywhere}',
  '.adm-setup-list{margin:.5rem 0;padding-left:1.35rem;display:flex;flex-direction:column;gap:.45rem;font-size:.925rem;line-height:1.5;color:var(--ink)}',
  '.adm-setup-list code{font-size:.85em;padding:.1rem .35rem;border-radius:4px;background:var(--cream);overflow-wrap:anywhere}',
  '.adm-transcript{display:flex;flex-direction:column;gap:.85rem;min-width:0}',
  '.adm-turn{display:flex;flex-direction:column;gap:.35rem;padding:.85rem 1rem;border-radius:var(--radius);border:1px solid color-mix(in srgb,var(--rule) 65%,transparent);background:var(--bg);min-width:0}',
  '.adm-turn[data-role="user"]{background:var(--cream-2)}',
  '.adm-turn-who{font-size:.84rem;font-weight:600;color:var(--faint)}',
  '.adm-turn-body{font-size:.95rem;line-height:1.55;color:var(--ink);overflow-wrap:anywhere}',
  '.adm-turn-body p:first-child{margin-top:0}',
  '.adm-turn-body p:last-child{margin-bottom:0}',
  '.adm-turn-sources{font-size:.84rem;line-height:1.45;color:var(--faint);margin:.25rem 0 0;padding-top:.45rem;border-top:1px solid color-mix(in srgb,var(--rule) 45%,transparent);overflow-wrap:anywhere}',
  '.adm-pager{display:flex;flex-wrap:wrap;align-items:center;gap:.35rem;margin:.5rem 0 0;font-size:.925rem;font-variant-numeric:tabular-nums}',
  '.adm-pager a,.adm-pager strong{display:inline-flex;align-items:center;justify-content:center;min-width:2.2rem;min-height:2.2rem;padding:0 .5rem;border-radius:var(--radius);text-decoration:none}',
  '.adm-pager a{color:var(--ink);border:1px solid var(--rule)}',
  '.adm-pager strong{background:var(--accent-fill);color:var(--accent-on)}',
  '@media (max-width: 600px){' +
    '.adm{gap:1rem}' +
    '.adm-card{padding:1rem}' +
    '.adm-savebar[data-dirty="1"]{margin:.75rem -1rem -1rem;padding:.75rem 1rem}' +
    '.adm-row:not([data-control="switch"]){grid-template-columns:minmax(0,1fr);grid-template-areas:"main" "ctl" "more" "err"}' +
    '.adm-row:not([data-control="switch"]) .adm-row-ctl{width:100%;justify-content:flex-start}' +
    '.adm-row[data-control="fact"] .adm-fact{text-align:left}' +
    '.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-row-ctl{justify-content:stretch}' +
    '.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-input,.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-sel-host,.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-sel-host .mc-selbtn{width:100%}' +
    '.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-num-wrap{width:100%}' +
    '.adm-row:not([data-control="switch"]):not([data-control="fact"]) .adm-num{flex:1 1 auto;width:auto;text-align:left}' +
    '.adm-item{flex-direction:column;align-items:stretch}' +
    '.adm-item-main{flex:0 0 auto}' +
    '.adm-item-acts{justify-content:flex-start}' +
    '.adm-danger-item{flex-direction:column;align-items:stretch}' +
    '.adm-danger-acts{align-items:flex-start}' +
    '.adm-add{flex-direction:column;align-items:stretch}' +
    '.adm-add-field,.adm-danger-main{flex:0 0 auto}' +
  '}',
].join('\n');

export function ensureAdminCss(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById('mc-admin-css')) return;
  const st = document.createElement('style');
  st.id = 'mc-admin-css';
  st.textContent = ADMIN_CSS;
  document.head.appendChild(st);
}

/* ---- Time & quantity formatters ---- */

export function ago(secs: number): string {
  const n = Number(secs);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 90) return Math.round(n) + ' s ago';
  if (n < 5400) return Math.round(n / 60) + ' min ago';
  if (n < 172800) return Math.round(n / 3600) + ' h ago';
  return Math.round(n / 86400) + ' days ago';
}

export function fmtQty(n: number, unit: string): string {
  if (unit === 'bytes') {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + ' GB';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + ' MB';
    if (n >= 1e3) return (n / 1e3).toFixed(0) + ' KB';
    return n + ' B';
  }
  if (unit === 'gbs') return n.toLocaleString() + ' GB-s';
  const words: Record<string, string> = {
    req: 'requests',
    ops: 'operations',
    rows: 'rows',
    neurons: 'neurons',
    dims: 'dimensions',
    count: '',
  };
  const w = Object.prototype.hasOwnProperty.call(words, unit) ? words[unit] : unit;
  return n.toLocaleString() + (w ? ' ' + w : '');
}

/* ---- Primitive 10: adminRead / adminWrite ---- */

export interface AdminResult<T = Record<string, unknown>> {
  ok: boolean;
  data?: T;
  error?: string;
  denied?: boolean;
}

function apiBase(kit: AdminKit, api: 'comments' | 'merecat'): string {
  return api === 'merecat' ? kit.MERECAT_API : kit.API;
}

export async function adminRead<T extends { ok?: boolean; error?: string } = Record<string, unknown> & { ok?: boolean; error?: string }>(
  kit: AdminKit,
  path: string,
  body?: Record<string, unknown>,
  api: 'comments' | 'merecat' = 'comments',
): Promise<AdminResult<T>> {
  try {
    const res = await fetchRetry(
      apiBase(kit, api) + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: kit.state.key, ...(body || {}) }),
      },
      [1000, 3000],
    );
    const d = (await res.json()) as T;
    if (kit.blockedOut(d)) return { ok: false, error: 'Blocked' };
    if (!d || !d.ok) {
      if (d && d.error === 'No.') return { ok: false, denied: true, error: 'This page is for admins' };
      return { ok: false, error: (d && d.error) || 'Could not load' };
    }
    return { ok: true, data: d };
  } catch {
    return { ok: false, error: 'Check your connection and try again' };
  }
}

export async function adminWrite<T extends { ok?: boolean; error?: string } = Record<string, unknown> & { ok?: boolean; error?: string }>(
  kit: AdminKit,
  path: string,
  body?: Record<string, unknown>,
  api: 'comments' | 'merecat' = 'comments',
): Promise<AdminResult<T>> {
  try {
    const res = await fetchRetry(
      apiBase(kit, api) + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: kit.state.key, ...(body || {}) }),
      },
      [],
    );
    const d = (await res.json()) as T;
    if (kit.blockedOut(d)) return { ok: false, error: 'Blocked' };
    if (!d || !d.ok) {
      if (d && d.error === 'No.') return { ok: false, denied: true, error: 'This page is for admins' };
      return { ok: false, error: (d && d.error) || 'Request failed' };
    }
    if (kit.stampFresh) kit.stampFresh();
    else stampFresh();
    return { ok: true, data: d };
  } catch {
    return { ok: false, error: 'Check your connection and try again' };
  }
}

/* Hub live pills (D8): two cheap post-paint reads (/admin/health and /pending),
   never awaited by first paint, no poller. A failed read returns undefined so
   the hub renders no pill — the one sanctioned silent failure. */
export interface HubPillData {
  health?: { tone: PillTone; text: string };
  pending?: { tone: PillTone; text: string };
}

export function readHubPills(kit: AdminKit, onUpdate: (patch: HubPillData) => void): void {
  if (!kit.isAdmin()) return;
  void adminRead<{ ok: boolean; health?: { ok?: boolean } }>(kit, '/admin/health').then((r) => {
    if (!r.ok || !r.data?.health) return;
    const healthy = !!r.data.health.ok;
    onUpdate({ health: healthy ? { tone: 'ok', text: 'All well' } : { tone: 'warn', text: 'Needs a look' } });
  });
  void adminRead<{ ok: boolean; pending?: unknown[]; pending_wall?: unknown[] }>(kit, '/pending').then((r) => {
    if (!r.ok || !r.data) return;
    const n = (r.data.pending?.length || 0) + (r.data.pending_wall?.length || 0);
    onUpdate({ pending: { tone: n > 0 ? 'warn' : 'ok', text: n > 0 ? n + ' held' : 'Clear' } });
  });
}

/* ---- Gate & Primitive 1: adminPage ---- */

export function adminGate(kit: AdminKit, host: LitElement): 'ok' | 'wait' | 'no' {
  if (kit.isAdmin()) return 'ok';
  if (!kit.state.key || kit.state.profileLoaded) return 'no';
  kit.onProfile(() => host.requestUpdate());
  return 'wait';
}

export interface AdminPageOpts {
  title?: string;
  purpose?: string;
  headAction?: TemplateResult | typeof nothing;
  denied?: boolean;
}

export function adminPage(
  kit: AdminKit,
  host: LitElement,
  screen: AdminScreenSpec | AdminHubSpec,
  body: TemplateResult | typeof nothing | ReadonlyArray<TemplateResult | typeof nothing>,
  opts?: AdminPageOpts,
): TemplateResult {
  ensureAdminCss();
  const title = opts?.title || screen.title;
  const purpose = opts?.purpose || screen.purpose;
  if (typeof document !== 'undefined') {
    document.title = screen.id === 'hub' ? 'Administration | Mere Catholicity' : title + ' | Administration';
  }
  const up =
    screen.id === 'hub'
      ? nothing
      : screen.id === 'merecat-thread'
        ? html`<a class="mc-up" href="admin.html?merecatthreads=1">‹ merecat questions</a>`
        : html`<a class="mc-up" href="admin.html">‹ Administration</a>`;

  const g = opts?.denied ? 'no' : adminGate(kit, host);
  const inner =
    g === 'wait'
      ? loading()
      : g === 'no'
        ? empty('This page is for admins')
        : body;

  return html`<div class="adm" data-adm-screen=${screen.id} data-adm-kind=${screen.kind}>
    ${up}
    <header class="adm-head">
      <div class="adm-head-row">
        <div class="adm-head-text">
          <h1 class="adm-title">${title}</h1>
          <p class="adm-purpose">${purpose}</p>
        </div>
        ${g === 'ok' && opts?.headAction ? html`<div class="adm-head-acts">${opts.headAction}</div>` : nothing}
      </div>
    </header>
    ${inner}
  </div>`;
}

/* ---- Primitive 6: pill ---- */

export type PillTone = 'ok' | 'warn' | 'bad' | 'off';

export function pill(tone: PillTone, text: string): TemplateResult {
  return html`<span class="adm-pill" data-tone=${tone}>${text}</span>`;
}

/* ---- Primitive 7: States ---- */

export function loading(): TemplateResult {
  return skelTpl('short');
}

export function empty(text: string): TemplateResult {
  return html`<p class="adm-empty">${text}</p>`;
}

export function failed(text: string, onRetry: () => void): TemplateResult {
  return html`<p class="adm-error" role="alert">${text} ${button({ verb: 'Try again', tone: 'quiet', onPress: onRetry })}</p>`;
}

export function note(text: string | TemplateResult): TemplateResult {
  return html`<p class="adm-note">${text}</p>`;
}

/* ---- Primitive 9: button & act ---- */

export type ButtonTone = 'primary' | 'quiet' | 'danger';

export interface ButtonSpec {
  verb: string;
  tone?: ButtonTone;
  disabled?: boolean;
  busy?: boolean;
  type?: 'button' | 'submit';
  onPress?: (e: Event) => void;
}

export function button(spec: ButtonSpec): TemplateResult {
  const tone = spec.tone || 'quiet';
  return html`<button
    type=${spec.type || 'button'}
    class="btn adm-btn"
    data-tone=${tone}
    ?disabled=${!!(spec.disabled || spec.busy)}
    aria-busy=${spec.busy ? 'true' : nothing}
    @click=${spec.onPress || nothing}
  >${spec.busy ? html`<span class="mc-load-in" aria-hidden="true"></span>` : nothing}${spec.verb}</button>`;
}

export interface ActSpec<T = unknown> {
  verb: string;
  run: () => Promise<AdminResult<T>>;
  confirm?: string;
  okLabel?: string;
  danger?: boolean;
  onBusy?: (busy: boolean) => void;
  onStatus?: (msg: string) => void;
  okMessage?: string | ((data: T | undefined) => string);
  edgeNote?: boolean;
}

export function confirmAsync(
  kit: AdminKit,
  msg: string,
  opts: { okLabel?: string; danger?: boolean },
): Promise<boolean> {
  return new Promise((resolve) => {
    kit.appConfirm(msg, opts, (ok) => resolve(!!ok));
  });
}

export async function act<T = unknown>(
  kit: AdminKit,
  spec: ActSpec<T>,
): Promise<{ ok: boolean; cancelled?: boolean; data?: T; error?: string }> {
  if (spec.danger && !spec.confirm) {
    throw new Error('adm: danger action requires confirm');
  }
  if (spec.confirm) {
    const ok = await confirmAsync(kit, spec.confirm, {
      okLabel: spec.okLabel || spec.verb,
      danger: !!spec.danger,
    });
    if (!ok) return { ok: false, cancelled: true };
  }
  spec.onBusy?.(true);
  let res: AdminResult<T>;
  try {
    res = await spec.run();
  } catch {
    res = { ok: false, error: 'Check your connection and try again' };
  } finally {
    spec.onBusy?.(false);
  }
  if (res.ok) {
    const msg =
      typeof spec.okMessage === 'function'
        ? spec.okMessage(res.data)
        : spec.okMessage || (spec.edgeNote ? 'Saved — live for every reader within about five minutes' : 'Done');
    spec.onStatus?.(msg);
    return { ok: true, data: res.data };
  }
  const err = res.error
    ? 'Could not ' + spec.verb.toLowerCase() + ': ' + res.error
    : 'Could not ' + spec.verb.toLowerCase() + ' — check your connection';
  spec.onStatus?.(err);
  return { ok: false, error: res.error };
}

/* ---- Primitive 2: card (D4 card-scoped commit cue) ---- */

export type CardKind = 'settings' | 'list' | 'actions' | 'report' | 'read' | 'observe' | 'danger';

export interface CardSpec {
  title: string;
  help?: string;
  kind: CardKind;
  body: TemplateResult | typeof nothing | ReadonlyArray<TemplateResult | typeof nothing>;
  savebar?: TemplateResult | typeof nothing;
  status?: string;
}

export function card(spec: CardSpec): TemplateResult {
  const isActionCard = spec.kind === 'list' || spec.kind === 'actions' || spec.kind === 'danger';
  const showSavebar = spec.kind === 'settings' && !!spec.savebar && spec.savebar !== nothing;
  const showCommitCue = isActionCard && !showSavebar;
  return html`<section class="adm-card" data-kind=${spec.kind}>
    <header class="adm-card-head">
      <div class="adm-card-head-row">
        <h2 class="adm-card-title">${spec.title}</h2>
        ${showCommitCue ? html`<p class="adm-card-commit">Applies at once</p>` : nothing}
      </div>
      ${spec.help ? html`<p class="adm-card-help">${spec.help}</p>` : nothing}
    </header>
    <div class="adm-card-body">${spec.body}</div>
    ${showSavebar
      ? spec.savebar
      : spec.status
        ? html`<footer class="adm-card-foot"><p class="adm-status" role="status" aria-live="polite">${spec.status.endsWith('…') ? html`<span class="mc-load-in" aria-hidden="true"></span>` : nothing}${spec.status}</p></footer>`
        : nothing}
  </section>`;
}

/* ---- SettingsCard ReactiveController (D4 + D5 + D9 + #22 Note 1) ---- */

export interface FieldDef<V = unknown> {
  key: string;
  read?: (stored: Record<string, unknown>) => V;
  write?: (shown: V) => unknown;
  validate?: (shown: V) => string | null;
  confirmOff?: string;
  /* Defaults to true. Set false for credential-like fields (e.g. webhook URLs)
     so they never persist to sessionStorage (#22 Note 1). */
  draft?: boolean;
}

export interface SettingsCardConfig {
  screen: string;
  card: string;
  fields: ReadonlyArray<FieldDef>;
  save: (dirtySet: Record<string, unknown>) => Promise<AdminResult>;
  getHash: () => string;
  edgeNote?: boolean;
}

function sameVal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

export class SettingsCard implements ReactiveController {
  readonly host: ReactiveControllerHost;
  readonly screen: string;
  readonly cardId: string;
  readonly fields: ReadonlyArray<FieldDef>;
  readonly fieldMap: Map<string, FieldDef>;
  readonly widgetCache: WidgetCache = widgetCache();
  private readonly _save: (dirtySet: Record<string, unknown>) => Promise<AdminResult>;
  private readonly _getHash: () => string;
  private readonly _edgeNote: boolean;
  private readonly _rowValidators = new Map<string, (v: unknown) => string | null>();

  base: Record<string, unknown> = {};
  values: Record<string, unknown> = {};
  errors: Record<string, string> = {};
  status = '';
  saving = false;
  hydrated = false;
  restoredCount = 0;
  droppedCount = 0;

  constructor(host: ReactiveControllerHost, cfg: SettingsCardConfig) {
    this.host = host;
    this.screen = cfg.screen;
    this.cardId = cfg.card;
    this.fields = cfg.fields;
    this.fieldMap = new Map(cfg.fields.map((f) => [f.key, f]));
    this._save = cfg.save;
    this._getHash = cfg.getHash;
    this._edgeNote = cfg.edgeNote !== false;
    host.addController(this);
  }

  hostConnected(): void { /* draft hydration runs when server data arrives */ }
  hostDisconnected(): void { /* drafts already persisted on each edit */ }

  draftKey(): string | null {
    const hash = (this._getHash() || '').trim();
    const tag8 = hash.slice(0, 8);
    if (!tag8) return null;
    return 'mc-adm-draft:' + tag8 + ':' + this.screen + ':' + this.cardId;
  }

  private _readStorage(): { values: Record<string, unknown>; base: Record<string, unknown> } | null {
    const k = this.draftKey();
    if (!k || typeof sessionStorage === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem(k);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { values?: unknown; base?: unknown };
      if (!parsed || typeof parsed.values !== 'object' || !parsed.values || typeof parsed.base !== 'object' || !parsed.base) {
        return null;
      }
      return {
        values: parsed.values as Record<string, unknown>,
        base: parsed.base as Record<string, unknown>,
      };
    } catch {
      return null;
    }
  }

  registerValidator(key: string, fn: (v: unknown) => string | null): void {
    this._rowValidators.set(key, fn);
    if (this.hydrated && !sameVal(this.values[key], this.base[key])) {
      const err = this._validateField(key, this.values[key]);
      if (err) this.errors[key] = err;
      else delete this.errors[key];
    }
  }

  private _validateField(key: string, val: unknown): string | null {
    const rowFn = this._rowValidators.get(key);
    const f = this.fieldMap.get(key);
    return (rowFn ? rowFn(val) : null) || (f?.validate ? f.validate(val) : null);
  }

  private _writeStorage(): void {
    const k = this.draftKey();
    if (!k || typeof sessionStorage === 'undefined') return;
    const dirtyDraftValues: Record<string, unknown> = {};
    const dirtyDraftBase: Record<string, unknown> = {};
    let count = 0;
    for (const f of this.fields) {
      if (f.draft === false) continue;
      if (this.errors[f.key]) continue;
      if (!sameVal(this.values[f.key], this.base[f.key])) {
        dirtyDraftValues[f.key] = this.values[f.key];
        dirtyDraftBase[f.key] = this.base[f.key];
        count += 1;
      }
    }
    try {
      if (count === 0) sessionStorage.removeItem(k);
      else sessionStorage.setItem(k, JSON.stringify({ values: dirtyDraftValues, base: dirtyDraftBase }));
    } catch { /* storage full or private mode */ }
  }

  private _clearStorage(): void {
    const k = this.draftKey();
    if (!k || typeof sessionStorage === 'undefined') return;
    try { sessionStorage.removeItem(k); } catch { /* ignore */ }
  }

  hydrate(stored: Record<string, unknown>): void {
    const nextBase: Record<string, unknown> = {};
    for (const f of this.fields) {
      nextBase[f.key] = f.read ? f.read(stored) : stored[f.key];
    }
    this.base = nextBase;
    this.values = { ...nextBase };
    this.errors = {};
    this.restoredCount = 0;
    this.droppedCount = 0;
    this.status = '';
    this.hydrated = true;

    const draft = this._readStorage();
    if (draft) {
      let restored = 0;
      let dropped = 0;
      for (const f of this.fields) {
        if (f.draft === false) continue;
        if (!Object.prototype.hasOwnProperty.call(draft.values, f.key)) continue;
        const dv = draft.values[f.key];
        const db = draft.base[f.key];
        if (sameVal(dv, db)) continue;
        if (sameVal(db, this.base[f.key])) {
          this.values[f.key] = dv;
          const err = this._validateField(f.key, dv);
          if (err) this.errors[f.key] = err;
          restored += 1;
        } else {
          dropped += 1;
        }
      }
      this.restoredCount = restored;
      this.droppedCount = dropped;
      if (dropped > 0) {
        this.status = dropped === 1
          ? '1 change dropped: changed by another admin'
          : dropped + ' changes dropped: changed by another admin';
        this._writeStorage();
      }
    }
    this.host.requestUpdate();
  }

  get<V = unknown>(key: string): V {
    return this.values[key] as V;
  }

  set(key: string, val: unknown, rowValidate?: (v: unknown) => string | null): void {
    if (rowValidate) this._rowValidators.set(key, rowValidate);
    this.values[key] = val;
    this.restoredCount = 0;
    this.droppedCount = 0;
    const err = this._validateField(key, val);
    if (err) this.errors[key] = err;
    else delete this.errors[key];
    this._writeStorage();
    this.host.requestUpdate();
  }

  setError(key: string, msg: string | null): void {
    if (msg) this.errors[key] = msg;
    else delete this.errors[key];
    this.host.requestUpdate();
  }

  dirtyKeys(): string[] {
    const out: string[] = [];
    for (const f of this.fields) {
      if (!sameVal(this.values[f.key], this.base[f.key])) out.push(f.key);
    }
    return out;
  }

  get isDirty(): boolean {
    return this.dirtyKeys().length > 0;
  }

  get hasErrors(): boolean {
    return Object.keys(this.errors).length > 0;
  }

  discard(): void {
    this.values = { ...this.base };
    this.errors = {};
    this.restoredCount = 0;
    this.droppedCount = 0;
    this.status = '';
    this._clearStorage();
    this.host.requestUpdate();
  }

  async saveAll(kit: AdminKit): Promise<boolean> {
    if (this.saving) return false;
    const dirty = this.dirtyKeys();
    if (!dirty.length) return true;
    for (const k of dirty) {
      const err = this._validateField(k, this.values[k]);
      if (err) this.errors[k] = err;
      else delete this.errors[k];
    }
    if (this.hasErrors) {
      this.status = 'Fix the highlighted fields before saving';
      this.host.requestUpdate();
      return false;
    }

    /* Confirm-off check for site-wide kill switches turning off */
    const offMsgs: string[] = [];
    for (const k of dirty) {
      const f = this.fieldMap.get(k);
      if (f?.confirmOff && this.base[k] === true && this.values[k] === false) {
        offMsgs.push(f.confirmOff);
      }
    }
    if (offMsgs.length) {
      const ok = await confirmAsync(kit, offMsgs.join('\n\n'), { okLabel: 'Save', danger: true });
      if (!ok) return false;
    }

    const payload: Record<string, unknown> = {};
    for (const k of dirty) {
      const f = this.fieldMap.get(k);
      payload[k] = f?.write ? f.write(this.values[k]) : this.values[k];
    }

    this.saving = true;
    this.status = 'Saving…';
    this.host.requestUpdate();
    let res: AdminResult;
    try {
      res = await this._save(payload);
    } catch {
      res = { ok: false, error: 'Check your connection and try again' };
    } finally {
      this.saving = false;
    }

    if (res.ok) {
      for (const k of dirty) this.base[k] = this.values[k];
      this.restoredCount = 0;
      this.droppedCount = 0;
      this._clearStorage();
      this.status = this._edgeNote
        ? 'Saved — live for every reader within about five minutes'
        : 'Saved';
      this.host.requestUpdate();
      return true;
    }
    this.status = res.error
      ? 'Could not save: ' + res.error
      : 'Could not save — check your connection';
    this.host.requestUpdate();
    return false;
  }

  savebar(kit: AdminKit): TemplateResult {
    const n = this.dirtyKeys().length;
    const dirty = n > 0;
    const countLabel = n === 1 ? '1 unsaved change' : n + ' unsaved changes';
    let text: string;
    if (dirty) {
      if (this.restoredCount > 0 && !this.status) {
        text = (this.restoredCount === 1 ? '1 unsaved change restored' : this.restoredCount + ' unsaved changes restored');
      } else if (this.status) {
        text = countLabel + ' — ' + this.status;
      } else {
        text = countLabel;
      }
    } else {
      text = this.status || 'No unsaved changes';
    }
    return html`<footer class="adm-savebar" data-dirty=${dirty ? '1' : '0'}>
      <p class="adm-status" role="status" aria-live="polite">${this.saving || this.status.endsWith('…') ? html`<span class="mc-load-in" aria-hidden="true"></span>` : nothing}${text}</p>
      <div class="adm-savebar-acts">
        ${dirty ? button({ verb: 'Discard', tone: 'quiet', disabled: this.saving, onPress: () => this.discard() }) : nothing}
        ${button({
          verb: 'Save',
          tone: 'primary',
          disabled: !dirty || this.hasErrors || this.saving,
          busy: this.saving,
          onPress: () => { void this.saveAll(kit); },
        })}
      </div>
    </footer>`;
  }
}

/* ---- Primitive 3: Unified D3 Setting Rows ---- */

function rowId(sc: SettingsCard, key: string): string {
  return 'adm-' + sc.screen + '-' + sc.cardId + '-' + key.replace(/[^a-z0-9_-]/gi, '-');
}

function settingRowShell(
  control: 'switch' | 'number' | 'select' | 'text',
  id: string,
  label: string,
  help: string | undefined,
  more: string | undefined,
  err: string | undefined,
  ctl: TemplateResult | HTMLElement,
  multiline?: boolean,
): TemplateResult {
  const helpId = id + '-help';
  const errId = id + '-err';
  return html`<div class="adm-row" data-control=${control} data-multiline=${multiline ? '1' : nothing}>
    <label class="adm-row-main" for=${id}>
      <span class="adm-row-label">${label}</span>
      ${help ? html`<span class="adm-row-help" id=${helpId}>${help}</span>` : nothing}
    </label>
    <div class="adm-row-ctl">${ctl}</div>
    ${more ? html`<details class="adm-row-more"><summary>More</summary><p>${more}</p></details>` : nothing}
    <p class="adm-row-error" id=${errId} role="alert" ?hidden=${!err}>${err || ''}</p>
  </div>`;
}

export interface SwitchRowSpec {
  key: string;
  label: string;
  help?: string;
  more?: string;
  disabled?: boolean;
}

export function switchRow(sc: SettingsCard, spec: SwitchRowSpec): TemplateResult {
  const id = rowId(sc, spec.key);
  const val = !!sc.get(spec.key);
  const err = sc.errors[spec.key];
  const ctl = html`<input
    type="checkbox"
    role="switch"
    class="adm-switch"
    id=${id}
    aria-describedby=${spec.help ? id + '-help' : nothing}
    .checked=${val}
    ?disabled=${!!spec.disabled || sc.saving}
    @change=${(e: Event) => { sc.set(spec.key, (e.target as HTMLInputElement).checked); }}
  >`;
  return settingRowShell('switch', id, spec.label, spec.help, spec.more, err, ctl);
}

export interface NumberRowSpec {
  key: string;
  label: string;
  help?: string;
  more?: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  range?: readonly [number, number];
  clamp?: (n: number) => number;
  inherit?: { from: () => number | null | undefined };
  disabled?: boolean;
}

export function numberRow(sc: SettingsCard, spec: NumberRowSpec): TemplateResult {
  const id = rowId(sc, spec.key);
  const raw = sc.get(spec.key);
  const val = raw == null ? '' : String(raw);
  const err = sc.errors[spec.key];
  const lo = spec.range ? spec.range[0] : spec.min;
  const hi = spec.range ? spec.range[1] : spec.max;
  const inheritVal = spec.inherit ? spec.inherit.from() : null;
  const placeholder = spec.inherit && inheritVal != null ? 'Inherits ' + inheritVal : '';

  const validateNum = (v: unknown): string | null => {
    const s = String(v == null ? '' : v).trim();
    if (s === '') {
      if (spec.inherit) return null;
      return 'Enter a number';
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return 'Enter a valid number';
    if (lo != null && n < lo) return 'Must be at least ' + lo + (spec.unit ? ' ' + spec.unit : '');
    if (hi != null && n > hi) return 'Must be at most ' + hi + (spec.unit ? ' ' + spec.unit : '');
    if (spec.clamp && spec.clamp(n) !== n) {
      const c = spec.clamp(n);
      return 'Must be ' + (n < c ? 'at least ' : 'at most ') + c + (spec.unit ? ' ' + spec.unit : '');
    }
    return null;
  };
  sc.registerValidator(spec.key, validateNum);
  const liveErr = sc.errors[spec.key];

  const ctl = html`<span class="adm-num-wrap">
    <input
      type="number"
      inputmode="numeric"
      class="adm-input adm-num"
      id=${id}
      aria-describedby=${spec.help ? id + '-help' : nothing}
      aria-invalid=${liveErr ? 'true' : nothing}
      min=${lo != null ? String(lo) : nothing}
      max=${hi != null ? String(hi) : nothing}
      step=${spec.step != null ? String(spec.step) : nothing}
      placeholder=${placeholder || nothing}
      .value=${val}
      ?disabled=${!!spec.disabled || sc.saving}
      @input=${(e: Event) => {
        const str = (e.target as HTMLInputElement).value;
        sc.set(spec.key, str === '' ? '' : str, validateNum);
      }}
    >
    ${spec.unit ? html`<span class="adm-unit">${spec.unit}</span>` : nothing}
  </span>`;
  return settingRowShell('number', id, spec.label, spec.help, spec.more, liveErr, ctl);
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectRowSpec {
  key: string;
  label: string;
  help?: string;
  more?: string;
  options: ReadonlyArray<SelectOption>;
  disabled?: boolean;
}

type SheetSelect = HTMLSelectElement & { __mcHandle?: { refresh: () => void }; __mcBtn?: HTMLButtonElement; __admOptSig?: string };

export function selectRow(sc: SettingsCard, spec: SelectRowSpec): TemplateResult {
  const id = rowId(sc, spec.key);
  const curVal = String(sc.get(spec.key) ?? '');
  const err = sc.errors[spec.key];
  const cacheKey = 'select:' + spec.key;

  let host = sc.widgetCache.get(cacheKey);
  let sel: SheetSelect;
  if (!host) {
    host = document.createElement('div');
    host.className = 'adm-sel-host';
    sel = document.createElement('select') as SheetSelect;
    sel.className = 'adm-select';
    sel.id = id;
    sel.setAttribute('aria-label', spec.label);
    if (spec.help) sel.setAttribute('aria-describedby', id + '-help');
    sel.addEventListener('change', () => {
      sc.set(spec.key, sel.value);
    });
    host.appendChild(sel);
    sc.widgetCache.set(cacheKey, host);
  } else {
    sel = host.querySelector('select') as SheetSelect;
  }

  const optSig = spec.options.map((o) => o.value + ':' + o.label + ':' + (o.disabled ? '1' : '0')).join('|');
  if (sel.__admOptSig !== optSig) {
    sel.textContent = '';
    for (const o of spec.options) {
      const op = document.createElement('option');
      op.value = o.value;
      op.textContent = o.label;
      if (o.disabled) op.disabled = true;
      sel.appendChild(op);
    }
    sel.__admOptSig = optSig;
  }
  sel.value = curVal;
  sel.disabled = !!spec.disabled || sc.saving;
  if (typeof window !== 'undefined' && window.mcSelectSheet) {
    if (!sel.__mcHandle) window.mcSelectSheet(sel);
    else sel.__mcHandle.refresh();
  }
  if (sel.__mcBtn) sel.__mcBtn.disabled = sel.disabled;

  return settingRowShell('select', id, spec.label, spec.help, spec.more, err, host);
}

export interface TextRowSpec {
  key: string;
  label: string;
  help?: string;
  more?: string;
  type?: 'text' | 'email' | 'url' | 'textarea';
  placeholder?: string;
  maxLength?: number;
  rows?: number;
  validate?: (v: string) => string | null;
  disabled?: boolean;
}

export function textRow(sc: SettingsCard, spec: TextRowSpec): TemplateResult {
  const id = rowId(sc, spec.key);
  const val = String(sc.get(spec.key) ?? '');
  const multiline = spec.type === 'textarea';
  const vfn = spec.validate ? (v: unknown) => spec.validate!(String(v ?? '')) : undefined;
  if (vfn) sc.registerValidator(spec.key, vfn);
  const err = sc.errors[spec.key];
  const ctl = multiline
    ? html`<textarea
        class="adm-textarea"
        id=${id}
        rows=${spec.rows || 8}
        maxlength=${spec.maxLength || nothing}
        placeholder=${spec.placeholder || nothing}
        aria-describedby=${spec.help ? id + '-help' : nothing}
        aria-invalid=${err ? 'true' : nothing}
        .value=${val}
        ?disabled=${!!spec.disabled || sc.saving}
        @input=${(e: Event) => { sc.set(spec.key, (e.target as HTMLTextAreaElement).value, vfn); }}
      ></textarea>`
    : html`<input
        type=${spec.type || 'text'}
        class="adm-input"
        id=${id}
        maxlength=${spec.maxLength || nothing}
        placeholder=${spec.placeholder || nothing}
        aria-describedby=${spec.help ? id + '-help' : nothing}
        aria-invalid=${err ? 'true' : nothing}
        .value=${val}
        ?disabled=${!!spec.disabled || sc.saving}
        @input=${(e: Event) => { sc.set(spec.key, (e.target as HTMLInputElement).value, vfn); }}
      >`;
  return settingRowShell('text', id, spec.label, spec.help, spec.more, err, ctl, multiline);
}

export interface FactRowSpec {
  label: string;
  value: string | TemplateResult;
  help?: string;
  more?: string;
  pill?: TemplateResult | typeof nothing;
}

export function factRow(spec: FactRowSpec): TemplateResult {
  return html`<div class="adm-row" data-control="fact">
    <span class="adm-row-main">
      <span class="adm-row-label">${spec.label}</span>
      ${spec.help ? html`<span class="adm-row-help">${spec.help}</span>` : nothing}
    </span>
    <div class="adm-row-ctl">
      ${spec.pill || nothing}
      <output class="adm-fact">${spec.value === 'Loading' ? html`<span class="mc-load-in" aria-hidden="true"></span>Loading` : spec.value}</output>
    </div>
    ${spec.more ? html`<details class="adm-row-more"><summary>More</summary><p>${spec.more}</p></details>` : nothing}
  </div>`;
}

/* ---- Primitive 4: item (D7 cached postMenu + guarded ref() hold) ---- */

export interface ItemMenuAct {
  label: string;
  danger?: boolean;
  confirm?: string;
  okLabel?: string;
  onPress: () => void | Promise<void>;
}

export interface ItemSpec {
  key: string;
  title: string;
  href?: string;
  meta?: string | TemplateResult;
  body?: string | TemplateResult;
  pill?: TemplateResult | typeof nothing;
  verb?: ButtonSpec;
  menu?: ReadonlyArray<ItemMenuAct | HTMLElement | null>;
  kit?: AdminKit;
  cache?: WidgetCache;
  more?: TemplateResult | typeof nothing;
}

type AdmItemRow = HTMLElement & { __admMenuKey?: string; __admMenuWrap?: HTMLElement };

function buildMenuItems(kit: AdminKit, items: ReadonlyArray<ItemMenuAct | HTMLElement | null>): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const it of items) {
    if (!it) continue;
    if (typeof HTMLElement !== 'undefined' && it instanceof HTMLElement) {
      out.push(it);
      continue;
    }
    const actSpec = it as ItemMenuAct;
    if (actSpec.danger && !actSpec.confirm) {
      throw new Error('adm: danger menu item requires confirm');
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'adm-menu-item' + (actSpec.danger ? ' danger' : '');
    btn.textContent = actSpec.label;
    btn.addEventListener('click', () => {
      if (actSpec.confirm) {
        kit.appConfirm(
          actSpec.confirm,
          { okLabel: actSpec.okLabel || actSpec.label, danger: !!actSpec.danger },
          (ok) => { if (ok) void actSpec.onPress(); },
        );
      } else {
        void actSpec.onPress();
      }
    });
    out.push(btn);
  }
  return out;
}

export function item(spec: ItemSpec): TemplateResult {
  const hasMenu = !!(spec.menu && spec.menu.some(Boolean) && spec.kit?.postMenu);
  const plainMeta = spec.meta == null || typeof spec.meta === 'string';
  const asLink = !!spec.href && plainMeta && !spec.verb && !hasMenu && !spec.body && !spec.more;

  if (asLink) {
    return html`<a class="adm-item adm-item-link" href=${spec.href!}>
      <div class="adm-item-main">
        <span class="adm-item-title">${spec.title}</span>
        ${spec.meta ? html`<p class="adm-item-meta">${spec.meta}</p>` : nothing}
      </div>
      ${spec.pill && spec.pill !== nothing ? html`<div class="adm-item-acts">${spec.pill}</div>` : nothing}
    </a>`;
  }

  /* D7: arm postMenu/armHold AT MOST ONCE per row DOM element (!row.__admMenuWrap).
     When Lit reuses the same DOM row for a different key (after deleting or
     approving an earlier item), swap .comment-menu-pop's children in place so
     postMenu's live childNodes read shows the new item's acts without ever
     piling a second armHold listener onto the row. */
  const mountMenu = hasMenu
    ? (el: HTMLElement) => {
        const row = el as AdmItemRow;
        if (row.__admMenuKey === spec.key) return;
        const slot = row.querySelector('.adm-menu-slot');
        if (!slot) return;
        const nodes = buildMenuItems(spec.kit!, spec.menu!);
        let wrap = row.__admMenuWrap;
        if (!wrap) {
          wrap = spec.kit!.postMenu({ items: nodes, hold: row });
          row.__admMenuWrap = wrap;
        } else {
          const pop = wrap.querySelector('.comment-menu-pop');
          if (pop) {
            pop.textContent = '';
            for (const n of nodes) pop.appendChild(n);
          }
        }
        row.__admMenuKey = spec.key;
        spec.cache?.set('menu:' + spec.key, wrap);
        if (wrap.parentNode !== slot) {
          slot.textContent = '';
          slot.appendChild(wrap);
        }
      }
    : undefined;

  return html`<div class="adm-item">
    <div class="adm-item-main">
      ${spec.href
        ? html`<a class="adm-item-title" href=${spec.href}>${spec.title}</a>`
        : html`<span class="adm-item-title">${spec.title}</span>`}
      ${spec.meta ? html`<p class="adm-item-meta">${spec.meta}</p>` : nothing}
      ${spec.body ? html`<div class="adm-item-body">${spec.body}</div>` : nothing}
    </div>
    ${spec.pill || spec.verb || hasMenu
      ? html`<div class="adm-item-acts">
          ${spec.pill || nothing}
          ${spec.verb ? button(spec.verb) : nothing}
          ${hasMenu ? html`<span class="adm-menu-slot"></span>` : nothing}
        </div>`
      : nothing}
    ${spec.more ? html`<div class="adm-item-more">${spec.more}</div>` : nothing}
    ${mountMenu ? admRef(mountMenu) : nothing}
  </div>`;
}

/* ---- Primitive 5: addForm ---- */

export interface AddFormField {
  key: string;
  label: string;
  placeholder?: string;
  type?: 'text' | 'email' | 'url';
  picker?: 'member';
  pickerLabel?: string;
  maxLength?: number;
}

export interface AddFormSpec {
  id: string;
  kit: AdminKit;
  fields: ReadonlyArray<AddFormField>;
  verb: string;
  busy?: boolean;
  onSubmit: (values: Record<string, string>, picker?: AuthorPickerHandle | null) => void | Promise<void>;
}

type PickedInput = HTMLInputElement & { __admPicker?: AuthorPickerHandle };

export function addForm(spec: AddFormSpec): TemplateResult {
  let activePicker: AuthorPickerHandle | null = null;
  const onSubmit = (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const vals: Record<string, string> = {};
    for (const f of spec.fields) {
      const inp = form.querySelector<HTMLInputElement>('[name="' + f.key + '"]');
      vals[f.key] = inp ? inp.value : '';
      if (f.picker === 'member' && inp && (inp as PickedInput).__admPicker) {
        activePicker = (inp as PickedInput).__admPicker || null;
      }
    }
    void spec.onSubmit(vals, activePicker);
  };

  return html`<form class="adm-add" @submit=${onSubmit}>
    ${spec.fields.map((f) => {
      const fid = 'adm-add-' + spec.id + '-' + f.key;
      const attach = f.picker === 'member'
        ? (fieldEl: HTMLElement) => {
            const inp = fieldEl.querySelector('input') as PickedInput | null;
            if (!inp || inp.__admPicker || !spec.kit.attachAuthorPicker) return;
            inp.__admPicker = spec.kit.attachAuthorPicker(inp, f.pickerLabel || 'member');
          }
        : undefined;
      return html`<div class="adm-add-field">
        <label for=${fid}>${f.label}</label>
        <input
          type=${f.type || 'text'}
          class="adm-input"
          id=${fid}
          name=${f.key}
          placeholder=${f.placeholder || nothing}
          maxlength=${f.maxLength || nothing}
          ?disabled=${!!spec.busy}
        >
        ${attach ? admRef(attach) : nothing}
      </div>`;
    })}
    ${button({ verb: spec.verb, tone: 'primary', type: 'submit', busy: spec.busy })}
  </form>`;
}

/* ---- Primitive 8: dangerZone ---- */

export interface DangerItemSpec {
  title: string;
  consequence: string;
  verb: string;
  confirm: string;
  okLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  disabledWhileDirty?: SettingsCard;
  status?: string;
  run: () => Promise<AdminResult>;
  onBusy?: (busy: boolean) => void;
  onStatus?: (msg: string) => void;
  okMessage?: string | ((data: unknown) => string);
}

export function dangerZone(kit: AdminKit, items: ReadonlyArray<DangerItemSpec>): TemplateResult {
  return card({
    kind: 'danger',
    title: 'Danger zone',
    body: items.map((it) => {
      const dirtyBlocked = !!it.disabledWhileDirty?.isDirty;
      const disabled = !!it.disabled || dirtyBlocked || !!it.busy;
      return html`<div class="adm-danger-item">
        <div class="adm-danger-main">
          <h3 class="adm-danger-title">${it.title}</h3>
          <p class="adm-danger-desc">${it.consequence}${dirtyBlocked ? ' Save or discard your changes above first.' : ''}</p>
        </div>
        <div class="adm-danger-acts">
          ${button({
            verb: it.verb,
            tone: 'danger',
            disabled,
            busy: it.busy,
            onPress: () => {
              void act(kit, {
                verb: it.verb,
                danger: true,
                confirm: it.confirm,
                okLabel: it.okLabel || it.verb,
                run: it.run,
                onBusy: it.onBusy,
                onStatus: it.onStatus,
                okMessage: it.okMessage,
              });
            },
          })}
          ${it.status ? html`<p class="adm-status" role="status" aria-live="polite">${it.status}</p>` : nothing}
        </div>
      </div>`;
    }),
  });
}

/* ---- Primitive 11: meterRow ---- */

export interface MeterDetail {
  label: string;
  used: number;
  limit?: number;
  pct?: number | null;
}

export interface MeterRowSpec {
  id: string;
  product: string;
  label: string;
  used?: number;
  limit?: number | null;
  unit?: string;
  pct?: number | null;
  band?: string;
  note?: string;
  error?: string;
  detail?: ReadonlyArray<MeterDetail>;
  declared?: boolean;
}

function bandPill(band: string | undefined, pct: number | null | undefined, declared?: boolean): TemplateResult | typeof nothing {
  if (declared) return nothing;
  if (band === 'over' || (pct != null && pct >= 100)) return pill('bad', 'Over limit');
  if (band === 'hot' || (pct != null && pct >= 80)) return pill('warn', 'Near limit');
  return nothing;
}

export function meterRow(r: MeterRowSpec): TemplateResult {
  if (r.error) {
    return html`<div class="adm-meter" data-band="na">
      <div class="adm-meter-head">
        <span class="adm-meter-label">${r.label}</span>
        <span class="adm-meter-val">${pill('off', 'Unavailable')} ${r.error}</span>
      </div>
    </div>`;
  }
  const unit = r.unit || 'count';
  const used = Number(r.used || 0);
  const band = r.band || 'na';
  const width = r.pct == null ? 0 : Math.max(0.5, Math.min(100, r.pct));
  return html`<div class="adm-meter" data-band=${band}>
    <div class="adm-meter-head">
      <span class="adm-meter-label">${r.label}</span>
      <span class="adm-meter-val">
        ${r.limit
          ? html`${fmtQty(used, unit)} of ${fmtQty(r.limit, unit)} · <strong>${r.pct}%</strong>`
          : html`${fmtQty(used, unit)} · unmetered`}
        ${bandPill(band, r.pct, r.declared)}
      </span>
    </div>
    ${r.limit ? html`<div class="adm-meter-bar"><span class="adm-meter-fill" data-band=${band} style=${'width:' + width + '%'}></span></div>` : nothing}
    ${r.detail && r.detail.length
      ? html`<div class="adm-meter-details">${r.detail.map((dd) => html`<div class="adm-meter-detail">${dd.label} — ${fmtQty(dd.used, unit)}${dd.limit
          ? html` of ${fmtQty(dd.limit, unit)} (${dd.pct}%)`
          : nothing}</div>`)}</div>`
      : nothing}
    ${r.note ? html`<p class="adm-meter-note">${r.note}</p>` : nothing}
  </div>`;
}

/* ---- Primitive 12: transcript (D6, observe kind only) ---- */

export interface TranscriptMessage {
  id?: number;
  role: string;
  body: string;
  sources?: string | null;
}

interface TranscriptSource {
  n?: number;
  title?: string;
  url?: string;
}

type RichBodyEl = HTMLElement & { __admRichSig?: string };

function parseSources(raw: string | null | undefined): TranscriptSource[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TranscriptSource[]) : [];
  } catch {
    return [];
  }
}

export function transcript(msgs: ReadonlyArray<TranscriptMessage>, who: string): TemplateResult {
  if (!msgs.length) return empty('No messages in this conversation');
  return html`<div class="adm-transcript">
    ${msgs.map((m, idx) => {
      const isUser = m.role === 'user';
      const srcs = isUser ? [] : parseSources(m.sources);
      const sig = idx + ':' + m.role + ':' + m.body.length + ':' + m.body.slice(0, 32);
      const fill = (turnEl: HTMLElement) => {
        const box = turnEl.querySelector('.adm-turn-body') as RichBodyEl | null;
        if (!box || box.__admRichSig === sig) return;
        box.__admRichSig = sig;
        box.textContent = '';
        if (typeof window !== 'undefined' && window.mcRich?.fillBody) {
          window.mcRich.fillBody(box, m.body, !isUser);
        } else {
          box.textContent = m.body;
        }
      };
      return html`<article class="adm-turn" data-role=${isUser ? 'user' : 'assistant'}>
        <div class="adm-turn-who">${isUser ? who : 'merecat'}</div>
        <div class="adm-turn-body"></div>
        ${admRef(fill)}
        ${srcs.length
          ? html`<p class="adm-turn-sources"><strong>Sources:</strong> ${srcs.map((sc, i) => {
              const label = '[' + (sc.n || i + 1) + '] ' + (sc.title || '');
              return html`${i ? ' · ' : nothing}${sc.url ? html`<a class="body-link" href=${sc.url}>${label}</a>` : label}`;
            })}</p>`
          : nothing}
      </article>`;
    })}
  </div>`;
}

/* ---- Hub & Pager layout helpers ---- */

export function hubGroup(title: string, items: ReadonlyArray<TemplateResult>): TemplateResult {
  return html`<section class="adm-group">
    <h2 class="adm-group-title">${title}</h2>
    <div class="adm-list">${items}</div>
  </section>`;
}

export function pager(total: number, per: number, active: number, hrefFor: (n: number) => string): TemplateResult | typeof nothing {
  return pagerTpl(total, per, active, hrefFor, 'adm-pager');
}

/* ---- Dispatcher (D2 + D6, legacy fallback retired in S-D) ---- */

export function mountAdmin(
  section: Element,
  kit: AdminKit,
  id: string,
  extra?: unknown,
): unknown {
  const screen = findScreen(id);
  if (!screen || typeof customElements === 'undefined' || !customElements.get(screen.tag)) {
    return undefined;
  }
  ensureAdminCss();
  const node = document.createElement(screen.tag) as AdminScreenElement;
  node.kit = kit;
  if (extra !== undefined) node.param = extra;
  mountView(section, node);
  return node;
}
