/* Platform settings screens (Admin UI Slice S-B, 2026-12-08, docs/architecture/ADMIN_UI.md).
   Defines the five Platform screens on the closed adm-* primitive set:
     - <mc-adm-features>  Features (?settings=features)
     - <mc-adm-comments>  Comments sections (?settings=comments)
     - <mc-adm-media>     Media and storage (?settings=media)
     - <mc-adm-calls>     Messages and calls (?settings=calls)
     - <mc-adm-ads>       Ads (?settings=ads) */

import { LitElement, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { clampDmRetentionDays, clampRetentionDays } from '../../purescript/output/Domain.Media/index.js';
import {
  bucketForCollection,
  clampFeedEvery,
  clampRefreshMins,
  clampTopSchedulePct,
  clampTopWeightPct,
  clampTopicEvery,
  defaults as adsDefaults,
  feedEveryRange,
  isTopTierRank,
  optInSwitchFrom as adsOptInSwitchFrom,
  refreshMinsRange,
  switchFrom as adsSwitchFrom,
  topSchedulePctRange,
  topWeightPctRange,
  topicEveryRange,
} from '../../purescript/output/Domain.Ads/index.js';
import { fetchRetry } from '../transport.ts';
import { findScreen } from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  SettingsCard,
  act,
  adminPage,
  adminRead,
  adminWrite,
  button,
  card,
  dangerZone,
  empty,
  factRow,
  failed,
  fmtQty,
  item,
  loading,
  numberRow,
  pill,
  selectRow,
  switchRow,
} from './admin_kit.ts';
import type {
  AdminKit,
  AdminResult,
  DangerItemSpec,
  FieldDef,
  SelectOption,
} from './admin_kit.ts';

const FEATURES_SCREEN = findScreen('features') as AdminScreenSpec;
const COMMENTS_SCREEN = findScreen('comments') as AdminScreenSpec;
const MEDIA_SCREEN = findScreen('media') as AdminScreenSpec;
const CALLS_SCREEN = findScreen('calls') as AdminScreenSpec;
const ADS_SCREEN = findScreen('ads') as AdminScreenSpec;

const MB = 1048576;
const GB = 1073741824;

interface SettingsPayload {
  [key: string]: unknown;
  ok: boolean;
  settings?: Record<string, string>;
  ttls?: number[];
  wall_prune_options?: number[];
  error?: string;
}

interface PurgePayload {
  [key: string]: unknown;
  ok?: boolean;
  deleted?: number;
  remaining?: number;
  error?: string;
}

interface PrunePayload {
  [key: string]: unknown;
  ok?: boolean;
  deleted?: number;
  error?: string;
}

interface TurnGuardState {
  month?: string;
  at?: number;
  used?: number;
}

type MediaSection = 'wall' | 'board' | 'dm';
type MediaKind = 'image' | 'video' | 'audio';

function core() {
  return window.mcCore!;
}

function clampWallPruneDays(n: number): number {
  const x = Math.floor(Number(n));
  return Math.max(1, clampRetentionDays(Number.isFinite(x) ? x : 365));
}

function clampRetDays(n: number): number {
  return clampRetentionDays(Number(n) || 0);
}

function clampDmRetDays(n: number): number {
  return clampDmRetentionDays(Number(n) || 0);
}

function turnGuardOn(v: unknown): boolean {
  return String(v == null ? '' : v).trim() !== '0';
}

function turnGuardPct(v: unknown): number {
  return core().merecatQuotaGuardPctFrom(v);
}

function fmtBytes(kit: AdminKit, n: number): string {
  return kit.fmtBytes ? kit.fmtBytes(n) : fmtQty(n, 'bytes');
}

function formatRetention(days: number): string {
  if (days === 365) return '1 year (365 days)';
  if (days === 180) return '6 months (180 days)';
  if (days === 90) return '3 months (90 days)';
  return days + (days === 1 ? ' day' : ' days');
}

function parseTurnGuardState(raw: string | undefined): TurnGuardState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TurnGuardState;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    void err;
    return null;
  }
}

function syncSocialSwitch(on: boolean): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem('mc-social', on ? '1' : '0');
    } catch (err) {
      void err;
    }
  }
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('mc-social-change', { bubbles: true, detail: { on } }));
  }
}

function ttlSelectOptions(kit: AdminKit): SelectOption[] {
  const raw: ReadonlyArray<unknown> = kit.dmTtlChoices
    ? (kit.dmTtlChoices() as ReadonlyArray<unknown>)
    : (window.mcCore?.dmTtlOptions || []);
  const out: SelectOption[] = [];
  for (const entry of raw) {
    if (Array.isArray(entry) && entry.length >= 2) {
      out.push({ value: String(entry[0]), label: String(entry[1]) });
    } else if (entry && typeof entry === 'object' && 'secs' in entry && 'label' in entry) {
      const o = entry as { secs: number; label: string };
      out.push({ value: String(o.secs), label: String(o.label) });
    }
  }
  if (out.length) return out;
  return (window.mcCore?.dmTtlOptions || []).map((o) => ({ value: String(o.secs), label: o.label }));
}

function readOverrideMb(s: Record<string, unknown>, key: string): string {
  const raw = s[key];
  if (raw == null || String(raw).trim() === '') return '';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? String(Math.round(n / MB)) : '';
}

function writeOverrideMb(shown: unknown): string {
  const s = String(shown == null ? '' : shown).trim();
  if (s === '') return '';
  return String(Math.round(Number(s) * MB));
}

function readOverrideSecs(s: Record<string, unknown>, key: string): string {
  const raw = s[key];
  if (raw == null || String(raw).trim() === '') return '';
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : '';
}

function writeOverrideSecs(shown: unknown): string {
  const s = String(shown == null ? '' : shown).trim();
  if (s === '') return '';
  return String(Math.floor(Number(s)));
}

/* ---- Shared settings loader base ---- */

abstract class AdminSettingsBase extends LitElement {
  static properties = {
    settings: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
  };
  declare kit: AdminKit | null;
  declare settings: Record<string, string> | null;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;

  protected abstract readonly screen: AdminScreenSpec;
  protected abstract readonly loadCardTitle: string;

  constructor() {
    super();
    this.kit = null;
    this.settings = null;
    this.err = '';
    this.denied = false;
    this.busy = false;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  protected abstract hydrateCards(s: Record<string, string>): void;

  protected getHash(): string {
    return this.kit?.state.myHash || '';
  }

  protected async saveSettings(set: Record<string, unknown>, onSuccess?: (set: Record<string, unknown>) => void): Promise<AdminResult> {
    const kit = this.kit;
    if (!kit) return { ok: false, error: 'Not ready' };
    const res = await adminWrite<SettingsPayload>(kit, '/admin/settings', { set });
    if (res.ok) {
      if (res.data?.settings) {
        this.settings = { ...res.data.settings };
      } else if (this.settings) {
        const next = { ...this.settings };
        for (const [k, v] of Object.entries(set)) {
          if (v === '') delete next[k];
          else next[k] = String(v);
        }
        this.settings = next;
      }
      onSuccess?.(set);
    }
    return res;
  }

  protected _load(): void {
    const kit = this.kit;
    if (!kit || this.busy) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this.busy = true;
    this.err = '';
    void adminRead<SettingsPayload>(kit, '/admin/settings').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = 'Could not load settings';
        return;
      }
      const next = { ...(res.data.settings || {}) };
      this.settings = next;
      this.hydrateCards(next);
    });
  }

  protected _retry(): void {
    this.settings = null;
    this.err = '';
    this._load();
  }

  protected renderShell(renderBody: (kit: AdminKit, s: Record<string, string>) => TemplateResult | ReadonlyArray<TemplateResult | typeof nothing>): TemplateResult | typeof nothing {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, this.screen, nothing, { denied: true });
    }
    if (this.err) {
      return adminPage(
        kit,
        this,
        this.screen,
        card({ kind: 'settings', title: this.loadCardTitle, body: failed(this.err, () => this._retry()) }),
      );
    }
    if (!this.settings) {
      return adminPage(
        kit,
        this,
        this.screen,
        card({ kind: 'settings', title: this.loadCardTitle, body: loading() }),
      );
    }
    return adminPage(kit, this, this.screen, renderBody(kit, this.settings));
  }
}

