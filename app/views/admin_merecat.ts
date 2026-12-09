/* merecat admin screen (Slice S-E, docs/architecture/ADMIN_UI.md):
   <mc-adm-merecat-settings> at admin.html?merecatadmin=1.
   Master switch (/admin/settings), Usage today (read card), Daily cap,
   Reasoning, Budget guard, and Standing instructions (/api/merecat/config).
   Per-card Save via SettingsCard only — zero instant-apply or autosave.
   Zero `any`; closed adm-* primitive set only. */

import { LitElement, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { findScreen } from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  SettingsCard,
  adminPage,
  adminRead,
  adminWrite,
  card,
  confirmAsync,
  factRow,
  failed,
  loading,
  numberRow,
  pill,
  selectRow,
  switchRow,
  textRow,
} from './admin_kit.ts';
import type { AdminKit, SelectOption } from './admin_kit.ts';

const SCREEN = findScreen('merecat-settings') as AdminScreenSpec;

/* ---- Wire shapes ---- */

interface SettingsPayload {
  ok: boolean;
  settings?: Record<string, unknown>;
  error?: string;
}

interface ReasoningView {
  on?: boolean;
  default?: string;
  max?: string;
  mention?: string;
  ladder?: ReadonlyArray<string>;
}

interface QuotaView {
  on?: boolean;
  pct?: number;
  configured?: boolean;
  used?: number | null;
  limit?: number | null;
  meter_pct?: number | null;
  resting?: boolean;
  reset_in_h?: number;
  stale?: boolean;
  unread?: boolean;
}

interface BackendsPayload {
  ok: boolean;
  model?: string;
  mention_effort?: string;
  reasoning?: ReasoningView;
  quota?: QuotaView;
  temperature?: number;
  band_weights?: string;
  max_tokens?: number;
  topk?: number;
  last_ingest?: string;
  last_ingest_by?: string;
  cloudflare?: { online?: boolean; today?: number; gcap?: number };
  error?: string;
}

interface AboutPayload {
  ok: boolean;
  model?: string;
  user_daily?: number;
  user_cap_on?: boolean | number;
  global_daily?: number;
  persona?: string;
  chunks?: number;
  works?: ReadonlyArray<{ id: string; title: string }>;
  today?: number;
  error?: string;
}

/* ---- Helpers ---- */

function syncMerecatMirror(on: boolean): void {
  try {
    if (on) localStorage.setItem('mc-merecat', '1');
    else localStorage.removeItem('mc-merecat');
  } catch (err) {
    void err;
  }
  try {
    document.dispatchEvent(new CustomEvent('mc-merecat-change', { detail: { on } }));
  } catch (err) {
    void err;
  }
}

function merecatResetLocal(): string {
  const d = new Date();
  const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  try {
    return next.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return 'midnight UTC';
  }
}

function clampUserDaily(v: unknown): number {
  return Math.max(1, Math.min(500, Math.floor(Number(v) || 10)));
}

function clampGuardPct(v: unknown): number {
  const core = window.mcCore;
  if (core) return core.merecatQuotaGuardPctFrom(v);
  return Math.max(10, Math.min(99, Math.floor(Number(v) || 95)));
}

function effortOptions(): SelectOption[] {
  const core = window.mcCore;
  const ladder = core ? core.merecatEffortLadder : ['off', 'low', 'medium', 'high', 'xhigh', 'max'];
  return ladder.map((lv) => ({
    value: lv,
    label: core ? core.merecatEffortLabel(lv) : lv,
  }));
}

/* ---- merecat settings (<mc-adm-merecat-settings>) ---- */

class McAdmMerecatSettings extends LitElement {
  static properties = {
    denied: { state: true },
    settingsBusy: { state: true },
    settingsErr: { state: true },
    settingsReady: { state: true },
    backendsData: { state: true },
    backendsBusy: { state: true },
    backendsErr: { state: true },
    aboutData: { state: true },
    aboutBusy: { state: true },
    aboutErr: { state: true },
  };

  declare kit: AdminKit | null;
  declare denied: boolean;
  declare settingsBusy: boolean;
  declare settingsErr: string;
  declare settingsReady: boolean;
  declare backendsData: BackendsPayload | null;
  declare backendsBusy: boolean;
  declare backendsErr: string;
  declare aboutData: AboutPayload | null;
  declare aboutBusy: boolean;
  declare aboutErr: string;

