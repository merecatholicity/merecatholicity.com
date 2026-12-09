/* Admin UI entry chunk (Admin UI S0, 2026-12-08, docs/architecture/ADMIN_UI.md).
   Registers window.mcViews.admin = mountAdmin, statically imports the five
   screen modules (Slices A, B, C, E), and defines the four S0 screens on the
   closed adm-* primitive set:
     - <mc-adm-hub>             Administration hub (registry + LEGACY_DOORS + live pills)
     - <mc-adm-usage>           Usage (Cloudflare free-tier meters)
     - <mc-adm-merecat-threads> merecat questions (observe list)
     - <mc-adm-merecat-thread>  Conversation N (observe transcript) */

import { LitElement, html, nothing } from 'lit';
import {
  HUB_SCREEN,
  findScreen,
  hubGroupsFor,
} from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  adminPage,
  adminRead,
  button,
  card,
  empty,
  factRow,
  failed,
  hubGroup,
  item,
  loading,
  meterRow,
  mountAdmin,
  note,
  pager,
  pill,
  readHubPills,
  transcript,
} from './admin_kit.ts';
import type {
  AdminKit,
  HubPillData,
  MeterRowSpec,
  TranscriptMessage,
} from './admin_kit.ts';

/* Static imports for the five parallel slice modules (same lazy admin chunk). */
import './admin_people.ts';
import './admin_moderation.ts';
import './admin_settings.ts';
import './admin_ops.ts';
import './admin_merecat.ts';

const USAGE_SCREEN = findScreen('usage') as AdminScreenSpec;
const THREADS_SCREEN = findScreen('merecat-threads') as AdminScreenSpec;
const THREAD_SCREEN = findScreen('merecat-thread') as AdminScreenSpec;

/* ---- Administration Hub (<mc-adm-hub>) ---- */

class McAdmHub extends LitElement {
  static properties = {
    pills: { state: true },
  };
  declare kit: AdminKit | null;
  declare pills: HubPillData;
  private _pillsAsked = false;

  constructor() {
    super();
    this.kit = null;
    this.pills = {};
  }

  createRenderRoot() { return this; }

