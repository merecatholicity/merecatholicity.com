/* Operations admin screens (Slice S-C, 2026-12-08, docs/architecture/ADMIN_UI.md).
   Defines the three Operations screens on the closed adm-* primitive set:
     - <mc-adm-health>   Health (verdict, daily backup, heartbeats, guards, Back up now)
     - <mc-adm-alerts>   Alerts (Channels settings card + Test actions card)
     - <mc-adm-discord>  Discord (Announce every post settings card + Per-feed subscriptions) */

import { LitElement, nothing } from 'lit';
import { findScreen } from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  SettingsCard,
  act,
  addForm,
  adminPage,
  adminRead,
  adminWrite,
  ago,
  button,
  card,
  empty,
  factRow,
  failed,
  fmtQty,
  item,
  loading,
  pill,
  switchRow,
  textRow,
} from './admin_kit.ts';
import type { AdminKit } from './admin_kit.ts';

const HEALTH_SCREEN = findScreen('health') as AdminScreenSpec;
const ALERTS_SCREEN = findScreen('alerts') as AdminScreenSpec;
const DISCORD_SCREEN = findScreen('discord') as AdminScreenSpec;

function fmtSize(kit: AdminKit, bytes: unknown): string {
  const n = Number(bytes) || 0;
  return kit.fmtBytes ? kit.fmtBytes(n) : fmtQty(n, 'bytes');
}