  private _started = false;
  private readonly _masterCard: SettingsCard;
  private readonly _capCard: SettingsCard;
  private readonly _reasoningCard: SettingsCard;
  private readonly _guardCard: SettingsCard;
  private readonly _personaCard: SettingsCard;

  constructor() {
    super();
    this.kit = null;
    this.denied = false;
    this.settingsBusy = false;
    this.settingsErr = '';
    this.settingsReady = false;
    this.backendsData = null;
    this.backendsBusy = false;
    this.backendsErr = '';
    this.aboutData = null;
    this.aboutBusy = false;
    this.aboutErr = '';

    const getHash = () => this.kit?.state.myHash || '';

    this._masterCard = new SettingsCard(this, {
      screen: SCREEN.id,
      card: 'master',
      getHash,
      edgeNote: true,
      fields: [
        {
          key: 'merecat_enabled',
          read: (s) => (window.mcCore
            ? window.mcCore.merecatSwitchOnFrom(s.merecat_enabled)
            : String(s.merecat_enabled || '').trim() === '1'),
          write: (v) => (v ? '1' : '0'),
          confirmOff:
            'Turn merecat off for everyone? The Merecat tab, ask page, @merecat mentions, and reader chip will disappear until you switch it back on. Conversations and settings are kept.',
        },
      ],
      save: async (dirtySet) => {
        if (!this.kit) return { ok: false, error: 'Not ready' };
        const res = await adminWrite(this.kit, '/admin/settings', { set: dirtySet });
        if (res.ok && 'merecat_enabled' in dirtySet) {
          syncMerecatMirror(dirtySet.merecat_enabled === '1');
        }
        return res;
      },
    });

    this._capCard = new SettingsCard(this, {
      screen: SCREEN.id,
      card: 'cap',
      getHash,
      edgeNote: true,
      fields: [
        {
          key: 'user_cap_on',
          read: (s) => !!s.user_cap_on,
          write: (v) => (v ? 1 : 0),
        },
        {
          key: 'user_daily',
          read: (s) => String(clampUserDaily(s.user_daily)),
          write: (v) => clampUserDaily(v),
        },
      ],
      save: async (dirtySet) => {
        if (!this.kit) return { ok: false, error: 'Not ready' };
        return adminWrite(this.kit, '/config', { config: dirtySet }, 'merecat');
      },
    });

    this._reasoningCard = new SettingsCard(this, {
      screen: SCREEN.id,
      card: 'reasoning',
      getHash,
      edgeNote: true,
      fields: [
        {
          key: 'reasoning_on',
          read: (s) => !!s.reasoning_on,
          write: (v) => (v ? 1 : 0),
        },
        {
          key: 'reasoning_default',
          read: (s) => {
            const core = window.mcCore;
            return core
              ? core.merecatEffortParse(core.merecatReasoningDefaults.deflt, s.reasoning_default)
              : String(s.reasoning_default || 'low');
          },
          write: (v) => {
            const core = window.mcCore;
            return core ? core.merecatEffortParse(core.merecatReasoningDefaults.deflt, v) : String(v || 'low');
          },
        },
        {
          key: 'reasoning_max',
          read: (s) => {
            const core = window.mcCore;
            return core
              ? core.merecatEffortParse(core.merecatReasoningDefaults.max, s.reasoning_max)
              : String(s.reasoning_max || 'high');
          },
          write: (v) => {
            const core = window.mcCore;
            return core ? core.merecatEffortParse(core.merecatReasoningDefaults.max, v) : String(v || 'high');
          },
        },
        {
          key: 'mention_effort',
          read: (s) => {
            const core = window.mcCore;
            return core
              ? core.merecatEffortParse(core.merecatReasoningDefaults.mention, s.mention_effort)
              : String(s.mention_effort || 'high');
          },
          write: (v) => {
            const core = window.mcCore;
            return core ? core.merecatEffortParse(core.merecatReasoningDefaults.mention, v) : String(v || 'high');
          },
        },
      ],
      save: async (dirtySet) => {
        if (!this.kit) return { ok: false, error: 'Not ready' };
        return adminWrite(this.kit, '/config', { config: dirtySet }, 'merecat');
      },
    });

    this._guardCard = new SettingsCard(this, {
      screen: SCREEN.id,
      card: 'guard',
      getHash,
      edgeNote: true,
      fields: [
        {
          key: 'quota_guard_on',
          read: (s) => !!s.quota_guard_on,
          write: (v) => (v ? 1 : 0),
        },
        {
          key: 'quota_guard_pct',
          read: (s) => String(clampGuardPct(s.quota_guard_pct)),
          write: (v) => clampGuardPct(v),
        },
      ],
      save: async (dirtySet) => {
        if (!this.kit) return { ok: false, error: 'Not ready' };
        const res = await adminWrite(this.kit, '/config', { config: dirtySet }, 'merecat');
        if (res.ok) this._refreshBackendsFacts();
        return res;
      },
    });

    this._personaCard = new SettingsCard(this, {
      screen: SCREEN.id,
      card: 'persona',
      getHash,
      edgeNote: true,
      fields: [
        {
          key: 'persona',
          read: (s) => String(s.persona ?? ''),
          write: (v) => String(v ?? '').trim(),
          validate: (v) => (String(v ?? '').trim() ? null : 'Standing instructions cannot be empty'),
        },
      ],
      save: async (dirtySet) => {
        if (!this.kit) return { ok: false, error: 'Not ready' };
        const text = String(dirtySet.persona || '').trim();
        if (!text) return { ok: false, error: 'Standing instructions cannot be empty' };
        const prev = String(this._personaCard.base.persona || '').trim();
        if (text.length < 200 && prev.length > 0) {
          const ok = await confirmAsync(
            this.kit,
            'These instructions are shorter than 200 characters. Replace the librarian’s whole standing instructions with them?',
            { okLabel: 'Replace', danger: true },
          );
          if (!ok) {
            queueMicrotask(() => queueMicrotask(() => {
              this._personaCard.status = '';
              this.requestUpdate();
            }));
            return { ok: false };
          }
        }
        return adminWrite(this.kit, '/config', { persona: text }, 'merecat');
      },
    });
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._startLoads();
  }