/* ---- 1. Features (<mc-adm-features>, ?settings=features) ---- */

class McAdmFeatures extends AdminSettingsBase {
  protected readonly screen = FEATURES_SCREEN;
  protected readonly loadCardTitle = 'Features';

  private readonly _socialCard: SettingsCard;
  private readonly _journalCard: SettingsCard;
  private readonly _verifyCard: SettingsCard;

  constructor() {
    super();
    this._socialCard = new SettingsCard(this, {
      screen: 'features',
      card: 'social',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'social_enabled',
          read: (s) => core().wallEnabledFrom(s.social_enabled),
          write: (v) => (v ? '1' : '0'),
          confirmOff: 'Turn off the Feed and member walls for everyone, admins included? Nothing is deleted, and everything returns when switched back on.',
        },
      ],
      save: (dirty) => this.saveSettings(dirty, (saved) => {
        if (Object.prototype.hasOwnProperty.call(saved, 'social_enabled')) {
          syncSocialSwitch(saved.social_enabled !== '0');
        }
      }),
    });

    this._journalCard = new SettingsCard(this, {
      screen: 'features',
      card: 'journal',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'journal_enabled',
          read: (s) => s.journal_enabled !== '0',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'journal_topic',
          read: (s) => String(Number(s.journal_topic) || 219),
          write: (v) => String(Math.max(1, Math.floor(Number(v) || 0))),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });

    this._verifyCard = new SettingsCard(this, {
      screen: 'features',
      card: 'verification',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'turnstile_skip_established',
          read: (s) => core().turnstileSkipFrom(s.turnstile_skip_established),
          write: (v) => (v ? '1' : '0'),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });
  }

  protected hydrateCards(s: Record<string, string>): void {
    this._socialCard.hydrate(s);
    this._journalCard.hydrate(s);
    this._verifyCard.hydrate(s);
  }

  render() {
    return this.renderShell((kit) => [
      card({
        kind: 'settings',
        title: 'Social community',
        help: 'Controls whether the Feed and member walls are visible across the site',
        body: [
          switchRow(this._socialCard, {
            key: 'social_enabled',
            label: 'Enable Feed and member walls',
            help: 'Hides the Feed tab, feed.html, and member walls without deleting any posts',
            more: 'When off, feed.html and shared feed links answer as nonexistent for everyone, admins included. Profiles, direct messages, and the community forum stay on, and every post, comment, like, and saved item returns when switched back on.',
          }),
        ],
        savebar: this._socialCard.savebar(kit),
      }),
      card({
        kind: 'settings',
        title: 'Journal page',
        help: 'Turns posts from one forum topic into public articles on journal.html',
        body: [
          switchRow(this._journalCard, {
            key: 'journal_enabled',
            label: 'Publish Journal page',
            help: 'Shows journal.html publicly; article comments are controlled under Comments sections',
          }),
          numberRow(this._journalCard, {
            key: 'journal_topic',
            label: 'Source forum topic',
            help: 'Numeric topic ID whose posts appear as Journal articles',
            more: 'Open the chosen forum topic and mark it read-only from its admin menu so only admins can publish new Journal articles.',
            min: 1,
            step: 1,
          }),
          factRow({
            label: 'Public page',
            value: html`<a class="adm-link" href="journal.html">journal.html</a>`,
          }),
        ],
        savebar: this._journalCard.savebar(kit),
      }),
      card({
        kind: 'settings',
        title: 'Verification',
        help: 'Turnstile challenge policy for signed-in members',
        body: [
          switchRow(this._verifyCard, {
            key: 'turnstile_skip_established',
            label: 'Skip Turnstile for verified members',
            help: 'Members who already passed one challenge are not asked again; new keys still are',
            more: 'Leave this on so the installed iOS app stays usable: mounting Turnstile inside it reloads the page and loses unsent drafts. Identity keys, locks, IP bans, rate limits, and automated screening continue guarding every write.',
          }),
        ],
        savebar: this._verifyCard.savebar(kit),
      }),
    ]);
  }
}
customElements.define(FEATURES_SCREEN.tag, McAdmFeatures);

/* ---- 2. Comments sections (<mc-adm-comments>, ?settings=comments) ---- */

class McAdmComments extends AdminSettingsBase {
  protected readonly screen = COMMENTS_SCREEN;
  protected readonly loadCardTitle = 'Comments sections';

  private readonly _bookPages: ReadonlyArray<{ path: string; title: string; kind: string }>;
  private readonly _articlePages: ReadonlyArray<{ path: string; title: string; kind: string }>;
  private readonly _booksCard: SettingsCard | null;
  private readonly _articlesCard: SettingsCard | null;
  private readonly _journalCard: SettingsCard;

  constructor() {
    super();
    const pages = (typeof window !== 'undefined' && window.mcCore?.commentablePages) || [];
    this._bookPages = pages.filter((p) => p.kind === 'book');
    this._articlePages = pages.filter((p) => p.kind === 'article');

    this._booksCard = this._bookPages.length
      ? this._makePagesCard('books', this._bookPages)
      : null;
    this._articlesCard = this._articlePages.length
      ? this._makePagesCard('articles', this._articlePages)
      : null;

    this._journalCard = new SettingsCard(this, {
      screen: 'comments',
      card: 'journal',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'comments_journal',
          read: (s) => core().commentsJournalFrom(s.comments_journal),
          write: (v) => (v ? '1' : '0'),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });
  }

  private _makePagesCard(
    cardId: string,
    pages: ReadonlyArray<{ path: string; title: string; kind: string }>,
  ): SettingsCard {
    const fields: FieldDef[] = pages.map((pg) => ({
      key: pg.path,
      read: (s) => core().commentsPageEnabled(s.comments_pages, pg.path),
      write: (v) => !!v,
    }));
    return new SettingsCard(this, {
      screen: 'comments',
      card: cardId,
      getHash: () => this.getHash(),
      fields,
      save: async (dirty) => {
        const cur = new Set(core().commentsParseEnabledPages(this.settings?.comments_pages || ''));
        for (const [path, on] of Object.entries(dirty)) {
          if (on) cur.add(path);
          else cur.delete(path);
        }
        const csv = core().commentsSerializeEnabledPages([...cur]);
        return this.saveSettings({ comments_pages: csv });
      },
    });
  }

  protected hydrateCards(s: Record<string, string>): void {
    this._booksCard?.hydrate(s);
    this._articlesCard?.hydrate(s);
    this._journalCard.hydrate(s);
  }