function capWord(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/* ---- Health (<mc-adm-health>, ?settings=health) ---- */

interface HealthBeat {
  name: string;
  last: number;
  age: number | null;
  stale: boolean;
  stale_after: number;
}

interface HealthBackup {
  at?: number;
  key?: string;
  bytes?: number;
  tables?: number;
  rows?: number;
  ms?: number;
  error?: string;
}

interface HealthNote {
  kind?: string;
  site: string;
  names: string[];
  n: number;
  last: number;
  standing: boolean;
}

interface HealthWebtest {
  at: number;
  pass: number;
  fail: number;
  regressions?: string[];
}

interface HealthData {
  now: number;
  ok: boolean;
  heartbeat: HealthBeat[];
  never: string[];
  open: string[];
  backup: HealthBackup | null;
  object: { key: string; size: number } | null;
  backup_ok?: boolean;
  webtest: HealthWebtest | null;
  egress?: HealthNote[];
  shapes?: HealthNote[];
}

interface HealthPayload {
  ok: boolean;
  health?: HealthData;
  error?: string;
}

interface BackupPayload {
  ok: boolean;
  backup?: HealthBackup;
  error?: string;
}

class McAdmHealth extends LitElement {
  static properties = {
    data: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
    backingUp: { state: true },
    backupStatus: { state: true },
  };

  declare kit: AdminKit | null;
  declare data: HealthData | null;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;
  declare backingUp: boolean;
  declare backupStatus: string;

  constructor() {
    super();
    this.kit = null;
    this.data = null;
    this.err = '';
    this.denied = false;
    this.busy = false;
    this.backingUp = false;
    this.backupStatus = '';
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  private _load(): void {
    const kit = this.kit;
    if (!kit || this.busy) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this.busy = true;
    this.err = '';
    void adminRead(kit, '/admin/health').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      const d = res.data as HealthPayload | undefined;
      if (!res.ok || !d?.health) {
        this.err = 'The health report could not be loaded';
        return;
      }
      this.data = d.health;
    });
  }

  private _refresh(): void {
    if (this.busy) return;
    this.err = '';
    this._load();
  }

  private async _runBackup(): Promise<void> {
    const kit = this.kit;
    if (!kit || this.backingUp) return;
    this.backupStatus = 'Backing up…';
    await act(kit, {
      verb: 'Back up now',
      run: () => adminWrite(kit, '/backup'),
      onBusy: (b) => { this.backingUp = b; },
      onStatus: (msg) => { this.backupStatus = msg; },
      okMessage: (raw) => {
        const d = raw as BackupPayload | undefined;
        const bk = d?.backup;
        if (bk && bk.error) return 'Backup failed: ' + bk.error;
        if (bk && bk.key) {
          return 'Wrote ' + bk.key + ' (' + fmtSize(kit, bk.bytes) + ', ' + (bk.rows ?? 0) + ' rows)';
        }
        return 'Backup did not answer';
      },
    });
    this._load();
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    const headAction = button({
      verb: 'Refresh',
      tone: 'quiet',
      busy: this.busy,
      onPress: () => this._refresh(),
    });

    if (this.denied) {
      return adminPage(kit, this, HEALTH_SCREEN, nothing, { denied: true });
    }
    if (this.err && !this.data) {
      return adminPage(
        kit,
        this,
        HEALTH_SCREEN,
        card({ kind: 'report', title: 'Summary', body: failed(this.err, () => this._refresh()) }),
        { headAction },
      );
    }
    if (!this.data) {
      return adminPage(
        kit,
        this,
        HEALTH_SCREEN,
        card({ kind: 'report', title: 'Summary', body: loading() }),
        { headAction },
      );
    }

    const h = this.data;
    const openList = h.open || [];
    const w = h.webtest;
    const regs = w?.regressions || [];

    const summaryCard = card({
      kind: 'report',
      title: 'Summary',
      help: 'What the worker knows about itself',
      body: [
        factRow({
          label: 'Standing',
          pill: h.ok ? pill('ok', 'All well') : pill('warn', 'Needs a look'),
          value: h.ok ? 'Every check passed' : 'Something needs a look',
        }),
        factRow({
          label: 'Open alerts',
          pill: openList.length ? pill('warn', openList.length + ' open') : pill('ok', 'None'),
          value: openList.length ? openList.join(', ') : 'No condition is currently alerted',
        }),
        w
          ? factRow({
              label: 'Nightly check',
              pill: w.fail > 0 || regs.length > 0 ? pill('warn', w.fail + ' failed') : pill('ok', 'Passed'),
              value: ago(h.now - Number(w.at)) + ': ' + w.pass + ' passed, ' + w.fail + ' failed' +
                (regs.length ? ' — ' + regs.length + (regs.length === 1 ? ' regression: ' : ' regressions: ') + regs.join('; ') : ''),
            })
          : factRow({
              label: 'Nightly check',
              pill: pill('off', 'No report'),
              value: 'No report yet',
            }),
      ],
    });

    const b: HealthBackup = h.backup || {};
    const dailyNever = (h.never || []).includes('daily');
    const backupReadCard = card({
      kind: 'report',
      title: 'Daily backup',
      help: 'Runs at 03:15 UTC and checks that today’s object is in the bucket',
      body: [
        !b.key
          ? factRow({
              label: 'Last backup',
              pill: pill('off', 'Not yet'),
              value: 'None recorded yet (first daily run is at 03:15 UTC)',
            })
          : b.error
            ? factRow({
                label: 'Last backup',
                pill: pill('bad', 'Failed'),
                value: 'Backup failed ' + ago(h.now - Number(b.at)) + ' (' + b.key + '): ' + b.error,
              })
            : factRow({
                label: 'Last backup',
                pill: pill('ok', 'Recorded'),
                value: ago(h.now - Number(b.at)) + ': ' + b.key + ', ' + fmtSize(kit, b.bytes) +
                  ' gzipped, ' + (b.tables ?? 0) + ' tables, ' + (b.rows ?? 0) + ' rows, ' + (b.ms ?? 0) + ' ms',
              }),
        h.object
          ? factRow({
              label: 'Bucket object',
              pill: h.backup_ok === false ? pill('warn', 'Too small') : pill('ok', 'Present'),
              value: h.object.key + ' (' + fmtSize(kit, h.object.size) + ')',
            })
          : factRow({
              label: 'Bucket object',
              pill: dailyNever ? pill('off', 'Pending') : pill('bad', 'Missing'),
              value: dailyNever ? 'No object yet — the daily chain has not run' : 'No object for today or yesterday',
            }),
      ],
    });

    const beats = h.heartbeat || [];
    const heartbeatCard = card({
      kind: 'report',
      title: 'Scheduled heartbeats',
      help: 'Last completed run for each scheduled chain',
      body: beats.length
        ? beats.map((x) =>
            factRow({
              label: capWord(x.name),
              pill: x.stale ? pill('bad', 'Stale') : !x.last ? pill('off', 'Never') : pill('ok', 'Fresh'),
              value: !x.last
                ? 'Never run'
                : x.stale
                  ? ago(x.age ?? 0) + ' — presumed dead after ' + Math.round(x.stale_after / 3600) + ' h'
                  : ago(x.age ?? 0),
            }),
          )
        : empty('No scheduled chains reported'),
    });

    const eg = (h.egress || []).filter((x) => h.now - Number(x.last) < 7 * 86400);
    const sh = (h.shapes || []).filter((x) => h.now - Number(x.last) < 7 * 86400);
    const guardsCard = card({
      kind: 'report',
      title: 'Safety guards',
      help: 'Secret egress and response shape checks over the last 7 days',
      body: [
        factRow({
          label: 'Secret egress',
          pill: eg.some((x) => x.standing)
            ? pill('bad', 'Standing')
            : eg.length
              ? pill('warn', eg.length + ' in 7 days')
              : pill('ok', 'Clear'),
          value: eg.length
            ? eg
                .map(
                  (x) =>
                    x.site +
                    (x.kind === 'enumerated'
                      ? ' (tried to copy the env)'
                      : x.kind === 'frame'
                        ? ' (live frame' + (x.names.length ? ': ' + x.names.join(', ') : '') + ')'
                        : x.names.length
                          ? ' (' + x.names.join(', ') + ')'
                          : '') +
                    ', ' +
                    x.n +
                    '×, last ' +
                    ago(h.now - Number(x.last)),
                )
                .join('; ')
            : 'Nothing refused for carrying a secret',
        }),
        factRow({
          label: 'Response shapes',
          pill: sh.some((x) => x.standing)
            ? pill('bad', 'Standing')
            : sh.length
              ? pill('warn', sh.length + ' in 7 days')
              : pill('ok', 'Clear'),
          value: sh.length
            ? sh.map((x) => x.site + ' (' + x.names.join(', ') + '), ' + x.n + '×, last ' + ago(h.now - Number(x.last))).join('; ')
            : 'Every answer kept its shape',
        }),
      ],
    });

    const backupActionCard = card({
      kind: 'actions',
      title: 'Backup',
      help: 'Run the daily backup now and refresh this report',
      body: button({
        verb: 'Back up now',
        tone: 'primary',
        busy: this.backingUp,
        onPress: () => { void this._runBackup(); },
      }),
      status: this.backupStatus,
    });

    return adminPage(
      kit,
      this,
      HEALTH_SCREEN,
      [summaryCard, backupReadCard, heartbeatCard, guardsCard, backupActionCard],
      { headAction },
    );
  }
}
customElements.define(HEALTH_SCREEN.tag, McAdmHealth);