  private _startLoads(): void {
    const kit = this.kit;
    if (!kit || this._started) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._startLoads(); });
      return;
    }
    this._started = true;
    this._loadSettings();
    this._loadBackends();
    this._loadAbout();
  }

  private _loadSettings(): void {
    const kit = this.kit;
    if (!kit || this.settingsBusy) return;
    this.settingsBusy = true;
    this.settingsErr = '';
    void adminRead<SettingsPayload>(kit, '/admin/settings').then((res) => {
      this.settingsBusy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.settingsErr = 'Could not load master switch';
        return;
      }
      this._masterCard.hydrate(res.data.settings || {});
      this.settingsReady = true;
    });
  }

  private _loadBackends(): void {
    const kit = this.kit;
    if (!kit || this.backendsBusy) return;
    this.backendsBusy = true;
    this.backendsErr = '';
    void adminRead<BackendsPayload>(kit, '/backends', undefined, 'merecat').then((res) => {
      this.backendsBusy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.backendsErr = 'Could not load librarian dials';
        return;
      }
      const b = res.data;
      this.backendsData = b;
      const core = window.mcCore;
      const r = b.reasoning || {};
      this._reasoningCard.hydrate({
        reasoning_on: !!r.on,
        reasoning_default: r.default ?? (core ? core.merecatReasoningDefaults.deflt : 'low'),
        reasoning_max: r.max ?? (core ? core.merecatReasoningDefaults.max : 'high'),
        mention_effort: r.mention ?? b.mention_effort ?? (core ? core.merecatReasoningDefaults.mention : 'high'),
      });
      const g = b.quota || {};
      this._guardCard.hydrate({
        quota_guard_on: g.on !== undefined ? !!g.on : (core ? core.merecatQuotaGuardDefaults.on : true),
        quota_guard_pct: g.pct ?? (core ? core.merecatQuotaGuardDefaults.pct : 95),
      });
    });
  }

  private _refreshBackendsFacts(): void {
    const kit = this.kit;
    if (!kit) return;
    void adminRead<BackendsPayload>(kit, '/backends', undefined, 'merecat').then((res) => {
      if (res.ok && res.data) this.backendsData = res.data;
    });
  }

  private _loadAbout(): void {
    const kit = this.kit;
    if (!kit || this.aboutBusy) return;
    this.aboutBusy = true;
    this.aboutErr = '';
    void adminRead<AboutPayload>(kit, '/about', undefined, 'merecat').then((res) => {
      this.aboutBusy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.aboutErr = 'Could not load daily cap and standing instructions';
        return;
      }
      const d = res.data;
      this.aboutData = d;
      this._capCard.hydrate({
        user_cap_on: !!d.user_cap_on,
        user_daily: d.user_daily ?? 10,
      });
      this._personaCard.hydrate({
        persona: d.persona ?? '',
      });
    });
  }

  /* ---- Card renderers ---- */

  private _renderMasterCard(kit: AdminKit): TemplateResult {
    const title = 'Master switch';
    const help = 'Turn merecat on or off across the whole site for everyone, admins included';
    if (this.settingsErr) {
      return card({ kind: 'settings', title, help, body: failed(this.settingsErr, () => this._loadSettings()) });
    }
    if (!this.settingsReady) {
      return card({ kind: 'settings', title, help, body: loading() });
    }
    const on = !!this._masterCard.get<boolean>('merecat_enabled');
    return card({
      kind: 'settings',
      title,
      help,
      body: switchRow(this._masterCard, {
        key: 'merecat_enabled',
        label: on ? 'merecat is on' : 'merecat is off',
        help: 'Controls the Merecat tab, ask page, @merecat mentions, and reader chip',
        more: 'Off hides merecat everywhere, including from admins. Nothing is deleted: conversations, the shelf, and these settings wait until you switch it back on. This page and merecat questions stay open to admins, and system alerts still arrive.',
      }),
      savebar: this._masterCard.savebar(kit),
    });
  }

  private _guardFact(g: QuotaView): TemplateResult {
    if (!g.configured) {
      return factRow({
        label: 'Guard status',
        value: 'No meter configured',
        pill: pill('off', 'Inactive'),
        help: 'Set CF_USAGE_TOKEN beside CF_ACCOUNT_ID; until then only question caps apply',
      });
    }
    if (!g.on) {
      return factRow({
        label: 'Guard status',
        value: 'Guard switched off',
        pill: pill('off', 'Off'),
        help: 'Question caps still apply until Cloudflare refuses or bills',
      });
    }
    if (g.unread) {
      return factRow({
        label: 'Guard status',
        value: 'Meter could not be read',
        pill: pill('warn', 'Open'),
        help: 'Guard stands open until a read succeeds (worker log: merecat_quota_unread)',
      });
    }
    const hours = Number(g.reset_in_h || 1);
    return factRow({
      label: 'Guard status',
      value: g.resting
        ? 'Resting for about ' + hours + (hours === 1 ? ' hour' : ' hours')
        : (g.meter_pct ?? 0) + '% of free day spent',
      pill: g.resting ? pill('bad', 'Resting') : pill('ok', 'Guarding'),
      help:
        Math.round(Number(g.used || 0)).toLocaleString() +
        ' of ' +
        Number(g.limit || 0).toLocaleString() +
        ' neurons spent — rests at ' +
        (g.pct ?? 95) +
        '%' +
        (g.stale ? ' (reading up to 15 min old)' : ''),
    });
  }

  private _renderUsageCard(): TemplateResult {
    const title = 'Usage today';
    const help = 'Live counters from Cloudflare Workers AI and the librarian shelf';
    const b = this.backendsData;
    const d = this.aboutData;
    if (!b && !d) {
      if (this.backendsErr && this.aboutErr) {
        return card({
          kind: 'read',
          title,
          help,
          body: failed('Could not load merecat usage', () => {
            this._loadBackends();
            this._loadAbout();
          }),
        });
      }
      return card({ kind: 'read', title, help, body: loading() });
    }

    const rows: Array<TemplateResult | typeof nothing> = [];
    const today = d?.today ?? b?.cloudflare?.today;
    const gcap = d?.global_daily ?? b?.cloudflare?.gcap;
    if (today != null && gcap != null) {
      const qPill = gcap > 0 && today >= gcap
        ? pill('bad', 'Limit reached')
        : gcap > 0 && today >= Math.floor(gcap * 0.8)
          ? pill('warn', 'Near limit')
          : nothing;
      rows.push(factRow({
        label: 'Shared questions',
        value: Number(today).toLocaleString() + ' of ' + Number(gcap).toLocaleString(),
        pill: qPill,
        help: 'Counters renew at ' + merecatResetLocal() + ' your time (midnight UTC)',
      }));
    }

    const g = b?.quota;
    if (g) {
      if (!g.configured) {
        rows.push(factRow({
          label: 'Workers AI neurons',
          value: 'No analytics token',
          pill: pill('off', 'Unconfigured'),
          help: 'Set CF_USAGE_TOKEN beside CF_ACCOUNT_ID to read the daily neuron meter',
        }));
      } else if (g.unread) {
        rows.push(factRow({
          label: 'Workers AI neurons',
          value: 'Meter unavailable',
          pill: pill('warn', 'Unread'),
          help: 'Guard stands open until a reading succeeds',
        }));
      } else if (!g.on) {
        rows.push(factRow({
          label: 'Workers AI neurons',
          value: 'Guard off',
          pill: pill('off', 'Unguarded'),
          help: 'Question caps still apply; Workers AI bills past the free day',
        }));
      } else {
        const hours = Number(g.reset_in_h || 1);
        rows.push(factRow({
          label: 'Workers AI neurons',
          value: Math.round(Number(g.used || 0)).toLocaleString() + ' of ' + Number(g.limit || 0).toLocaleString() + ' (' + (g.meter_pct ?? 0) + '%)',
          pill: g.resting ? pill('bad', 'Resting') : pill('ok', 'Active'),
          help: g.resting
            ? 'merecat is resting — renews in about ' + hours + (hours === 1 ? ' hour' : ' hours')
            : 'Rests at ' + (g.pct ?? 95) + '%' + (g.stale ? ' — reading up to 15 min old' : ''),
        }));
      }
    }

    const model = b?.model || d?.model;
    if (model) {
      rows.push(factRow({
        label: 'Model',
        value: model,
        help: 'Cloudflare Workers AI',
      }));
    }

    if (d) {
      const worksN = d.works ? d.works.length : 0;
      const chunksN = Number(d.chunks || 0);
      const shelfHelp = b
        ? (b.last_ingest
            ? 'Last pushed ' + b.last_ingest + ' by ' + (b.last_ingest_by === 'local' ? 'a hand run' : 'pipeline run ' + b.last_ingest_by)
            : 'Not pushed through the pipeline yet')
        : undefined;
      rows.push(factRow({
        label: 'Library shelf',
        value: worksN.toLocaleString() + ' works · ' + chunksN.toLocaleString() + ' chunks',
        help: shelfHelp,
      }));
    }

    if (b) {
      rows.push(factRow({
        label: 'Pipeline parameters',
        value: 'Temperature ' + b.temperature + ' · top-k ' + b.topk + ' · ' + Number(b.max_tokens || 0).toLocaleString() + ' tokens',
        help: 'Owned by librarian/config.yml and pushed by the pipeline',
        more: 'Band weights: ' + (b.band_weights || 'default'),
      }));
    }

    return card({ kind: 'read', title, help, body: rows });
  }

  private _renderCapCard(kit: AdminKit): TemplateResult {
    const title = 'Daily cap';
    const help = 'Per-member question limit that also governs @merecat mentions in threads';
    if (this.aboutErr) {
      return card({ kind: 'settings', title, help, body: failed(this.aboutErr, () => this._loadAbout()) });
    }
    if (!this.aboutData) {
      return card({ kind: 'settings', title, help, body: loading() });
    }
    return card({
      kind: 'settings',
      title,
      help,
      body: [
        switchRow(this._capCard, {
          key: 'user_cap_on',
          label: 'Cap questions per member',
          help: 'Off lets members draw freely until the shared daily budget is spent',
          more: 'Admins are never stopped by the per-member cap, though their questions still count toward the shared daily budget.',
        }),
        numberRow(this._capCard, {
          key: 'user_daily',
          label: 'Member daily limit',
          help: 'Questions each member may ask per UTC day while the cap is on',
          unit: 'questions',
          range: [1, 500],
          step: 1,
          clamp: (n) => clampUserDaily(n),
        }),
      ],
      savebar: this._capCard.savebar(kit),
    });
  }

  private _renderReasoningCard(kit: AdminKit): TemplateResult {
    const title = 'Reasoning';
    const help = 'Allow Qwen3 thinking and bound how deeply readers and mentions may reason';
    if (this.backendsErr) {
      return card({ kind: 'settings', title, help, body: failed(this.backendsErr, () => this._loadBackends()) });
    }
    if (!this.backendsData) {
      return card({ kind: 'settings', title, help, body: loading() });
    }
    const opts = effortOptions();
    return card({
      kind: 'settings',
      title,
      help,
      body: [
        switchRow(this._reasoningCard, {
          key: 'reasoning_on',
          label: 'Allow librarian reasoning',
          help: 'Off replies at once; on lets readers choose a level up to the ceiling',
          more: 'Thinking streams inside tags the worker strips before sending, but every level above Off spends extra output tokens and Workers AI neurons from the shared daily budget. Watch Usage after turning this on.',
        }),
        selectRow(this._reasoningCard, {
          key: 'reasoning_default',
          label: 'Default reader level',
          help: 'Starting reasoning level for a member who has not chosen one',
          options: opts,
        }),
        selectRow(this._reasoningCard, {
          key: 'reasoning_max',
          label: 'Highest reader level',
          help: 'Ceiling enforced on the server for every ask and mention',
          options: opts,
        }),
        selectRow(this._reasoningCard, {
          key: 'mention_effort',
          label: 'Mention reasoning level',
          help: 'Level used for @merecat replies in threads, clamped to the ceiling',
          options: opts,
        }),
      ],
      savebar: this._reasoningCard.savebar(kit),
    });
  }

  private _renderGuardCard(kit: AdminKit): TemplateResult {
    const title = 'Budget guard';
    const help = 'Rest merecat before the account’s free daily Workers AI neurons run out';
    if (this.backendsErr) {
      return card({ kind: 'settings', title, help, body: failed(this.backendsErr, () => this._loadBackends()) });
    }
    if (!this.backendsData) {
      return card({ kind: 'settings', title, help, body: loading() });
    }
    const g = this.backendsData.quota || {};
    return card({
      kind: 'settings',
      title,
      help,
      body: [
        this._guardFact(g),
        switchRow(this._guardCard, {
          key: 'quota_guard_on',
          label: 'Guard daily AI budget',
          help: 'Rest merecat at the threshold below, including for admins',
          more: 'Before every question and @merecat mention, the worker checks the account’s Workers AI neuron meter and rests merecat at the line until midnight UTC. Switch off to keep answering past the free pool (Cloudflare may refuse or bill).',
        }),
        numberRow(this._guardCard, {
          key: 'quota_guard_pct',
          label: 'Rest threshold',
          help: 'Share of the free daily Workers AI pool where merecat stops',
          more: 'The line is a margin, not the wall: analytics trail spend by a minute or two, reasoning spends more neurons, and forum image screening shares the same pool.',
          unit: '%',
          range: [10, 99],
          step: 1,
          clamp: (n) => clampGuardPct(n),
        }),
      ],
      savebar: this._guardCard.savebar(kit),
    });
  }

  private _renderPersonaCard(kit: AdminKit): TemplateResult {
    const title = 'Standing instructions';
    const help = 'System prompt sent verbatim to the model until librarian/persona.md is next edited';
    if (this.aboutErr) {
      return card({ kind: 'settings', title, help, body: failed(this.aboutErr, () => this._loadAbout()) });
    }
    if (!this.aboutData) {
      return card({ kind: 'settings', title, help, body: loading() });
    }
    return card({
      kind: 'settings',
      title,
      help,
      body: textRow(this._personaCard, {
        key: 'persona',
        label: 'System prompt',
        help: 'Changes reach every edge isolate within about five minutes',
        more: 'A save here stands until librarian/persona.md in the repository is next edited and pushed by the daily ingest.',
        type: 'textarea',
        rows: 14,
      }),
      savebar: this._personaCard.savebar(kit),
    });
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, SCREEN, nothing, { denied: true });
    }
    return adminPage(kit, this, SCREEN, [
      this._renderMasterCard(kit),
      this._renderUsageCard(),
      this._renderCapCard(kit),
      this._renderReasoningCard(kit),
      this._renderGuardCard(kit),
      this._renderPersonaCard(kit),
    ]);
  }
}

customElements.define(SCREEN.tag, McAdmMerecatSettings);
