/* People admin screens (Slice S-A, docs/architecture/ADMIN_UI.md):
   - <mc-adm-admins>     Admins (?admins=1)
   - <mc-adm-shadowbans> Shadow bans (?shadowbans=1)
   - <mc-adm-ipbans>     IP bans (?ipbans=1)
   Built strictly on the closed adm-* primitive set from admin_kit.ts. */

import { LitElement, html, nothing } from 'lit';
import { findScreen } from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  act,
  addForm,
  adminPage,
  adminRead,
  adminWrite,
  button,
  card,
  empty,
  failed,
  item,
  loading,
  pill,
} from './admin_kit.ts';
import type { AdminKit, AuthorPickerHandle } from './admin_kit.ts';

const ADMINS_SCREEN = findScreen('admins') as AdminScreenSpec;
const SHADOWBANS_SCREEN = findScreen('shadowbans') as AdminScreenSpec;
const IPBANS_SCREEN = findScreen('ipbans') as AdminScreenSpec;

const PAGE_SIZE = 20;
const HASH_RE = /^[0-9a-f]{64}$/;

function validIp(s: string): boolean {
  return /^[0-9a-fA-F:.]{3,45}$/.test(s) && (s.includes('.') || s.includes(':'));
}

function clearInputs(host: HTMLElement, ids: ReadonlyArray<string>): void {
  for (const id of ids) {
    const inp = host.querySelector<HTMLInputElement>('#' + id);
    if (!inp) continue;
    inp.value = '';
    inp.dispatchEvent(new Event('input'));
  }
}

/* ---- Admins (<mc-adm-admins>) ---- */

interface AdminRow {
  hash: string;
  created_at: number;
  nick?: string | null;
  assigned?: string;
}

interface AdminsPayload {
  ok: boolean;
  admins?: AdminRow[];
  error?: string;
}

class McAdmAdmins extends LitElement {
  static properties = {
    rows: { state: true },
    loaded: { state: true },
    err: { state: true },
    denied: { state: true },
    adding: { state: true },
    busyHash: { state: true },
    status: { state: true },
    limit: { state: true },
  };
  declare kit: AdminKit | null;
  declare rows: AdminRow[];
  declare loaded: boolean;
  declare err: string;
  declare denied: boolean;
  declare adding: boolean;
  declare busyHash: string;
  declare status: string;
  declare limit: number;
  private _loading = false;

  constructor() {
    super();
    this.kit = null;
    this.rows = [];
    this.loaded = false;
    this.err = '';
    this.denied = false;
    this.adding = false;
    this.busyHash = '';
    this.status = '';
    this.limit = PAGE_SIZE;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  private _load(): void {
    const kit = this.kit;
    if (!kit || this._loading) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this._loading = true;
    this.err = '';
    void adminRead<AdminsPayload>(kit, '/admins').then((res) => {
      this._loading = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = res.error || 'Could not load admins';
        return;
      }
      this.rows = res.data.admins || [];
      this.loaded = true;
    });
  }