  private _askPills(): void {
    const kit = this.kit;
    if (!kit || this._pillsAsked) return;
    if (!kit.isAdmin()) {
      if (kit.state.key && !kit.state.profileLoaded) {
        kit.onProfile(() => { this.requestUpdate(); this._askPills(); });
      }
      return;
    }
    this._pillsAsked = true;
    /* D8: two cheap reads after first paint, never awaited by first paint. */
    queueMicrotask(() => {
      readHubPills(kit, (patch) => {
        this.pills = { ...this.pills, ...patch };
      });
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this._askPills();
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    const groups = hubGroupsFor((tag) => !!customElements.get(tag));
    const body = groups.map((g) =>
      hubGroup(
        g.cat,
        g.entries.map((e) => {
          const p =
            e.pillKey === 'health' && this.pills.health
              ? pill(this.pills.health.tone, this.pills.health.text)
              : e.pillKey === 'pending' && this.pills.pending
                ? pill(this.pills.pending.tone, this.pills.pending.text)
                : nothing;
          return item({
            key: e.id,
            title: e.title,
            meta: e.purpose,
            href: e.href,
            pill: p,
          });
        }),
      ),
    );
    return adminPage(kit, this, HUB_SCREEN, body);
  }
}
customElements.define(HUB_SCREEN.tag, McAdmHub);

/* ---- Usage (<mc-adm-usage>) ---- */

const USAGE_GROUPS = ['workers', 'ai', 'd1', 'do', 'r2', 'vectorize', 'turn', 'turnstile', 'cron'] as const;

interface UsagePayload {
  ok: boolean;
  configured?: boolean;
  rows?: MeterRowSpec[];
  products?: Record<string, string>;
  check_utc?: string;
  free_as_of?: string;
  error?: string;
}

class McAdmUsage extends LitElement {
  static properties = {
    data: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
  };
  declare kit: AdminKit | null;
  declare data: UsagePayload | null;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;

  constructor() {
    super();
    this.kit = null;
    this.data = null;
    this.err = '';
    this.denied = false;
    this.busy = false;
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
    void adminRead<UsagePayload>(kit, '/admin/usage').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = 'The usage report could not be loaded';
        return;
      }
      this.data = res.data;
    });
  }

  private _refresh(): void {
    if (this.busy) return;
    this.data = null;
    this.err = '';
    this._load();
  }

  private _setupCard() {
    return card({
      kind: 'report',
      title: 'Analytics token required',
      help: 'The monitor reads account usage through the Cloudflare analytics API with a read-only token',
      body: html`
        <ol class="adm-setup-list">
          <li>In the Cloudflare dashboard open <strong>Manage account → Account API tokens → Create token → Custom token</strong>.</li>
          <li>Grant the single permission <strong>Account · Account Analytics · Read</strong>, include this account, and create it.</li>
          <li>From your deploy environment run <code>cd comments-worker && npx wrangler secret put CF_USAGE_TOKEN</code> and paste the token.</li>
        </ol>
        ${note('No redeploy needed — refresh this screen and the meters appear, and the daily 23:30 UTC check starts alerting at once. Revoke the token in Cloudflare any time.')}
      `,
    });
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
      return adminPage(kit, this, USAGE_SCREEN, nothing, { denied: true });
    }
    if (this.err) {
      return adminPage(
        kit,
        this,
        USAGE_SCREEN,
        card({ kind: 'report', title: 'Meters', body: failed(this.err, () => this._refresh()) }),
        { headAction },
      );
    }
    if (!this.data) {
      return adminPage(
        kit,
        this,
        USAGE_SCREEN,
        card({ kind: 'report', title: 'Meters', body: loading() }),
        { headAction },
      );
    }
    const d = this.data;
    if (!d.configured) {
      return adminPage(kit, this, USAGE_SCREEN, this._setupCard(), { headAction });
    }

    const rows = d.rows || [];
    const measured = rows.filter((r) => !r.declared);
    const worst = measured.reduce<MeterRowSpec | null>(
      (w, r) => (r.pct != null && (!w || r.pct > (w.pct ?? -1)) ? r : w),
      null,
    );
    const overN = measured.filter((r) => r.pct != null && r.pct >= 100).length;
    const hotN = measured.filter((r) => r.pct != null && r.pct >= 80).length;

    const verdictPill = overN > 0
      ? pill('bad', overN + ' over limit')
      : hotN > 0
        ? pill('warn', hotN + ' near limit')
        : pill('ok', 'All inside free tier');

    const verdictCard = card({
      kind: 'report',
      title: 'Summary',
      help: 'Live from the Cloudflare analytics API',
      body: [
        factRow({
          label: 'Standing',
          value: hotN > 0
            ? hotN + (hotN === 1 ? ' meter at 80% or above' : ' meters at 80% or above')
            : 'Every measured meter is inside the free tier',
          pill: verdictPill,
        }),
        worst
          ? factRow({
              label: 'Closest to limit',
              value: worst.label + ' (' + worst.pct + '%)',
            })
          : nothing,
        factRow({
          label: 'Daily alert check',
          value: (d.check_utc || '23:30') + ' UTC',
          help: 'Notifies admins when a measured meter reaches 80% or its ceiling',
        }),
      ],
    });

    const productCards = USAGE_GROUPS
      .filter((p) => rows.some((r) => r.product === p))
      .map((p) =>
        card({
          kind: 'report',
          title: (d.products && d.products[p]) || p,
          body: rows.filter((r) => r.product === p).map((r) => meterRow(r)),
        }),
      );

    const foot = note(
      'Daily meters reset at 00:00 UTC; monthly meters follow the calendar month; stored bars are standing totals. Declared counts such as cron slots are shown for reference and never alert. Unmetered on the free plan: CDN bandwidth, Email Routing, rate-limit bindings, and WebSocket traffic.' +
      (d.free_as_of ? ' Free-plan ceilings as published ' + d.free_as_of + '.' : ''),
    );

    return adminPage(kit, this, USAGE_SCREEN, [verdictCard, ...productCards, foot], { headAction });
  }
}
customElements.define(USAGE_SCREEN.tag, McAdmUsage);

/* ---- merecat questions (<mc-adm-merecat-threads>) ---- */

interface MerecatThreadSummary {
  id: number;
  title?: string;
  hash: string;
  nick?: string;
  msgs?: number;
  last_at: number;
  saved?: boolean | number;
}

interface MerecatThreadsPayload {
  ok: boolean;
  threads?: MerecatThreadSummary[];
  total?: number;
  per?: number;
  page?: number;
  error?: string;
}

class McAdmMerecatThreads extends LitElement {
  static properties = {
    data: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
  };
  declare kit: AdminKit | null;
  declare data: MerecatThreadsPayload | null;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;