/* ---- Alerts (<mc-adm-alerts>, ?settings=alerts) ---- */

interface SettingsPayload {
  ok: boolean;
  settings?: Record<string, unknown>;
  error?: string;
}

interface AlertTestPayload {
  ok: boolean;
  email?: boolean;
  discord?: boolean;
  dm?: number;
  channels?: string[];
  errors?: string[];
  error?: string;
}

function validateAlertEmail(v: unknown): string | null {
  const trimmed = String(v ?? '').trim();
  if (trimmed && window.mcCore && !window.mcCore.opsIsEmailAddress(trimmed)) {
    return 'That is not a valid email address';
  }
  return null;
}

class McAdmAlerts extends LitElement {
  static properties = {
    loaded: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
    testing: { state: true },
    testStatus: { state: true },
  };

  declare kit: AdminKit | null;
  declare loaded: boolean;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;
  declare testing: boolean;
  declare testStatus: string;

  private readonly _channels: SettingsCard;

  constructor() {
    super();
    this.kit = null;
    this.loaded = false;
    this.err = '';
    this.denied = false;
    this.busy = false;
    this.testing = false;
    this.testStatus = '';

    this._channels = new SettingsCard(this, {
      screen: 'alerts',
      card: 'channels',
      edgeNote: false,
      getHash: () => this.kit?.state.myHash || '',
      fields: [
        {
          key: 'alert_email',
          read: (s) => String(s.alert_email || ''),
          write: (v) => String(v ?? '').trim(),
          validate: validateAlertEmail,
        },
        {
          key: 'alert_email_on',
          read: (s) => s.alert_email_on !== '0',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'alert_discord_webhook',
          draft: false,
          read: (s) => String(s.alert_discord_webhook || ''),
          write: (v) => String(v ?? '').trim(),
        },
        {
          key: 'alert_discord_on',
          read: (s) => s.alert_discord_on !== '0',
          write: (v) => (v ? '1' : '0'),
        },
        {
          key: 'alert_dm_on',
          read: (s) => s.alert_dm_on !== '0',
          write: (v) => (v ? '1' : '0'),
        },
      ],
      save: (set) => (this.kit ? adminWrite(this.kit, '/admin/settings', { set }) : Promise.resolve({ ok: false, error: 'Not ready' })),
    });
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  private _load(): void {
    const kit = this.kit;
    if (!kit || this.busy) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this.busy = true;
    this.err = '';
    void adminRead(kit, '/admin/settings').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      const d = res.data as SettingsPayload | undefined;
      if (!res.ok || !d?.settings) {
        this.err = 'The alert settings could not be loaded';
        return;
      }
      this._channels.hydrate(d.settings);
      this.loaded = true;
    });
  }

  private async _sendTest(): Promise<void> {
    const kit = this.kit;
    if (!kit || this.testing || this._channels.isDirty) return;
    this.testStatus = 'Sending test alert…';
    await act(kit, {
      verb: 'Send test alert',
      run: () => adminWrite(kit, '/admin/alert-test'),
      onBusy: (b) => { this.testing = b; },
      onStatus: (msg) => { this.testStatus = msg; },
      okMessage: (raw) => {
        const d = raw as AlertTestPayload | undefined;
        const ch = d?.channels || [];
        if (!ch.length) return 'No channel is open — fill a field and turn on its switch, then save';
        const parts: string[] = [];
        if (ch.includes('email')) {
          const addr = String(this._channels.base.alert_email || '').trim();
          parts.push(d?.email ? 'Email: sent to ' + addr : 'Email: refused');
        }
        if (ch.includes('discord')) {
          parts.push(d?.discord ? 'Discord: posted' : 'Discord: refused');
        }
        if (ch.includes('dm')) {
          const n = Number(d?.dm || 0);
          parts.push(n > 0 ? 'DM: sent to ' + n + (n === 1 ? ' admin' : ' admins') : 'DM: refused');
        }
        for (const e of d?.errors || []) parts.push(e);
        return parts.join(' · ');
      },
    });
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, ALERTS_SCREEN, nothing, { denied: true });
    }
    if (this.err) {
      return adminPage(
        kit,
        this,
        ALERTS_SCREEN,
        card({ kind: 'settings', title: 'Channels', body: failed(this.err, () => this._load()) }),
      );
    }
    if (!this.loaded) {
      return adminPage(
        kit,
        this,
        ALERTS_SCREEN,
        card({ kind: 'settings', title: 'Channels', body: loading() }),
      );
    }

    const dirty = this._channels.isDirty;

    const channelsCard = card({
      kind: 'settings',
      title: 'Channels',
      help: 'Where the platform reports failed crons, missing backups, and usage warnings',
      body: [
        textRow(this._channels, {
          key: 'alert_email',
          label: 'Alert email address',
          type: 'email',
          placeholder: 'you@example.org',
          help: 'Sent from alerts@merecatholicity.com; must be a verified Cloudflare destination',
          more: 'Verify this address in Cloudflare under Email Routing, then Destination addresses. Cloudflare mails a confirmation link there; until confirmed, a test alert reports the refusal here.',
          validate: validateAlertEmail,
        }),
        switchRow(this._channels, {
          key: 'alert_email_on',
          label: 'Send alerts by email',
          help: 'Speaks when on and an email address is filled above',
        }),
        textRow(this._channels, {
          key: 'alert_discord_webhook',
          label: 'Alert Discord webhook',
          type: 'url',
          placeholder: 'https://discord.com/api/webhooks/…',
          help: 'Separate from the forum and feed announcement webhooks',
          more: 'Create a channel webhook in Discord under Server Settings, Integrations, then Webhooks, and paste its URL here.',
        }),
        switchRow(this._channels, {
          key: 'alert_discord_on',
          label: 'Send alerts to Discord',
          help: 'Speaks when on and a Discord webhook URL is filled above',
        }),
        switchRow(this._channels, {
          key: 'alert_dm_on',
          label: 'DM every admin',
          help: 'Automated notice to every admin on the roster — no outside setup needed',
        }),
      ],
      savebar: this._channels.savebar(kit),
    });

    const testCard = card({
      kind: 'actions',
      title: 'Test',
      help: dirty
        ? 'Save your changes to test them'
        : 'Send one test alert through every saved and open channel',
      body: button({
        verb: 'Send test alert',
        tone: 'primary',
        disabled: dirty || this._channels.saving,
        busy: this.testing,
        onPress: () => { void this._sendTest(); },
      }),
      status: this.testStatus,
    });

    return adminPage(kit, this, ALERTS_SCREEN, [channelsCard, testCard]);
  }
}
customElements.define(ALERTS_SCREEN.tag, McAdmAlerts);