  render() {
    return this.renderShell((kit) => [
      this._booksCard
        ? card({
            kind: 'settings',
            title: 'Books',
            help: 'Open or close comments on the site’s own books without deleting existing replies',
            body: this._bookPages.map((pg) =>
              switchRow(this._booksCard!, {
                key: pg.path,
                label: pg.title,
                help: pg.path,
              }),
            ),
            savebar: this._booksCard.savebar(kit),
          })
        : nothing,
      this._articlesCard
        ? card({
            kind: 'settings',
            title: 'Articles',
            help: 'New site articles list themselves here automatically, closed until you open them',
            body: this._articlePages.map((pg) =>
              switchRow(this._articlesCard!, {
                key: pg.path,
                label: pg.title,
                help: pg.path,
              }),
            ),
            savebar: this._articlesCard.savebar(kit),
          })
        : nothing,
      card({
        kind: 'settings',
        title: 'The Journal',
        help: 'One switch for every Journal article; comments retire automatically if an entry is deleted',
        body: [
          switchRow(this._journalCard, {
            key: 'comments_journal',
            label: 'Enable Journal article comments',
            help: 'Off hides all Journal comment sections while preserving existing comments',
            more: 'When on, each Journal article gets its own comments section, created with the entry and removed if the entry is deleted from the source topic. Publish or hide the Journal page itself under Features.',
          }),
        ],
        savebar: this._journalCard.savebar(kit),
      }),
    ]);
  }
}
customElements.define(COMMENTS_SCREEN.tag, McAdmComments);

/* ---- 3. Media and storage (<mc-adm-media>, ?settings=media) ---- */

class McAdmMedia extends AdminSettingsBase {
  protected readonly screen = MEDIA_SCREEN;
  protected readonly loadCardTitle = 'Media and storage';

  static properties = {
    ...AdminSettingsBase.properties,
    dangerBusy: { state: true },
    dangerStatus: { state: true },
  };
  declare dangerBusy: Record<string, boolean>;
  declare dangerStatus: Record<string, string>;

  private readonly _globalCard: SettingsCard;
  private readonly _wallCard: SettingsCard;
  private readonly _boardCard: SettingsCard;
  private readonly _dmCard: SettingsCard;
  private readonly _retentionCard: SettingsCard;

  constructor() {
    super();
    this.dangerBusy = {};
    this.dangerStatus = {};

    this._globalCard = new SettingsCard(this, {
      screen: 'media',
      card: 'global',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'media_enabled',
          read: (s) => s.media_enabled === '1',
          write: (v) => (v ? '1' : '0'),
          confirmOff: 'Turn off media attachments everywhere (feed, forum, and direct messages)? Existing attachments remain readable.',
        },
        {
          key: 'media_max_bytes',
          read: (s) => String(Math.round((Number(s.media_max_bytes) || 25 * MB) / MB)),
          write: (v) => String(Math.round((Number(v) || 25) * MB)),
        },
        {
          key: 'media_image_autocompress',
          read: (s) => (s.media_image_autocompress == null ? true : s.media_image_autocompress === '1'),
          write: (v) => (v ? '1' : '0'),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });

    this._wallCard = this._makeSectionCard('wall');
    this._boardCard = this._makeSectionCard('board');
    this._dmCard = this._makeSectionCard('dm');

    this._retentionCard = new SettingsCard(this, {
      screen: 'media',
      card: 'retention',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'wall_prune_enabled',
          read: (s) => s.wall_prune_enabled === '1',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'wall_prune_days',
          read: (s) => String(Math.floor(Number(s.wall_prune_days) || 365)),
          write: (v) => String(clampWallPruneDays(Math.floor(Number(v) || 365))),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });
  }

  private _defKinds(ctx: MediaSection): string {
    const d = core().mediaDefaults;
    return ctx === 'dm' ? d.kindsDm : ctx === 'wall' ? d.kindsWall : d.kindsBoard;
  }

  private _defCap(ctx: MediaSection): number {
    const d = core().mediaDefaults;
    return Number(ctx === 'dm' ? d.capDmBytes : ctx === 'wall' ? d.capWallBytes : d.capBoardBytes);
  }

  private _inheritKindMb(kind: MediaKind): number {
    const d = core().mediaDefaults;
    const defBytes = Number(kind === 'image' ? d.imageMaxBytes : kind === 'video' ? d.videoMaxBytes : d.audioMaxBytes);
    const bytes = Number(this.settings?.['media_' + kind + '_max_bytes']) || defBytes;
    return Math.round(bytes / MB);
  }

  private _inheritAudioSecs(): number {
    const d = core().mediaDefaults;
    return Math.floor(Number(this.settings?.media_audio_max_seconds) || Number(d.audioMaxSeconds));
  }

  private _makeSectionCard(ctx: MediaSection): SettingsCard {
    const kindsKey = 'media_kinds_' + ctx;
    const capKey = 'media_cap_' + ctx + '_bytes';
    const voiceKey = 'media_voice_' + ctx;
    const scanKey = 'media_scan_' + ctx;
    const imgKey = 'media_' + ctx + '_image_max_bytes';
    const vidKey = 'media_' + ctx + '_video_max_bytes';
    const audKey = 'media_' + ctx + '_audio_max_bytes';
    const secsKey = 'media_audio_max_seconds_' + ctx;
    const retKey = ctx === 'dm' ? 'media_dm_retention_days' : 'media_' + ctx + '_retention_days';

    const fields: FieldDef[] = [
      {
        key: 'kind_image',
        read: (s) => core().mediaParseKinds(s[kindsKey] == null ? this._defKinds(ctx) : String(s[kindsKey])).includes('image'),
        write: (v) => !!v,
      },
      {
        key: 'kind_video',
        read: (s) => core().mediaParseKinds(s[kindsKey] == null ? this._defKinds(ctx) : String(s[kindsKey])).includes('video'),
        write: (v) => !!v,
      },
      {
        key: 'kind_audio',
        read: (s) => core().mediaParseKinds(s[kindsKey] == null ? this._defKinds(ctx) : String(s[kindsKey])).includes('audio'),
        write: (v) => !!v,
      },
      {
        key: voiceKey,
        read: (s) => s[voiceKey] !== '0',
        write: (v) => (v ? '1' : '0'),
      },
      ...(ctx === 'dm'
        ? []
        : [{
            key: scanKey,
            read: (s: Record<string, unknown>) => s[scanKey] !== '0',
            write: (v: unknown) => (v ? '1' : '0'),
          }]),
      {
        key: imgKey,
        read: (s) => readOverrideMb(s, imgKey),
        write: writeOverrideMb,
      },
      {
        key: vidKey,
        read: (s) => readOverrideMb(s, vidKey),
        write: writeOverrideMb,
      },
      {
        key: audKey,
        read: (s) => readOverrideMb(s, audKey),
        write: writeOverrideMb,
      },
      {
        key: secsKey,
        read: (s) => readOverrideSecs(s, secsKey),
        write: writeOverrideSecs,
      },
      {
        key: capKey,
        read: (s) => {
          const defCap = this._defCap(ctx);
          const cur = Number(s[capKey]) || defCap;
          return String(Math.round((cur / GB) * 10) / 10);
        },
        write: (v) => {
          const defCap = this._defCap(ctx);
          return String(Math.round((Number(v) || (defCap / GB)) * GB));
        },
      },
      {
        key: retKey,
        read: (s) => ctx === 'dm'
          ? String(Math.floor(Number(s.media_dm_retention_days) || 30))
          : String(Math.floor(Number(s[retKey]) || 0)),
        write: (v) => ctx === 'dm'
          ? String(Math.floor(Number(v) || 30))
          : String(Math.max(0, Math.floor(Number(v) || 0))),
      },
    ];

    let sc!: SettingsCard;
    sc = new SettingsCard(this, {
      screen: 'media',
      card: ctx,
      getHash: () => this.getHash(),
      fields,
      save: async (dirty) => {
        const wire: Record<string, unknown> = {};
        let kindsTouched = false;
        for (const [k, v] of Object.entries(dirty)) {
          if (k === 'kind_image' || k === 'kind_video' || k === 'kind_audio') {
            kindsTouched = true;
          } else {
            wire[k] = v;
          }
        }
        if (kindsTouched) {
          const kinds: string[] = [];
          if (sc.get('kind_image')) kinds.push('image');
          if (sc.get('kind_video')) kinds.push('video');
          if (sc.get('kind_audio')) kinds.push('audio');
          wire[kindsKey] = core().mediaSerializeKinds(kinds);
        }
        return this.saveSettings(wire);
      },
    });
    return sc;
  }