  constructor() {
    super();
    this.kit = null;
    this.data = null;
    this.err = '';
    this.denied = false;
    this.busy = false;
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
    const pageNum = Math.max(1, Math.floor(Number(new URLSearchParams(location.search).get('p')) || 1));
    void adminRead<MerecatThreadsPayload>(kit, '/admin/threads', { p: pageNum }, 'merecat').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = 'Could not load conversations';
        return;
      }
      this.data = res.data;
    });
  }

  private _retry(): void {
    this.data = null;
    this.err = '';
    this._load();
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, THREADS_SCREEN, nothing, { denied: true });
    }

    const help = 'Questions asked in the last thirty days, newest first — read only, you cannot ask or reply here';
    if (this.err) {
      return adminPage(
        kit,
        this,
        THREADS_SCREEN,
        card({ kind: 'observe', title: 'Recent conversations', help, body: failed(this.err, () => this._retry()) }),
      );
    }
    if (!this.data) {
      return adminPage(
        kit,
        this,
        THREADS_SCREEN,
        card({ kind: 'observe', title: 'Recent conversations', help, body: loading() }),
      );
    }
    const list = this.data.threads || [];
    if (!list.length) {
      return adminPage(
        kit,
        this,
        THREADS_SCREEN,
        card({ kind: 'observe', title: 'Recent conversations', help, body: empty('No conversations yet') }),
      );
    }

    const rows = list.map((t) => {
      const q = Math.max(0, Math.ceil((t.msgs || 0) / 2));
      const who = t.nick || kit.displayName(t.hash);
      const meta = html`Asked by <a class="adm-link" href=${kit.profileHref(t.hash)}>${who}</a> · ${q} ${q === 1 ? 'question' : 'questions'} · ${kit.fmtDateTime(t.last_at)}`;
      return item({
        key: 'mt-' + t.id,
        title: t.title || ('Conversation ' + t.id),
        href: 'admin.html?merecatthread=' + t.id,
        meta,
        pill: t.saved ? pill('ok', 'Saved') : nothing,
      });
    });

    const pages = pager(
      this.data.total || 0,
      this.data.per || 20,
      this.data.page || 1,
      (i) => 'admin.html?merecatthreads=1&p=' + i,
    );

    return adminPage(kit, this, THREADS_SCREEN, [
      card({ kind: 'observe', title: 'Recent conversations', help, body: rows }),
      pages,
    ]);
  }
}
customElements.define(THREADS_SCREEN.tag, McAdmMerecatThreads);

/* ---- Conversation N (<mc-adm-merecat-thread>) ---- */

interface MerecatThreadPayload {
  ok: boolean;
  chat?: { id: number; hash: string; nick?: string; title?: string; created_at: number };
  msgs?: TranscriptMessage[];
  error?: string;
}

class McAdmMerecatThread extends LitElement {
  static properties = {
    data: { state: true },
    err: { state: true },
    denied: { state: true },
    busy: { state: true },
  };
  declare kit: AdminKit | null;
  declare param: unknown;
  declare data: MerecatThreadPayload | null;
  declare err: string;
  declare denied: boolean;
  declare busy: boolean;

  constructor() {
    super();
    this.kit = null;
    this.param = 0;
    this.data = null;
    this.err = '';
    this.denied = false;
    this.busy = false;
  }

  createRenderRoot() { return this; }

  private _tid(): number {
    const n = Number(this.param || new URLSearchParams(location.search).get('merecatthread') || 0);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }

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
    const tid = this._tid();
    if (!tid) { this.err = 'No such conversation'; return; }
    this.busy = true;
    this.err = '';
    void adminRead<MerecatThreadPayload>(kit, '/admin/thread', { id: tid }, 'merecat').then((res) => {
      this.busy = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data || !res.data.chat) {
        this.err = 'Could not load that conversation';
        return;
      }
      this.data = res.data;
    });
  }

  private _retry(): void {
    this.data = null;
    this.err = '';
    this._load();
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    const tid = this._tid();
    const title = tid ? 'Conversation ' + tid : THREAD_SCREEN.title;

    if (this.denied) {
      return adminPage(kit, this, THREAD_SCREEN, nothing, { title, denied: true });
    }
    if (this.err) {
      return adminPage(
        kit,
        this,
        THREAD_SCREEN,
        card({ kind: 'observe', title: 'Transcript', body: failed(this.err, () => this._retry()) }),
        { title },
      );
    }
    if (!this.data || !this.data.chat) {
      return adminPage(
        kit,
        this,
        THREAD_SCREEN,
        card({ kind: 'observe', title: 'Transcript', body: loading() }),
        { title },
      );
    }

    const chat = this.data.chat;
    const who = chat.nick || kit.displayName(chat.hash);
    const detailsCard = card({
      kind: 'observe',
      title: 'Details',
      body: [
        factRow({
          label: 'Member',
          value: html`<a class="adm-link" href=${kit.profileHref(chat.hash)}>${who}</a>`,
        }),
        factRow({
          label: 'Started',
          value: kit.fmtDateTime(chat.created_at),
        }),
        factRow({
          label: 'Access',
          value: 'Read only — you cannot reply here',
        }),
      ],
    });

    const transcriptCard = card({
      kind: 'observe',
      title: 'Transcript',
      body: transcript(this.data.msgs || [], who),
    });

    return adminPage(kit, this, THREAD_SCREEN, [detailsCard, transcriptCard], { title });
  }
}
customElements.define(THREAD_SCREEN.tag, McAdmMerecatThread);

/* ---- View registration ---- */

window.mcViews = window.mcViews || {};
window.mcViews.admin = mountAdmin;