/* ---- Discord (<mc-adm-discord>, ?discord=1) ---- */

interface DiscordHook {
  id: number;
  scope: string;
  scope_label?: string;
  feed_url: string;
  hook_hint?: string;
  label?: string;
  created_at?: number;
}

interface DiscordListPayload {
  ok: boolean;
  hooks?: DiscordHook[];
  error?: string;
}

interface DiscordAddPayload {
  ok: boolean;
  scope?: string;
  scope_label?: string;
  error?: string;
}

class McAdmDiscord extends LitElement {
  static properties = {
    globalLoaded: { state: true },
    globalErr: { state: true },
    globalBusy: { state: true },
    hooks: { state: true },
    hooksErr: { state: true },
    hooksBusy: { state: true },
    hooksStatus: { state: true },
    adding: { state: true },
    removingId: { state: true },
    denied: { state: true },
  };

  declare kit: AdminKit | null;
  declare globalLoaded: boolean;
  declare globalErr: string;
  declare globalBusy: boolean;
  declare hooks: DiscordHook[] | null;
  declare hooksErr: string;
  declare hooksBusy: boolean;
  declare hooksStatus: string;
  declare adding: boolean;
  declare removingId: number;
  declare denied: boolean;

  private readonly _global: SettingsCard;

  constructor() {
    super();
    this.kit = null;
    this.globalLoaded = false;
    this.globalErr = '';
    this.globalBusy = false;
    this.hooks = null;
    this.hooksErr = '';
    this.hooksBusy = false;
    this.hooksStatus = '';
    this.adding = false;
    this.removingId = 0;
    this.denied = false;

    this._global = new SettingsCard(this, {
      screen: 'discord',
      card: 'global',
      edgeNote: false,
      getHash: () => this.kit?.state.myHash || '',
      fields: [
        {
          key: 'discord_forum_webhook',
          draft: false,
          read: (s) => String(s.discord_forum_webhook || ''),
          write: (v) => String(v ?? '').trim(),
        },
        {
          key: 'discord_feed_webhook',
          draft: false,
          read: (s) => String(s.discord_feed_webhook || ''),
          write: (v) => String(v ?? '').trim(),
        },
        {
          key: 'discord_feed_comments',
          read: (s) => s.discord_feed_comments === '1',
          write: (v) => (v ? '1' : '0'),
        },
      ],
      save: (set) => (this.kit ? adminWrite(this.kit, '/admin/settings', { set }) : Promise.resolve({ ok: false, error: 'Not ready' })),
    });
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._loadAll();
  }