  protected hydrateCards(s: Record<string, string>): void {
    this._globalCard.hydrate(s);
    this._wallCard.hydrate(s);
    this._boardCard.hydrate(s);
    this._dmCard.hydrate(s);
    this._retentionCard.hydrate(s);
  }

  private _setDangerBusy(id: string, busy: boolean): void {
    this.dangerBusy = { ...this.dangerBusy, [id]: busy };
  }

  private _setDangerStatus(id: string, msg: string): void {
    this.dangerStatus = { ...this.dangerStatus, [id]: msg };
  }

  private _renderSectionCard(
    kit: AdminKit,
    s: Record<string, string>,
    ctx: MediaSection,
    sc: SettingsCard,
    title: string,
    help: string,
    usedBytes: number,
  ): TemplateResult {
    const c = core();
    const maxKindMb = Math.round(c.mediaClampKindBytes(1e12) / MB);
    const clampKindMb = (mb: number) => c.mediaClampKindBytes(mb * MB) / MB;
    const audioRange: readonly [number, number] = [c.mediaClampAudioSeconds(0), c.mediaClampAudioSeconds(1e6)];
    const capRange: readonly [number, number] = [
      Math.round((c.mediaClampCapBytes(0) / GB) * 10) / 10,
      Math.round((c.mediaClampCapBytes(1e15) / GB) * 10) / 10,
    ];
    const clampCapGb = (gb: number) => Math.round((c.mediaClampCapBytes(gb * GB) / GB) * 10) / 10;
    const retRange: readonly [number, number] = ctx === 'dm'
      ? [clampDmRetDays(0), clampDmRetDays(1e6)]
      : [clampRetDays(-1), clampRetDays(1e6)];
    const retClamp = ctx === 'dm'
      ? (d: number) => clampDmRetDays(d)
      : (d: number) => clampRetDays(d);

    const capKey = 'media_cap_' + ctx + '_bytes';
    const curCap = Number(s[capKey]) || this._defCap(ctx);
    const retKey = ctx === 'dm' ? 'media_dm_retention_days' : 'media_' + ctx + '_retention_days';

    return card({
      kind: 'settings',
      title,
      help,
      body: [
        switchRow(sc, {
          key: 'kind_image',
          label: 'Allow images',
          help: 'Turn off all three media types to disable uploads in this area',
        }),
        switchRow(sc, {
          key: 'kind_video',
          label: 'Allow videos',
          help: 'Permits video uploads in this area',
        }),
        switchRow(sc, {
          key: 'kind_audio',
          label: 'Allow audio',
          help: 'Permits audio files and voice notes in this area',
        }),
        switchRow(sc, {
          key: 'media_voice_' + ctx,
          label: 'Voice notes',
          help: 'Shows the voice recorder in composers for this area',
        }),
        ctx === 'dm'
          ? factRow({
              label: 'AI screening',
              value: 'Not possible: end-to-end encrypted',
              help: 'The server holds only ciphertext and can never inspect DM attachments',
            })
          : switchRow(sc, {
              key: 'media_scan_' + ctx,
              label: 'AI image screening',
              help: 'Screens uploaded images before storage and refuses flagged files',
              more: 'Uses the same vision model as avatar screening and fails open if the screen cannot run. Video and audio are never scanned.',
            }),
        numberRow(sc, {
          key: 'media_' + ctx + '_image_max_bytes',
          label: 'Image size limit',
          help: ctx === 'dm'
            ? 'Leave blank to inherit global default; advisory for encrypted uploads'
            : 'Leave blank to inherit global default',
          unit: 'MB',
          step: 1,
          range: [1, maxKindMb],
          clamp: clampKindMb,
          inherit: { from: () => this._inheritKindMb('image') },
        }),
        numberRow(sc, {
          key: 'media_' + ctx + '_video_max_bytes',
          label: 'Video size limit',
          help: 'Leave blank to inherit global default',
          unit: 'MB',
          step: 1,
          range: [1, maxKindMb],
          clamp: clampKindMb,
          inherit: { from: () => this._inheritKindMb('video') },
        }),
        numberRow(sc, {
          key: 'media_' + ctx + '_audio_max_bytes',
          label: 'Audio size limit',
          help: 'Leave blank to inherit global default',
          unit: 'MB',
          step: 1,
          range: [1, maxKindMb],
          clamp: clampKindMb,
          inherit: { from: () => this._inheritKindMb('audio') },
        }),
        numberRow(sc, {
          key: 'media_audio_max_seconds_' + ctx,
          label: 'Voice note limit',
          help: 'Leave blank to inherit global default',
          unit: 'sec',
          step: 1,
          range: audioRange,
          clamp: (n) => c.mediaClampAudioSeconds(n),
          inherit: { from: () => this._inheritAudioSecs() },
        }),
        numberRow(sc, {
          key: capKey,
          label: 'Storage budget',
          help: 'Refuses uploads near this budget; currently ' + fmtBytes(kit, usedBytes) + ' of ' + fmtBytes(kit, curCap) + ' used',
          unit: 'GB',
          step: 0.1,
          range: capRange,
          clamp: clampCapGb,
        }),
        numberRow(sc, {
          key: retKey,
          label: ctx === 'dm' ? 'Expire attachments after' : 'Delete media older than',
          help: ctx === 'dm'
            ? 'Hard cap on every DM attachment, even inside saved messages'
            : 'Set 0 to keep media forever; post text stays with an expired note',
          unit: 'days',
          step: 1,
          range: retRange,
          clamp: retClamp,
        }),
      ],
      savebar: sc.savebar(kit),
    });
  }

  private _purgeDangerItem(
    kit: AdminKit,
    id: string,
    title: string,
    consequence: string,
    verb: string,
    confirm: string,
    path: string,
    bytesKey: string,
  ): DangerItemSpec {
    return {
      title,
      consequence,
      verb,
      confirm,
      okLabel: verb,
      busy: !!this.dangerBusy[id],
      status: this.dangerStatus[id] || '',
      onBusy: (b) => this._setDangerBusy(id, b),
      onStatus: (m) => this._setDangerStatus(id, m),
      run: async () => {
        const res = await adminWrite<PurgePayload>(kit, path);
        if (res.ok && Number(res.data?.remaining || 0) === 0 && this.settings) {
          this.settings = { ...this.settings, [bytesKey]: '0' };
        }
        return res;
      },
      okMessage: (data) => {
        const d = (data || {}) as PurgePayload;
        const del = Number(d.deleted || 0);
        const rem = Number(d.remaining || 0);
        if (rem > 0) return 'Purged ' + del + ' files — ' + rem + ' remain, press again to continue';
        return 'Purged ' + del + (del === 1 ? ' file' : ' files');
      },
    };
  }