  private async _add(vals: Record<string, string>, picker?: AuthorPickerHandle | null): Promise<void> {
    const kit = this.kit;
    if (!kit || this.adding) return;
    const hash = picker ? picker.hash() : '';
    if (!HASH_RE.test(hash)) {
      this.status = 'Type @ and pick a member from the list first';
      return;
    }
    const pickedName = (vals.member || '').trim().replace(/^@/, '') || kit.displayName(hash);
    const res = await act(kit, {
      verb: 'Add admin',
      confirm: 'Grant admin powers to ' + pickedName + '? They will be able to moderate posts, manage bans, and edit this list.',
      okLabel: 'Add admin',
      run: () => adminWrite(kit, '/admin', { hash, admin: true }),
      onBusy: (b) => { this.adding = b; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Added ' + pickedName,
    });
    if (res.ok) {
      picker?.clear?.();
      clearInputs(this, ['adm-add-admins-member']);
      this._load();
    }
  }

  private async _remove(row: AdminRow, mine: boolean, name: string): Promise<void> {
    const kit = this.kit;
    if (!kit || this.busyHash) return;
    const confirmMsg = mine
      ? 'Remove your own admin powers? You will lose admin access here.'
      : 'Remove admin powers from ' + name + '?';
    const res = await act(kit, {
      verb: 'Remove',
      danger: true,
      confirm: confirmMsg,
      okLabel: 'Remove',
      run: () => adminWrite(kit, '/admin', { hash: row.hash, admin: false }),
      onBusy: (b) => { this.busyHash = b ? row.hash : ''; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Removed ' + name,
    });
    if (!res.ok) return;
    if (mine) {
      try { localStorage.removeItem('mc-admin'); } catch (e) { void e; }
      kit.state.myAdmin = false;
      kit.state.adminHint = false;
      kit.go('community.html');
      return;
    }
    this.rows = this.rows.filter((r) => r.hash !== row.hash);
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, ADMINS_SCREEN, nothing, { denied: true });
    }

    const form = addForm({
      id: 'admins',
      kit,
      verb: 'Add admin',
      busy: this.adding,
      fields: [
        {
          key: 'member',
          label: 'Member',
          placeholder: 'Type @ and pick a member',
          picker: 'member',
          pickerLabel: 'admin',
        },
      ],
      onSubmit: (vals, picker) => this._add(vals, picker),
    });

    let listBody;
    if (this.err) {
      listBody = failed(this.err, () => this._load());
    } else if (!this.loaded) {
      listBody = loading();
    } else if (!this.rows.length) {
      listBody = empty('No admins found');
    } else {
      const shown = this.rows.slice(0, this.limit);
      const more = this.rows.length > this.limit;
      listBody = html`
        ${shown.map((a) => {
          const mine = a.hash === kit.state.myHash;
          const name = a.nick || a.assigned || kit.displayName(a.hash);
          return item({
            key: 'adm-' + a.hash,
            title: name,
            href: kit.profileHref(a.hash),
            meta: a.created_at ? 'Admin since ' + kit.fmtDateTime(a.created_at) : 'Admin',
            pill: mine ? pill('ok', 'You') : nothing,
            verb: {
              verb: 'Remove',
              tone: 'danger',
              busy: this.busyHash === a.hash,
              onPress: () => { void this._remove(a, mine, name); },
            },
          });
        })}
        ${more
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.limit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }

    const listCard = card({
      kind: 'list',
      title: 'Current admins',
      help: 'All admins are equal — at least one must remain so the board cannot be locked out',
      body: [form, listBody],
      status: this.status,
    });

    return adminPage(kit, this, ADMINS_SCREEN, listCard);
  }
}
customElements.define(ADMINS_SCREEN.tag, McAdmAdmins);

/* ---- Shadow bans (<mc-adm-shadowbans>) ---- */

interface ShadowbanRow {
  hash: string;
  nick: string;
  created_at: number;
}

interface ShadowbansPayload {
  ok: boolean;
  bans?: ShadowbanRow[];
  error?: string;
}

class McAdmShadowbans extends LitElement {
  static properties = {
    rows: { state: true },
    loaded: { state: true },
    err: { state: true },
    denied: { state: true },
    adding: { state: true },
    busyHash: { state: true },
    status: { state: true },
    limit: { state: true },
  };
  declare kit: AdminKit | null;
  declare rows: ShadowbanRow[];
  declare loaded: boolean;
  declare err: string;
  declare denied: boolean;
  declare adding: boolean;
  declare busyHash: string;
  declare status: string;
  declare limit: number;
  private _loading = false;

  constructor() {
    super();
    this.kit = null;
    this.rows = [];
    this.loaded = false;
    this.err = '';
    this.denied = false;
    this.adding = false;
    this.busyHash = '';
    this.status = '';
    this.limit = PAGE_SIZE;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  private _load(): void {
    const kit = this.kit;
    if (!kit || this._loading) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this._loading = true;
    this.err = '';
    void adminRead<ShadowbansPayload>(kit, '/shadowban/list').then((res) => {
      this._loading = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = res.error || 'Could not load shadow bans';
        return;
      }
      this.rows = res.data.bans || [];
      this.loaded = true;
    });
  }

  private async _add(vals: Record<string, string>, picker?: AuthorPickerHandle | null): Promise<void> {
    const kit = this.kit;
    if (!kit || this.adding) return;
    const hash = picker ? picker.hash() : '';
    if (!HASH_RE.test(hash)) {
      this.status = 'Type @ and pick a member from the list first';
      return;
    }
    const who = (vals.member || '').trim().replace(/^@/, '') || kit.displayName(hash);
    const noteText = (vals.note || '').trim();
    const body: Record<string, unknown> = { hash, on: true };
    if (noteText) body.note = noteText;
    const res = await act(kit, {
      verb: 'Shadow ban',
      danger: true,
      confirm: 'Shadow ban ' + who + '? Their public posts will be hidden from everyone else, and they will not be told.',
      okLabel: 'Shadow ban',
      run: () => adminWrite(kit, '/shadowban', body),
      onBusy: (b) => { this.adding = b; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Shadow banned ' + who,
    });
    if (res.ok) {
      picker?.clear?.();
      clearInputs(this, ['adm-add-shadowbans-member', 'adm-add-shadowbans-note']);
      this._load();
    }
  }

  private async _lift(row: ShadowbanRow): Promise<void> {
    const kit = this.kit;
    if (!kit || this.busyHash) return;
    const who = row.nick || kit.displayName(row.hash);
    const res = await act(kit, {
      verb: 'Lift',
      run: () => adminWrite(kit, '/shadowban', { hash: row.hash, on: false }),
      onBusy: (b) => { this.busyHash = b ? row.hash : ''; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Lifted shadow ban on ' + who,
    });
    if (res.ok) {
      this.rows = this.rows.filter((r) => r.hash !== row.hash);
    }
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, SHADOWBANS_SCREEN, nothing, { denied: true });
    }

    const form = addForm({
      id: 'shadowbans',
      kit,
      verb: 'Shadow ban',
      busy: this.adding,
      fields: [
        {
          key: 'member',
          label: 'Member',
          placeholder: 'Type @ and pick a member',
          picker: 'member',
          pickerLabel: 'shadow ban',
        },
        {
          key: 'note',
          label: 'Note',
          placeholder: 'Optional note',
          maxLength: 160,
        },
      ],
      onSubmit: (vals, picker) => this._add(vals, picker),
    });

    let listBody;
    if (this.err) {
      listBody = failed(this.err, () => this._load());
    } else if (!this.loaded) {
      listBody = loading();
    } else if (!this.rows.length) {
      listBody = empty('No one is shadow banned');
    } else {
      const shown = this.rows.slice(0, this.limit);
      const more = this.rows.length > this.limit;
      listBody = html`
        ${shown.map((b) => {
          const who = b.nick || kit.displayName(b.hash);
          return item({
            key: 'sb-' + b.hash,
            title: who,
            href: kit.profileHref(b.hash),
            meta: 'Muted ' + kit.fmtDateTime(b.created_at),
            verb: {
              verb: 'Lift',
              tone: 'quiet',
              busy: this.busyHash === b.hash,
              onPress: () => { void this._lift(b); },
            },
          });
        })}
        ${more
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.limit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }

    const listCard = card({
      kind: 'list',
      title: 'Shadow-banned members',
      help: 'Admins and merecat cannot be shadow banned',
      body: [form, listBody],
      status: this.status,
    });

    return adminPage(kit, this, SHADOWBANS_SCREEN, listCard);
  }
}
customElements.define(SHADOWBANS_SCREEN.tag, McAdmShadowbans);

/* ---- IP bans (<mc-adm-ipbans>) ---- */

interface IpBanRow {
  ip: string;
  created_at: number;
}

interface IpBansPayload {
  ok: boolean;
  ips?: IpBanRow[];
  error?: string;
}

class McAdmIpBans extends LitElement {
  static properties = {
    rows: { state: true },
    loaded: { state: true },
    err: { state: true },
    denied: { state: true },
    adding: { state: true },
    busyIp: { state: true },
    status: { state: true },
    limit: { state: true },
  };
  declare kit: AdminKit | null;
  declare rows: IpBanRow[];
  declare loaded: boolean;
  declare err: string;
  declare denied: boolean;
  declare adding: boolean;
  declare busyIp: string;
  declare status: string;
  declare limit: number;
  private _loading = false;