  private _loadAll(): void {
    const kit = this.kit;
    if (!kit) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._loadAll(); });
      return;
    }
    this._loadGlobal();
    this._loadHooks();
  }

  private _loadGlobal(): void {
    const kit = this.kit;
    if (!kit || this.globalBusy || !kit.isAdmin()) return;
    this.globalBusy = true;
    this.globalErr = '';
    void adminRead(kit, '/admin/settings').then((res) => {
      this.globalBusy = false;
      if (res.denied) { this.denied = true; return; }
      const d = res.data as SettingsPayload | undefined;
      if (!res.ok || !d?.settings) {
        this.globalErr = 'The global webhooks could not be loaded';
        return;
      }
      this._global.hydrate(d.settings);
      this.globalLoaded = true;
    });
  }

  private _loadHooks(): void {
    const kit = this.kit;
    if (!kit || this.hooksBusy || !kit.isAdmin()) return;
    this.hooksBusy = true;
    this.hooksErr = '';
    void adminRead(kit, '/admin/discord/list').then((res) => {
      this.hooksBusy = false;
      if (res.denied) { this.denied = true; return; }
      const d = res.data as DiscordListPayload | undefined;
      if (!res.ok || !d) {
        this.hooksErr = 'The subscriptions could not be loaded';
        return;
      }
      this.hooks = Array.isArray(d.hooks) ? d.hooks : [];
    });
  }

  private async _addHook(vals: Record<string, string>): Promise<void> {
    const kit = this.kit;
    if (!kit || this.adding) return;
    const feed_url = (vals.feed_url || '').trim();
    const hook_url = (vals.hook_url || '').trim();
    const label = (vals.label || '').trim();
    if (!feed_url || !hook_url) {
      this.hooksStatus = 'Both a feed URL and a Discord webhook URL are required';
      return;
    }
    const res = await act(kit, {
      verb: 'Add subscription',
      run: () => adminWrite(kit, '/admin/discord/add', { feed_url, hook_url, label }),
      onBusy: (b) => { this.adding = b; },
      onStatus: (msg) => { this.hooksStatus = msg; },
      okMessage: (raw) => {
        const d = raw as DiscordAddPayload | undefined;
        return 'Added ' + (d?.scope_label || d?.scope || 'subscription');
      },
    });
    if (res.ok) {
      this.querySelector<HTMLFormElement>('.adm-add')?.reset();
      this._loadHooks();
    }
  }

  private async _removeHook(h: DiscordHook): Promise<void> {
    const kit = this.kit;
    if (!kit || this.removingId) return;
    const target = h.scope_label || h.scope;
    const res = await act(kit, {
      verb: 'Remove',
      danger: true,
      confirm: 'Stop posting ' + target + ' to Discord?',
      okLabel: 'Remove',
      run: () => adminWrite(kit, '/admin/discord/delete', { id: h.id }),
      onBusy: (b) => { this.removingId = b ? h.id : 0; },
      onStatus: (msg) => { this.hooksStatus = msg; },
      okMessage: 'Removed ' + target,
    });
    if (res.ok) {
      this.hooks = (this.hooks || []).filter((x) => x.id !== h.id);
    }
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, DISCORD_SCREEN, nothing, { denied: true });
    }

    const globalCard = this.globalErr
      ? card({
          kind: 'settings',
          title: 'Announce every post',
          body: failed(this.globalErr, () => this._loadGlobal()),
        })
      : !this.globalLoaded
        ? card({
            kind: 'settings',
            title: 'Announce every post',
            body: loading(),
          })
        : card({
            kind: 'settings',
            title: 'Announce every post',
            help: 'Fire on every new post; leave a webhook blank to turn that channel off',
            body: [
              textRow(this._global, {
                key: 'discord_forum_webhook',
                label: 'Forum posts webhook',
                type: 'url',
                placeholder: 'https://discord.com/api/webhooks/…',
                help: 'Announces every new forum topic and reply',
                more: 'Create a channel webhook in Discord under Server Settings, Integrations, then Webhooks, and paste its URL here.',
              }),
              textRow(this._global, {
                key: 'discord_feed_webhook',
                label: 'Feed posts webhook',
                type: 'url',
                placeholder: 'https://discord.com/api/webhooks/…',
                help: 'Announces every new public feed post',
              }),
              switchRow(this._global, {
                key: 'discord_feed_comments',
                label: 'Also notify on feed comments',
                help: 'Sends comments on feed posts to the feed webhook — noisier as the community grows',
              }),
            ],
            savebar: this._global.savebar(kit),
          });

    const formTpl = addForm({
      id: 'discord-sub',
      kit,
      verb: 'Add subscription',
      busy: this.adding,
      fields: [
        {
          key: 'feed_url',
          label: 'Feed URL',
          type: 'url',
          placeholder: 'https://merecatholicity.com/api/comments/feed?topic=219',
        },
        {
          key: 'hook_url',
          label: 'Discord webhook URL',
          type: 'url',
          placeholder: 'https://discord.com/api/webhooks/…',
        },
        {
          key: 'label',
          label: 'Optional label',
          type: 'text',
          placeholder: 'e.g. #announcements',
          maxLength: 120,
        },
      ],
      onSubmit: (vals) => this._addHook(vals),
    });

    const listBody = this.hooksErr
      ? failed(this.hooksErr, () => this._loadHooks())
      : this.hooks === null
        ? loading()
        : !this.hooks.length
          ? empty('No per-feed subscriptions yet')
          : this.hooks.map((h) =>
              item({
                key: 'dc-' + h.id,
                title: (h.label ? h.label + ' — ' : '') + (h.scope_label || h.scope),
                meta: 'Feed: ' + h.feed_url + ' · Channel: ' + (h.hook_hint || 'webhook'),
                verb: {
                  verb: 'Remove',
                  tone: 'danger',
                  busy: this.removingId === h.id,
                  onPress: () => { void this._removeHook(h); },
                },
              }),
            );

    const subsCard = card({
      kind: 'list',
      title: 'Per-feed subscriptions',
      help: 'Post one feed (?topic=, ?cat=, or ?page=) to one Discord channel',
      body: [formTpl, ...(Array.isArray(listBody) ? listBody : [listBody])],
      status: this.hooksStatus,
    });

    return adminPage(kit, this, DISCORD_SCREEN, [globalCard, subsCard]);
  }
}
customElements.define(DISCORD_SCREEN.tag, McAdmDiscord);