  render() {
    return this.renderShell((kit, s) => {
      const c = core();
      const maxKindMb = Math.round(c.mediaClampKindBytes(1e12) / MB);
      const clampKindMb = (mb: number) => c.mediaClampKindBytes(mb * MB) / MB;
      const wallUsed = Number(s.wall_media_bytes) || 0;
      const boardUsed = Number(s.board_media_bytes) || 0;
      const dmUsed = Number(s.dm_media_bytes) || 0;
      const wallCap = Number(s.media_cap_wall_bytes) || this._defCap('wall');
      const boardCap = Number(s.media_cap_board_bytes) || this._defCap('board');
      const dmCap = Number(s.media_cap_dm_bytes) || this._defCap('dm');

      const pruneRange: readonly [number, number] = [clampWallPruneDays(0), clampWallPruneDays(1e6)];
      const savedPruneDays = clampWallPruneDays(Number(this._retentionCard.base.wall_prune_days) || Number(s.wall_prune_days) || 365);
      const savedPruneHuman = formatRetention(savedPruneDays);

      const dangerItems: DangerItemSpec[] = [
        {
          title: 'Prune old public posts',
          consequence: 'Deletes public feed and wall posts and their media older than the saved retention of ' + savedPruneHuman + '. Runs once even when auto-delete is off; cannot be undone.',
          verb: 'Prune old posts',
          confirm: 'Delete public feed and wall posts and their media older than ' + savedPruneHuman + ' right now? Newer posts stay. This cannot be undone.',
          okLabel: 'Prune old posts',
          disabledWhileDirty: this._retentionCard,
          busy: !!this.dangerBusy.prune,
          status: this.dangerStatus.prune || '',
          onBusy: (b) => this._setDangerBusy('prune', b),
          onStatus: (m) => this._setDangerStatus('prune', m),
          run: () => adminWrite<PrunePayload>(kit, '/wall/prune', { days: savedPruneDays }),
          okMessage: (data) => {
            const n = Number((data as PrunePayload | undefined)?.deleted || 0);
            return 'Deleted ' + n + (n === 1 ? ' post' : ' posts');
          },
        },
        this._purgeDangerItem(
          kit,
          'purge-wall',
          'Purge feed media',
          'Permanently deletes every image, video, and audio file on feed and wall posts of any age. Post text stays with an expired note.',
          'Purge feed media',
          'Permanently delete every attachment from all feed and wall posts, of any age? Post text is kept. This cannot be undone.',
          '/wall/media/purge',
          'wall_media_bytes',
        ),
        this._purgeDangerItem(
          kit,
          'purge-board',
          'Purge forum media',
          'Permanently deletes every attachment on forum topics and replies of any age. Posts and text stay with an expired note.',
          'Purge forum media',
          'Permanently delete every attachment from all forum topics and replies, of any age? Posts and text are kept. This cannot be undone.',
          '/board/media/purge',
          'board_media_bytes',
        ),
        this._purgeDangerItem(
          kit,
          'purge-dm',
          'Purge DM media',
          'Permanently deletes every photo, audio, and video file from all private conversations, saved messages included. Message text stays.',
          'Purge DM media',
          'Permanently delete every attachment from all private conversations, of any age? Message text is kept. This cannot be undone.',
          '/dm/media/purge',
          'dm_media_bytes',
        ),
      ];

      return [
        card({
          kind: 'settings',
          title: 'Global media',
          help: 'Master attachment switch, upload ceiling, and live storage totals across all areas',
          body: [
            switchRow(this._globalCard, {
              key: 'media_enabled',
              label: 'Enable media attachments',
              help: 'Master switch for attachments in the feed, forum, and direct messages',
            }),
            numberRow(this._globalCard, {
              key: 'media_max_bytes',
              label: 'Per-file upload ceiling',
              help: 'No per-area limit below can rise past this ceiling',
              unit: 'MB',
              step: 1,
              range: [1, maxKindMb],
              clamp: clampKindMb,
            }),
            switchRow(this._globalCard, {
              key: 'media_image_autocompress',
              label: 'Auto-compress images',
              help: 'Downscales large photos in the browser before upload',
            }),
            factRow({
              label: 'Feed storage used',
              value: fmtBytes(kit, wallUsed) + ' of ' + fmtBytes(kit, wallCap),
            }),
            factRow({
              label: 'Forum storage used',
              value: fmtBytes(kit, boardUsed) + ' of ' + fmtBytes(kit, boardCap),
            }),
            factRow({
              label: 'DM storage used',
              value: fmtBytes(kit, dmUsed) + ' of ' + fmtBytes(kit, dmCap),
            }),
          ],
          savebar: this._globalCard.savebar(kit),
        }),
        this._renderSectionCard(
          kit,
          s,
          'wall',
          this._wallCard,
          'Feed media',
          'Media attached to public feed posts and member walls',
          wallUsed,
        ),
        this._renderSectionCard(
          kit,
          s,
          'board',
          this._boardCard,
          'Forum media',
          'Attachments on forum topics and replies; forum text itself is kept permanently',
          boardUsed,
        ),
        this._renderSectionCard(
          kit,
          s,
          'dm',
          this._dmCard,
          'Direct message media',
          'Private end-to-end encrypted attachments stored separately from public media',
          dmUsed,
        ),
        card({
          kind: 'settings',
          title: 'Post retention',
          help: 'Automatic deletion of aged public feed and wall posts, including text and media',
          body: [
            switchRow(this._retentionCard, {
              key: 'wall_prune_enabled',
              label: 'Auto-delete old public posts',
              help: 'Deletes feed and wall posts past the retention window; off keeps them forever',
            }),
            numberRow(this._retentionCard, {
              key: 'wall_prune_days',
              label: 'Delete posts older than',
              help: 'Drives both the automatic sweep and the one-time prune in Danger zone',
              more: 'Common windows are 90 days (3 months), 180 days (6 months), or 365 days (1 year). Media-only retention in Feed media above keeps post text and removes only aged files.',
              unit: 'days',
              step: 1,
              range: pruneRange,
              clamp: (n) => clampWallPruneDays(n),
            }),
          ],
          savebar: this._retentionCard.savebar(kit),
        }),
        dangerZone(kit, dangerItems),
      ];
    });
  }
}
customElements.define(MEDIA_SCREEN.tag, McAdmMedia);

/* ---- 4. Messages and calls (<mc-adm-calls>, ?settings=calls) ---- */

class McAdmCalls extends AdminSettingsBase {
  protected readonly screen = CALLS_SCREEN;
  protected readonly loadCardTitle = 'Messages and calls';

  private readonly _dmCard: SettingsCard;
  private readonly _callsCard: SettingsCard;