  constructor() {
    super();
    this.kit = null;
    this.rows = [];
    this.loaded = false;
    this.err = '';
    this.denied = false;
    this.adding = false;
    this.busyIp = '';
    this.status = '';
    this.limit = PAGE_SIZE;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._load();
  }

  private _load(): void {
    const kit = this.kit;
    if (!kit || this._loading) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._load(); });
      return;
    }
    this._loading = true;
    this.err = '';
    void adminRead<IpBansPayload>(kit, '/ipbans').then((res) => {
      this._loading = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.err = res.error || 'Could not load IP bans';
        return;
      }
      this.rows = res.data.ips || [];
      this.loaded = true;
    });
  }

  private async _add(vals: Record<string, string>): Promise<void> {
    const kit = this.kit;
    if (!kit || this.adding) return;
    const ip = (vals.ip || '').trim();
    if (!validIp(ip)) {
      this.status = 'Enter a valid IPv4 or IPv6 address';
      return;
    }
    const reason = (vals.reason || '').trim();
    const body: Record<string, unknown> = { ip, banned: true };
    if (reason) body.reason = reason;
    const res = await act(kit, {
      verb: 'Ban IP',
      danger: true,
      confirm: 'Ban ' + ip + '? Signed-in members from this address will be blocked.',
      okLabel: 'Ban IP',
      run: () => adminWrite(kit, '/ipban', body),
      onBusy: (b) => { this.adding = b; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Banned ' + ip,
    });
    if (res.ok) {
      clearInputs(this, ['adm-add-ipbans-ip', 'adm-add-ipbans-reason']);
      this._load();
    }
  }

  private async _unban(row: IpBanRow): Promise<void> {
    const kit = this.kit;
    if (!kit || this.busyIp) return;
    const res = await act(kit, {
      verb: 'Unban',
      run: () => adminWrite(kit, '/ipban', { ip: row.ip, banned: false }),
      onBusy: (b) => { this.busyIp = b ? row.ip : ''; },
      onStatus: (msg) => { this.status = msg; },
      okMessage: 'Unbanned ' + row.ip,
    });
    if (res.ok) {
      this.rows = this.rows.filter((r) => r.ip !== row.ip);
    }
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, IPBANS_SCREEN, nothing, { denied: true });
    }

    const form = addForm({
      id: 'ipbans',
      kit,
      verb: 'Ban IP',
      busy: this.adding,
      fields: [
        {
          key: 'ip',
          label: 'IP address',
          placeholder: '203.0.113.7 or 2001:db8::1',
          maxLength: 64,
        },
        {
          key: 'reason',
          label: 'Reason',
          placeholder: 'Optional reason',
          maxLength: 160,
        },
      ],
      onSubmit: (vals) => this._add(vals),
    });

    let listBody;
    if (this.err) {
      listBody = failed(this.err, () => this._load());
    } else if (!this.loaded) {
      listBody = loading();
    } else if (!this.rows.length) {
      listBody = empty('No IPs are banned');
    } else {
      const shown = this.rows.slice(0, this.limit);
      const more = this.rows.length > this.limit;
      listBody = html`
        ${shown.map((b) =>
          item({
            key: 'ip-' + b.ip,
            title: b.ip,
            meta: b.created_at ? 'Banned ' + kit.fmtDateTime(b.created_at) : 'Banned',
            verb: {
              verb: 'Unban',
              tone: 'quiet',
              busy: this.busyIp === b.ip,
              onPress: () => { void this._unban(b); },
            },
          }),
        )}
        ${more
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.limit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }

    const listCard = card({
      kind: 'list',
      title: 'Banned addresses',
      help: 'IPv4 addresses or IPv6 prefixes — signed-in access is blocked and sent to the terms page',
      body: [form, listBody],
      status: this.status,
    });

    return adminPage(kit, this, IPBANS_SCREEN, listCard);
  }
}
customElements.define(IPBANS_SCREEN.tag, McAdmIpBans);