  constructor() {
    super();
    this._dmCard = new SettingsCard(this, {
      screen: 'calls',
      card: 'dm',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'dm_default_ttl',
          read: (s) => String(Number(s.dm_default_ttl) || 2592000),
          write: (v) => String(v),
        },
        {
          key: 'dm_backstop_days',
          read: (s) => String(Number(s.dm_backstop_days) || 30),
          write: (v) => String(Math.max(1, Math.min(365, Math.floor(Number(v) || 30)))),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });

    this._callsCard = new SettingsCard(this, {
      screen: 'calls',
      card: 'calls',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'calls_enabled',
          read: (s) => s.calls_enabled !== '0',
          write: (v) => (v ? '1' : '0'),
          confirmOff: 'Turn off voice calls for all members? The call button disappears and new calls are refused server-side.',
        },
        {
          key: 'calls_turn',
          read: (s) => s.calls_turn !== '0',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'turn_guard_on',
          read: (s) => turnGuardOn(s.turn_guard_on),
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'turn_guard_pct',
          read: (s) => String(turnGuardPct(s.turn_guard_pct)),
          write: (v) => String(turnGuardPct(String(v))),
        },
        {
          key: 'calls_idle_hangup',
          read: (s) => s.calls_idle_hangup !== '0',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'calls_idle_seconds',
          read: (s) => String(core().callIdleClampSecs(Number(s.calls_idle_seconds) || core().callIdleDefaultSecs)),
          write: (v) => String(core().callIdleClampSecs(Number(v) || core().callIdleDefaultSecs)),
        },
      ],
      save: (dirty) => this.saveSettings(dirty),
    });
  }

  protected hydrateCards(s: Record<string, string>): void {
    this._dmCard.hydrate(s);
    this._callsCard.hydrate(s);
  }

  render() {
    return this.renderShell((kit, s) => {
      const c = core();
      const pctRange: readonly [number, number] = [turnGuardPct('0'), turnGuardPct('100')];
      const idleRange: readonly [number, number] = [c.callIdleClampSecs(1), c.callIdleClampSecs(1e6)];

      const guardSt = parseTurnGuardState(s.turn_guard_state);
      const guardDay = guardSt?.month && guardSt.at ? new Date(Number(guardSt.at) * 1000) : null;
      const trippedValid = !!(guardDay && Number.isFinite(guardDay.getTime()));
      const trippedText = trippedValid
        ? 'Switched off on ' + guardDay!.toISOString().slice(0, 10) + ' at ' + (Number(guardSt!.used || 0) / 1e9).toFixed(1) + ' GB relayed'
        : '';

      return [
        card({
          kind: 'settings',
          title: 'Direct messages',
          help: 'Default disappearing-message timers for new private conversations',
          body: [
            selectRow(this._dmCard, {
              key: 'dm_default_ttl',
              label: 'Default disappear timer',
              help: 'Messages disappear this long after being opened; members can change it per chat',
              options: ttlSelectOptions(kit),
            }),
            numberRow(this._dmCard, {
              key: 'dm_backstop_days',
              label: 'Unopened message backstop',
              help: 'Never-opened messages are deleted after this many days so nothing lingers forever',
              unit: 'days',
              step: 1,
              range: [1, 365],
            }),
          ],
          savebar: this._dmCard.savebar(kit),
        }),
        card({
          kind: 'settings',
          title: 'Voice calls',
          help: 'End-to-end encrypted 1-to-1 voice calls, TURN relay guard, and silence hang-up',
          body: [
            switchRow(this._callsCard, {
              key: 'calls_enabled',
              label: 'Enable voice calls',
              help: 'Off refuses every call on the server and hides the call button',
            }),
            switchRow(this._callsCard, {
              key: 'calls_turn',
              label: 'Use TURN relay',
              help: 'Relays encrypted call audio on strict networks when direct connections fail',
              more: 'Cloudflare TURN is free up to 1,000 GB per month and bills per GB past that with no cap. Turning it off removes billing exposure while strict-network calls fail honestly.',
            }),
            switchRow(this._callsCard, {
              key: 'turn_guard_on',
              label: 'Automatic relay guard',
              help: 'Turns the TURN relay off near the monthly free pool and restores it on the 1st',
              more: 'The nightly usage check reads monthly relayed traffic, switches the relay off at the threshold, and notifies admins through Alerts. Switching the guard off leaves the relay as it stands.',
            }),
            trippedValid
              ? factRow({
                  label: 'Relay guard status',
                  value: trippedText,
                  pill: pill('warn', 'Tripped'),
                })
              : nothing,
            numberRow(this._callsCard, {
              key: 'turn_guard_pct',
              label: 'Relay guard threshold',
              help: 'Share of the monthly 1,000 GB free pool where the guard switches TURN off',
              unit: '%',
              step: 1,
              range: pctRange,
              clamp: (n) => turnGuardPct(String(n)),
            }),
            switchRow(this._callsCard, {
              key: 'calls_idle_hangup',
              label: 'Auto-hangup on silence',
              help: 'Ends an active call automatically when neither side speaks for a while',
              more: 'Audio-level checks stay on both devices; the server never hears a call. Either side speaking resets the clock.',
            }),
            numberRow(this._callsCard, {
              key: 'calls_idle_seconds',
              label: 'Silence before hang-up',
              help: 'Seconds of silence before both devices end a forgotten call',
              unit: 'sec',
              step: 1,
              range: idleRange,
              clamp: (n) => c.callIdleClampSecs(n),
            }),
          ],
          savebar: this._callsCard.savebar(kit),
        }),
      ];
    });
  }
}
customElements.define(CALLS_SCREEN.tag, McAdmCalls);

/* ---- 5. Ads (<mc-adm-ads>, ?settings=ads) ---- */

interface AdCatalogItem {
  slug: string;
  title: string;
  author: string;
  url: string;
  collection: string;
  collectionName: string;
  description: string;
  scheduleRank: number;
}

interface AdsCatalogData {
  items: AdCatalogItem[];
  totalScheduled: number;
  fetchedAt: number;
  revised: string;
}

const ADS_PAGE_SIZE = 20;

function readAdsSwitch(raw: unknown): boolean {
  return raw == null ? true : Boolean(adsSwitchFrom(String(raw)));
}

function readAdsOptInSwitch(raw: unknown): boolean {
  return raw == null ? false : Boolean(adsOptInSwitchFrom(String(raw)));
}

function syncLiveAdsFromSettings(s: Record<string, string> | null): void {
  if (!s) return;
  const enabled = readAdsSwitch(s.ads_enabled);
  const railOn = enabled && readAdsSwitch(s.ads_rail_on);
  const homeOn = enabled && readAdsSwitch(s.ads_home_on);
  if (typeof localStorage !== 'undefined') {
    try {
      if (railOn) localStorage.removeItem('mc-ads-rail');
      else localStorage.setItem('mc-ads-rail', '0');
      if (homeOn) localStorage.removeItem('mc-ads-home');
      else localStorage.setItem('mc-ads-home', '0');
    } catch (err) {
      void err;
    }
  }
  if (typeof window !== 'undefined') {
    window.mcStore?.invalidate('/api/comments/ads');
    if (window.mcAds) {
      void window.mcAds.syncAds();
    }
  }
}

function readAdsInt(raw: unknown, def: number, clamp: (n: number) => number): string {
  const s = raw == null ? '' : String(raw).trim();
  if (!s) return String(def);
  const n = Number(s);
  return Number.isFinite(n) ? String(clamp(Math.round(n))) : String(def);
}

function writeAdsInt(shown: unknown, def: number, clamp: (n: number) => number): string {
  const s = String(shown == null ? '' : shown).trim();
  const n = s === '' ? def : Number(s);
  return String(clamp(Number.isFinite(n) ? Math.round(n) : def));
}

function adsBucketLabel(col: string): string {
  const b = String(bucketForCollection(col || ''));
  if (b === 'politics') return 'Politics';
  if (b === 'classics') return 'Classics';
  return 'Religious';
}

function parseAdsCatalog(raw: unknown): AdsCatalogData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const src =
    obj.catalog && typeof obj.catalog === 'object'
      ? (obj.catalog as Record<string, unknown>)
      : obj.catalogue && typeof obj.catalogue === 'object'
        ? (obj.catalogue as Record<string, unknown>)
        : obj;
  const rawItems = Array.isArray(src.items) ? src.items : Array.isArray(obj.items) ? obj.items : null;
  if (!rawItems) return null;
  const items: AdCatalogItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const title = String(e.title ?? '').trim();
    if (!title) continue;
    const rawRank = Number(e.scheduleRank ?? e.schedule_rank);
    items.push({
      slug: String(e.slug ?? ''),
      title,
      author: String(e.author ?? ''),
      url: String(e.url ?? ''),
      collection: String(e.collection ?? ''),
      collectionName: String(e.collectionName ?? e.collection_name ?? ''),
      description: String(e.description ?? ''),
      scheduleRank: Number.isFinite(rawRank) ? rawRank : -1,
    });
  }
  const rawFetched = Number(src.fetchedAt ?? src.fetched_at ?? obj.fetchedAt ?? obj.fetched_at ?? 0);
  const fetchedAt = Number.isFinite(rawFetched) && rawFetched > 0
    ? (rawFetched > 1e12 ? Math.floor(rawFetched / 1000) : Math.floor(rawFetched))
    : 0;
  const rawTotal = Number(src.totalScheduled ?? src.total_scheduled ?? obj.totalScheduled ?? obj.total_scheduled ?? 0);
  const totalScheduled = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : 0;
  const revised = String(src.revised ?? obj.revised ?? '').trim();
  return { items, totalScheduled, fetchedAt, revised };
}

class McAdmAds extends AdminSettingsBase {
  protected readonly screen = ADS_SCREEN;
  protected readonly loadCardTitle = 'Ads';

  static properties = {
    ...AdminSettingsBase.properties,
    catalog: { state: true },
    catLoading: { state: true },
    catErr: { state: true },
    syncing: { state: true },
    syncStatus: { state: true },
    catLimit: { state: true },
  };
  declare catalog: AdsCatalogData | null;
  declare catLoading: boolean;
  declare catErr: string;
  declare syncing: boolean;
  declare syncStatus: string;
  declare catLimit: number;

  private readonly _chromeCard: SettingsCard;
  private readonly _communityCard: SettingsCard;
  private readonly _readingCard: SettingsCard;
  private readonly _frequencyCard: SettingsCard;

  constructor() {
    super();
    this.catalog = null;
    this.catLoading = false;
    this.catErr = '';
    this.syncing = false;
    this.syncStatus = '';
    this.catLimit = ADS_PAGE_SIZE;

    const saveAds = (dirty: Record<string, unknown>) =>
      this.saveSettings(dirty, () => syncLiveAdsFromSettings(this.settings));

    const optOutField = (key: string, confirmOff?: string) => ({
      key,
      read: (s: Record<string, unknown>) => readAdsSwitch(s[key]),
      write: (v: unknown) => (v ? '1' : '0'),
      ...(confirmOff ? { confirmOff } : {}),
    });

    const optInField = (key: string) => ({
      key,
      read: (s: Record<string, unknown>) => readAdsOptInSwitch(s[key]),
      write: (v: unknown) => (v ? '1' : '0'),
    });

    this._chromeCard = new SettingsCard(this, {
      screen: 'ads',
      card: 'chrome',
      getHash: () => this.getHash(),
      fields: [
        optOutField('ads_enabled', 'Turn off Lérins Press book recommendations across the entire site?'),
        optOutField('ads_rail_on'),
        optOutField('ads_home_on'),
      ],
      save: saveAds,
    });

    this._communityCard = new SettingsCard(this, {
      screen: 'ads',
      card: 'community',
      getHash: () => this.getHash(),
      fields: [
        optOutField('ads_feed_on'),
        optOutField('ads_forum_index_on'),
        optOutField('ads_forum_cat_on'),
        optOutField('ads_topic_on'),
        optOutField('ads_search_on'),
      ],
      save: saveAds,
    });

    this._readingCard = new SettingsCard(this, {
      screen: 'ads',
      card: 'reading',
      getHash: () => this.getHash(),
      fields: [
        optOutField('ads_library_index_on'),
        optOutField('ads_library_on'),
        optOutField('ads_articles_on'),
        optInField('ads_journal_index_on'),
        optInField('ads_journal_article_on'),
      ],
      save: saveAds,
    });

    this._frequencyCard = new SettingsCard(this, {
      screen: 'ads',
      card: 'frequency',
      getHash: () => this.getHash(),
      fields: [
        {
          key: 'ads_feed_every',
          read: (s) => readAdsInt(s.ads_feed_every, adsDefaults.feedEvery, clampFeedEvery),
          write: (v) => writeAdsInt(v, adsDefaults.feedEvery, clampFeedEvery),
        },
        {
          key: 'ads_topic_every',
          read: (s) => readAdsInt(s.ads_topic_every, adsDefaults.topicEvery, clampTopicEvery),
          write: (v) => writeAdsInt(v, adsDefaults.topicEvery, clampTopicEvery),
        },
        {
          key: 'ads_top_schedule_pct',
          read: (s) => readAdsInt(s.ads_top_schedule_pct, adsDefaults.topSchedulePct, clampTopSchedulePct),
          write: (v) => writeAdsInt(v, adsDefaults.topSchedulePct, clampTopSchedulePct),
        },
        {
          key: 'ads_top_weight_pct',
          read: (s) => readAdsInt(s.ads_top_weight_pct, adsDefaults.topWeightPct, clampTopWeightPct),
          write: (v) => writeAdsInt(v, adsDefaults.topWeightPct, clampTopWeightPct),
        },
        {
          key: 'ads_refresh_mins',
          read: (s) => readAdsInt(s.ads_refresh_mins, adsDefaults.refreshMins, clampRefreshMins),
          write: (v) => writeAdsInt(v, adsDefaults.refreshMins, clampRefreshMins),
        },
      ],
      save: saveAds,
    });
  }

  protected override _load(): void {
    super._load();
    const kit = this.kit;
    if (kit && kit.isAdmin() && !this.catalog && !this.catLoading) {
      void this._loadCatalog();
    }
  }

  protected hydrateCards(s: Record<string, string>): void {
    this._chromeCard.hydrate(s);
    this._communityCard.hydrate(s);
    this._readingCard.hydrate(s);
    this._frequencyCard.hydrate(s);
  }

  private async _loadCatalog(): Promise<void> {
    const kit = this.kit;
    if (!kit || this.catLoading) return;
    this.catLoading = true;
    this.catErr = '';
    try {
      const res = await fetchRetry(kit.API + '/ads?fresh=1', { cache: 'no-store' }, [1000, 3000]);
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok || !data || data.ok === false) {
        const msg = data && typeof data.error === 'string' ? data.error : 'Could not load catalogue';
        this.catErr = msg;
        return;
      }
      const cat = parseAdsCatalog(data);
      if (!cat) {
        this.catErr = 'Could not load catalogue';
        return;
      }
      this.catalog = cat;
    } catch (err) {
      void err;
      this.catErr = 'Check your connection and try again';
    } finally {
      this.catLoading = false;
    }
  }

  private async _syncCatalog(): Promise<void> {
    const kit = this.kit;
    if (!kit || this.syncing) return;
    this.syncStatus = 'Syncing…';
    await act(kit, {
      verb: 'Sync catalogue now',
      run: () => adminWrite<Record<string, unknown>>(kit, '/admin/ads/refresh', { key: kit.state.key }),
      onBusy: (b) => { this.syncing = b; },
      onStatus: (msg) => {
        this.syncStatus = msg.replace(/^Could not sync catalogue now/, 'Could not sync catalogue').replace(/\.+$/, '');
      },
      okMessage: (raw) => {
        const cat = parseAdsCatalog(raw);
        if (cat) {
          this.catalog = cat;
          this.catErr = '';
          this.catLimit = ADS_PAGE_SIZE;
          const n = cat.items.length;
          return 'Synced ' + n + (n === 1 ? ' released book' : ' released books');
        }
        return 'Synced catalogue';
      },
    });
  }

  private _renderCatalogCard(kit: AdminKit, s: Record<string, string>): TemplateResult {
    const syncBtn = html`<div class="adm-card-foot">${button({
      verb: 'Sync catalogue now',
      tone: 'primary',
      busy: this.syncing,
      onPress: () => { void this._syncCatalog(); },
    })}</div>`;

    if (this.catLoading && !this.catalog) {
      return card({
        kind: 'actions',
        title: 'Catalogue sync',
        help: 'Live released books from press.merecatholicity.com/rss.xml and /schedule/',
        body: loading(),
        status: this.syncStatus,
      });
    }

    if (this.catErr && !this.catalog) {
      return card({
        kind: 'actions',
        title: 'Catalogue sync',
        help: 'Live released books from press.merecatholicity.com/rss.xml and /schedule/',
        body: [
          failed(this.catErr, () => { void this._loadCatalog(); }),
          syncBtn,
        ],
        status: this.syncStatus,
      });
    }

    const cat = this.catalog || { items: [], totalScheduled: 0, fetchedAt: 0, revised: '' };
    const items = cat.items;
    const totalScheduled = cat.totalScheduled;
    const fetchedAt = cat.fetchedAt;
    const revised = cat.revised;
    const savedTopPct = clampTopSchedulePct(
      Math.round(
        Number(this._frequencyCard.base.ads_top_schedule_pct)
          || Number(s.ads_top_schedule_pct)
          || adsDefaults.topSchedulePct,
      ),
    );

    let topCount = 0;
    for (const it of items) {
      if (isTopTierRank(it.scheduleRank)(totalScheduled)(savedTopPct)) {
        topCount += 1;
      }
    }

    const visible = items.slice(0, this.catLimit);
    const hasMore = items.length > this.catLimit;

    return card({
      kind: 'actions',
      title: 'Catalogue sync',
      help: 'Live released books from press.merecatholicity.com/rss.xml and /schedule/',
      body: [
        factRow({
          label: 'Released books on sale',
          value: items.length === 1 ? '1 book' : items.length + ' books',
        }),
        factRow({
          label: 'Priority tier releases',
          value: topCount + ' of ' + items.length + ' in top ' + savedTopPct + '%',
        }),
        factRow({
          label: 'Scheduled catalogue',
          value: totalScheduled + (totalScheduled === 1 ? ' title' : ' titles') + (revised ? ' · revised ' + revised : ''),
        }),
        factRow({
          label: 'Last synced',
          value: fetchedAt > 0 ? (kit.fmtDateTime ? kit.fmtDateTime(fetchedAt) : String(fetchedAt)) : 'Not synced yet',
        }),
        syncBtn,
        ...(items.length
          ? visible.map((it) => {
              const isTop = Boolean(isTopTierRank(it.scheduleRank)(totalScheduled)(savedTopPct));
              const bucketLabel = adsBucketLabel(it.collection);
              return item({
                key: it.slug || it.url || it.title,
                title: it.title,
                href: it.url || undefined,
                meta: (it.author ? it.author + ' · ' : '') + (it.collectionName || 'Lérins Press') + ' · ' + bucketLabel,
                pill: isTop ? pill('ok', 'Priority tier') : pill('off', 'Standard tier'),
              });
            })
          : [empty('No released books in the catalogue yet')]),
        hasMore
          ? html`<div class="adm-card-foot">${button({
              verb: 'Show 20 more',
              tone: 'quiet',
              onPress: () => { this.catLimit += ADS_PAGE_SIZE; },
            })}</div>`
          : nothing,
      ],
      status: this.syncStatus,
    });
  }

  render() {
    return this.renderShell((kit, s) => [
      card({
        kind: 'settings',
        title: 'Site chrome and home',
        help: 'Master switch, desktop sidebar card, and the Home page card after Journal',
        body: [
          switchRow(this._chromeCard, {
            key: 'ads_enabled',
            label: 'Enable Lérins Press ads',
            help: 'Show recommendations for released Lérins Press books site-wide',
          }),
          switchRow(this._chromeCard, {
            key: 'ads_rail_on',
            label: 'Desktop sidebar',
            help: 'Show the Lérins Press card below the navigation menu on desktop',
          }),
          switchRow(this._chromeCard, {
            key: 'ads_home_on',
            label: 'Home index page',
            help: 'Show the Lérins Press card after Journal on the Home page',
          }),
        ],
        savebar: this._chromeCard.savebar(kit),
      }),
      card({
        kind: 'settings',
        title: 'Feed and community',
        help: 'Choose where book cards appear across the Feed, community rooms, threads, and search',
        body: [
          switchRow(this._communityCard, {
            key: 'ads_feed_on',
            label: 'Feed',
            help: 'Interlace book cards between posts and comments on feed.html',
          }),
          switchRow(this._communityCard, {
            key: 'ads_forum_index_on',
            label: 'Community overview',
            help: 'Show a book card at the foot of community.html',
          }),
          switchRow(this._communityCard, {
            key: 'ads_forum_cat_on',
            label: 'Community topics',
            help: 'Show a book card at the foot of category room topic lists',
          }),
          switchRow(this._communityCard, {
            key: 'ads_topic_on',
            label: 'Community threads',
            help: 'Interlace book cards between replies in forum discussion threads',
          }),
          switchRow(this._communityCard, {
            key: 'ads_search_on',
            label: 'Search results',
            help: 'Match a book card to Community search and Library filter queries',
          }),
        ],
        savebar: this._communityCard.savebar(kit),
      }),
      card({
        kind: 'settings',
        title: 'Library and articles',
        help: 'Control book cards across the Library, house articles, and the Journal',
        body: [
          switchRow(this._readingCard, {
            key: 'ads_library_index_on',
            label: 'Library overview',
            help: 'Show a book card on library.html and its shelf views',
          }),
          switchRow(this._readingCard, {
            key: 'ads_library_on',
            label: 'Library books',
            help: 'Show edition cards on specific hosted books and Bible pages',
          }),
          switchRow(this._readingCard, {
            key: 'ads_articles_on',
            label: 'House articles',
            help: 'Show relevant book cards on Mere Catholicity essays and guides',
          }),
          switchRow(this._readingCard, {
            key: 'ads_journal_index_on',
            label: 'Journal overview',
            help: 'Show a book card at the foot of journal.html, off by default',
          }),
          switchRow(this._readingCard, {
            key: 'ads_journal_article_on',
            label: 'Journal articles',
            help: 'Show a matched book card on Journal entries, off by default',
          }),
        ],
        savebar: this._readingCard.savebar(kit),
      }),
      card({
        kind: 'settings',
        title: 'Frequency and weighting',
        help: 'Control interlacing cadence and release-schedule impression priority',
        body: [
          numberRow(this._frequencyCard, {
            key: 'ads_feed_every',
            label: 'Feed spacing',
            help: 'Feed posts shown before each interlaced book card',
            min: feedEveryRange.min,
            max: feedEveryRange.max,
            step: 1,
            unit: 'posts',
            clamp: clampFeedEvery,
          }),
          numberRow(this._frequencyCard, {
            key: 'ads_topic_every',
            label: 'Topic spacing',
            help: 'Thread replies shown before each interlaced book card',
            min: topicEveryRange.min,
            max: topicEveryRange.max,
            step: 1,
            unit: 'replies',
            clamp: clampTopicEvery,
          }),
          numberRow(this._frequencyCard, {
            key: 'ads_top_schedule_pct',
            label: 'Priority schedule window',
            help: 'Opening share of the release schedule treated as priority titles',
            more: 'Titles in this opening share of press.merecatholicity.com/schedule/ enter the priority tier.',
            min: topSchedulePctRange.min,
            max: topSchedulePctRange.max,
            step: 1,
            unit: '%',
            clamp: clampTopSchedulePct,
          }),
          numberRow(this._frequencyCard, {
            key: 'ads_top_weight_pct',
            label: 'Priority impression share',
            help: 'Impression share given to titles in the priority schedule window',
            more: 'Default 30% window at 50% share weights early schedule releases to match half of projected sales.',
            min: topWeightPctRange.min,
            max: topWeightPctRange.max,
            step: 1,
            unit: '%',
            clamp: clampTopWeightPct,
          }),
          numberRow(this._frequencyCard, {
            key: 'ads_refresh_mins',
            label: 'Auto-sync interval',
            help: 'How often the worker refreshes the press feed and schedule',
            min: refreshMinsRange.min,
            max: refreshMinsRange.max,
            step: 1,
            unit: 'minutes',
            clamp: clampRefreshMins,
          }),
        ],
        savebar: this._frequencyCard.savebar(kit),
      }),
      this._renderCatalogCard(kit, s),
    ]);
  }
}
customElements.define(ADS_SCREEN.tag, McAdmAds);
