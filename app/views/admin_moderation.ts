/* Moderation admin screen (Slice S-A, docs/architecture/ADMIN_UI.md):
   - <mc-adm-audit> Moderation queue (?audit=1)
   Summary fact card + 4 queue list cards:
     1. Reported
     2. Held for review
     3. Recent on site pages
     4. Recent in the forums
   Built strictly on the closed adm-* primitive set from admin_kit.ts. */

import { LitElement, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { findScreen } from './admin_registry.ts';
import type { AdminScreenSpec } from './admin_registry.ts';
import {
  act,
  adminPage,
  adminRead,
  adminWrite,
  button,
  card,
  empty,
  factRow,
  failed,
  item,
  loading,
  pill,
  widgetCache,
} from './admin_kit.ts';
import type { AdminKit, ItemMenuAct, WidgetCache } from './admin_kit.ts';

const AUDIT_SCREEN = findScreen('audit') as AdminScreenSpec;
const PAGE_SIZE = 20;

interface AuditReport {
  id: number;
  report_count: number;
  reasons?: string | null;
  last_reported: number;
  page: string;
  author_hash: string;
  nick?: string | null;
  status: string;
  snippet?: string | null;
  locked?: number;
  sticky?: number;
  media_key?: string | null;
  topic_id?: number;
  title?: string | null;
}

interface AuditItem {
  id: number;
  page: string;
  author_hash: string;
  nick?: string | null;
  created_at: number;
  status: string;
  snippet?: string | null;
  locked?: number;
  sticky?: number;
  media_key?: string | null;
  topic_id?: number;
  title?: string | null;
}

interface AuditPayload {
  ok: boolean;
  reports?: AuditReport[];
  pages?: AuditItem[];
  topics?: AuditItem[];
  days?: number;
  error?: string;
}

interface PendingComment {
  id: number;
  page: string;
  parent_id: number | null;
  title?: string | null;
  author_hash: string;
  nick?: string | null;
  body: string;
  created_at: number;
  ai_verdict?: string | null;
  media_key?: string | null;
}

interface PendingWall {
  id: number;
  kind: 'post' | 'comment';
  post_id: number | null;
  author_hash: string;
  nick?: string | null;
  body: string;
  created_at: number;
  media_key?: string | null;
}

interface PendingPayload {
  ok: boolean;
  pending?: PendingComment[];
  pending_wall?: PendingWall[];
  error?: string;
}

interface UnifiedPending {
  rowKey: string;
  isWall: boolean;
  wallKind?: 'post' | 'comment';
  id: number;
  where: string;
  author_hash: string;
  nick?: string | null;
  body: string;
  created_at: number;
  ai_verdict?: string | null;
  media_key?: string | null;
}

type StatusSlot = 'reported' | 'pending' | 'pages' | 'topics';

function pageHrefFor(page: string, id: number): string {
  const base = window.mcCore ? window.mcCore.commentsPageHref(page) : page;
  return base + '#comment-' + id;
}

function whereLabel(kit: AdminKit, page: string, title?: string | null): string {
  if (page.startsWith('board:')) {
    const cat = kit.catByKey?.(page.slice(6));
    return (cat ? cat[1] : page) + (title ? ' › ' + title : '');
  }
  return page;
}

class McAdmAudit extends LitElement {
  static properties = {
    auditLoaded: { state: true },
    auditErr: { state: true },
    pendingLoaded: { state: true },
    pendingErr: { state: true },
    denied: { state: true },
    days: { state: true },
    reports: { state: true },
    pending: { state: true },
    pages: { state: true },
    topics: { state: true },
    reportedLimit: { state: true },
    pendingLimit: { state: true },
    pagesLimit: { state: true },
    topicsLimit: { state: true },
    reportedStatus: { state: true },
    pendingStatus: { state: true },
    pagesStatus: { state: true },
    topicsStatus: { state: true },
    busyRow: { state: true },
    expandedCount: { state: true },
    trustVersion: { state: true },
  };
  declare kit: AdminKit | null;
  declare auditLoaded: boolean;
  declare auditErr: string;
  declare pendingLoaded: boolean;
  declare pendingErr: string;
  declare denied: boolean;
  declare days: number;
  declare reports: AuditReport[];
  declare pending: UnifiedPending[];
  declare pages: AuditItem[];
  declare topics: AuditItem[];
  declare reportedLimit: number;
  declare pendingLimit: number;
  declare pagesLimit: number;
  declare topicsLimit: number;
  declare reportedStatus: string;
  declare pendingStatus: string;
  declare pagesStatus: string;
  declare topicsStatus: string;
  declare busyRow: string;
  declare expandedCount: number;
  declare trustVersion: number;

  private _auditLoading = false;
  private _pendingLoading = false;
  private _menuCache: WidgetCache = widgetCache();
  private _mediaCache: WidgetCache = widgetCache();
  private _expandedAuthors = new Map<string, string>();
  private _trustedByHash = new Map<string, boolean>();

  constructor() {
    super();
    this.kit = null;
    this.auditLoaded = false;
    this.auditErr = '';
    this.pendingLoaded = false;
    this.pendingErr = '';
    this.denied = false;
    this.days = 14;
    this.reports = [];
    this.pending = [];
    this.pages = [];
    this.topics = [];
    this.reportedLimit = PAGE_SIZE;
    this.pendingLimit = PAGE_SIZE;
    this.pagesLimit = PAGE_SIZE;
    this.topicsLimit = PAGE_SIZE;
    this.reportedStatus = '';
    this.pendingStatus = '';
    this.pagesStatus = '';
    this.topicsStatus = '';
    this.busyRow = '';
    this.expandedCount = 0;
    this.trustVersion = 0;
  }

  createRenderRoot() { return this; }

  connectedCallback() {
    super.connectedCallback();
    this._loadAll();
  }

  updated() {
    const kit = this.kit;
    if (!kit?.annotateProfileMeta) return;
    const slots = this.querySelectorAll<HTMLElement>('[data-adm-author-more]');
    slots.forEach((slot) => {
      if (slot.dataset.admMetaLoaded === '1') return;
      const rowKey = slot.dataset.admAuthorMore || '';
      const hash = this._expandedAuthors.get(rowKey);
      if (!hash) return;
      slot.dataset.admMetaLoaded = '1';
      kit.annotateProfileMeta!(hash, slot);
    });
  }

  private _loadAll(): void {
    const kit = this.kit;
    if (!kit) return;
    if (!kit.isAdmin()) {
      if (kit.state.profileLoaded || !kit.state.key) return;
      kit.onProfile(() => { this.requestUpdate(); this._loadAll(); });
      return;
    }
    this._loadAudit();
    this._loadPending();
  }

  private _loadAudit(): void {
    const kit = this.kit;
    if (!kit || this._auditLoading) return;
    this._auditLoading = true;
    this.auditErr = '';
    void adminRead<AuditPayload>(kit, '/audit').then((res) => {
      this._auditLoading = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.auditErr = res.error || 'Could not load moderation activity';
        return;
      }
      this.days = res.data.days || 14;
      this.reports = res.data.reports || [];
      this.pages = res.data.pages || [];
      this.topics = res.data.topics || [];
      this.auditLoaded = true;
    });
  }

  private _loadPending(): void {
    const kit = this.kit;
    if (!kit || this._pendingLoading) return;
    this._pendingLoading = true;
    this.pendingErr = '';
    void adminRead<PendingPayload>(kit, '/pending').then((res) => {
      this._pendingLoading = false;
      if (res.denied) { this.denied = true; return; }
      if (!res.ok || !res.data) {
        this.pendingErr = res.error || 'Could not load held items';
        return;
      }
      const comments: UnifiedPending[] = (res.data.pending || []).map((c) => ({
        rowKey: 'pend-c-' + c.id,
        isWall: false,
        id: c.id,
        where: whereLabel(kit, c.page, c.title),
        author_hash: c.author_hash,
        nick: c.nick,
        body: c.body,
        created_at: c.created_at,
        ai_verdict: c.ai_verdict,
        media_key: c.media_key,
      }));
      const wall: UnifiedPending[] = (res.data.pending_wall || []).map((w) => ({
        rowKey: 'pend-w-' + w.kind + '-' + w.id,
        isWall: true,
        wallKind: w.kind,
        id: w.id,
        where: w.kind === 'comment' ? 'Feed comment' : 'Feed post',
        author_hash: w.author_hash,
        nick: w.nick,
        body: w.body,
        created_at: w.created_at,
        media_key: w.media_key,
      }));
      this.pending = [...comments, ...wall].sort((a, b) => b.created_at - a.created_at);
      this.pendingLoaded = true;
    });
  }

  private _setStatus(slot: StatusSlot, msg: string): void {
    if (slot === 'reported') this.reportedStatus = msg;
    else if (slot === 'pending') this.pendingStatus = msg;
    else if (slot === 'pages') this.pagesStatus = msg;
    else this.topicsStatus = msg;
  }

  private _mediaNode(kit: AdminKit, mediaKey: string | null | undefined): HTMLElement | null {
    if (!mediaKey || !kit.wallMediaNode) return null;
    const hit = this._mediaCache.get(mediaKey);
    if (hit) return hit;
    const node = kit.wallMediaNode(mediaKey, null);
    if (node) this._mediaCache.set(mediaKey, node);
    return node;
  }

  private _toggleAuthorDetails(rowKey: string, hash: string): void {
    if (this._expandedAuthors.has(rowKey)) {
      this._expandedAuthors.delete(rowKey);
    } else {
      this._expandedAuthors.set(rowKey, hash);
    }
    this.expandedCount += 1;
  }

  private _removeCommentById(id: number): void {
    this.reports = this.reports.filter((r) => r.id !== id);
    this.pages = this.pages.filter((r) => r.id !== id);
    this.topics = this.topics.filter((r) => r.id !== id);
    this.pending = this.pending.filter((p) => p.isWall || p.id !== id);
  }

  private _removeTopicById(topicId: number): void {
    this.reports = this.reports.filter((r) => Number(r.topic_id) !== topicId);
    this.topics = this.topics.filter((r) => Number(r.topic_id) !== topicId);
  }

  private _patchTopicFlag(topicId: number, flag: 'sticky' | 'locked', on: boolean): void {
    const val = on ? 1 : 0;
    this.reports = this.reports.map((r) =>
      Number(r.topic_id) === topicId ? { ...r, [flag]: val } : r,
    );
    this.topics = this.topics.map((r) =>
      Number(r.topic_id) === topicId ? { ...r, [flag]: val } : r,
    );
  }

  private async _dismissReport(r: AuditReport): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const res = await act(kit, {
      verb: 'Dismiss',
      run: () => adminWrite(kit, '/report/dismiss', { id: r.id }),
      onBusy: (b) => { this.busyRow = b ? 'rep-' + r.id : ''; },
      onStatus: (m) => this._setStatus('reported', m),
      okMessage: 'Dismissed report',
    });
    if (res.ok) {
      this.reports = this.reports.filter((x) => x.id !== r.id);
    }
  }

  private async _approvePending(p: UnifiedPending): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const body: Record<string, unknown> = { id: p.id };
    if (p.isWall) body.kind = p.wallKind === 'comment' ? 'wall-comment' : 'wall-post';
    const res = await act(kit, {
      verb: 'Approve',
      run: () => adminWrite(kit, '/approve', body),
      onBusy: (b) => { this.busyRow = b ? p.rowKey : ''; },
      onStatus: (m) => this._setStatus('pending', m),
      okMessage: 'Approved',
    });
    if (res.ok) {
      this.pending = this.pending.filter((x) => x.rowKey !== p.rowKey);
    }
  }

  private async _deletePending(p: UnifiedPending): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const path = p.isWall ? '/wall/delete' : '/delete';
    const body: Record<string, unknown> = p.isWall
      ? { id: p.id, kind: p.wallKind === 'comment' ? 'comment' : 'post' }
      : { id: p.id };
    const res = await act(kit, {
      verb: 'Delete',
      run: () => adminWrite(kit, path, body),
      onBusy: (b) => { this.busyRow = b ? p.rowKey : ''; },
      onStatus: (m) => this._setStatus('pending', m),
      okMessage: 'Deleted',
    });
    if (res.ok) {
      this.pending = this.pending.filter((x) => x.rowKey !== p.rowKey);
      if (!p.isWall) this._removeCommentById(p.id);
    }
  }

  private async _deleteComment(id: number, slot: StatusSlot, rowKey: string, confirmed: boolean): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const res = await act(kit, {
      verb: 'Delete',
      ...(confirmed ? {} : { danger: true, confirm: 'Delete this post? This cannot be undone.' }),
      run: () => adminWrite(kit, '/delete', { id }),
      onBusy: (b) => { this.busyRow = b ? rowKey : ''; },
      onStatus: (m) => this._setStatus(slot, m),
      okMessage: 'Deleted post',
    });
    if (res.ok) this._removeCommentById(id);
  }

  private async _moderateTopic(
    topicId: number,
    action: 'sticky' | 'unsticky' | 'lock' | 'unlock' | 'delete',
    slot: StatusSlot,
    rowKey: string,
    confirmed: boolean,
  ): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const verb =
      action === 'delete' ? 'Delete topic'
        : action === 'lock' ? 'Lock'
          : action === 'unlock' ? 'Unlock'
            : action === 'sticky' ? 'Pin'
              : 'Unpin';
    const okMsg =
      action === 'delete' ? 'Deleted topic'
        : action === 'lock' ? 'Locked topic'
          : action === 'unlock' ? 'Unlocked topic'
            : action === 'sticky' ? 'Pinned topic'
              : 'Unpinned topic';
    const confirmSpec = !confirmed && action === 'delete'
      ? { danger: true, confirm: 'Delete this topic and all its replies? This cannot be undone.' }
      : !confirmed && action === 'lock'
        ? { danger: true, confirm: 'Lock this topic? Members will not be able to reply.' }
        : {};
    const res = await act(kit, {
      verb,
      ...confirmSpec,
      run: () => adminWrite(kit, '/moderate', { id: topicId, act: action }),
      onBusy: (b) => { this.busyRow = b ? rowKey : ''; },
      onStatus: (m) => this._setStatus(slot, m),
      okMessage: okMsg,
    });
    if (!res.ok) return;
    if (action === 'delete') this._removeTopicById(topicId);
    else if (action === 'sticky' || action === 'unsticky') this._patchTopicFlag(topicId, 'sticky', action === 'sticky');
    else this._patchTopicFlag(topicId, 'locked', action === 'lock');
  }

  private async _shadowbanAuthor(hash: string, who: string, slot: StatusSlot): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    await act(kit, {
      verb: 'Shadow ban',
      run: () => adminWrite(kit, '/shadowban', { hash, on: true }),
      onStatus: (m) => this._setStatus(slot, m),
      okMessage: 'Shadow banned ' + who,
    });
  }

  private async _setTrust(hash: string, trusted: boolean, who: string, slot: StatusSlot): Promise<void> {
    const kit = this.kit;
    if (!kit) return;
    const res = await act(kit, {
      verb: trusted ? 'Trust' : 'Untrust',
      run: () => adminWrite(kit, '/trust', { hash, trusted }),
      onStatus: (m) => this._setStatus(slot, m),
      okMessage: trusted ? 'Trusted ' + who : 'Removed trust from ' + who,
    });
    if (res.ok) {
      this._trustedByHash.set(hash, trusted);
      this.trustVersion += 1;
    }
  }

  private _authorActs(
    rowKey: string,
    hash: string,
    who: string,
    slot: StatusSlot,
  ): ItemMenuAct[] {
    if (!hash) return [];
    const trusted = this._trustedByHash.get(hash);
    const acts: ItemMenuAct[] = [
      {
        label: 'Shadow ban',
        danger: true,
        confirm: 'Shadow ban ' + who + '? Their public posts will be hidden from everyone else, and they will not be told.',
        okLabel: 'Shadow ban',
        onPress: () => this._shadowbanAuthor(hash, who, slot),
      },
    ];
    if (trusted !== true) {
      acts.push({
        label: 'Trust',
        onPress: () => this._setTrust(hash, true, who, slot),
      });
    }
    if (trusted !== false) {
      acts.push({
        label: 'Untrust',
        onPress: () => this._setTrust(hash, false, who, slot),
      });
    }
    acts.push({
      label: this._expandedAuthors.has(rowKey) ? 'Hide author details' : 'Author details',
      onPress: () => this._toggleAuthorDetails(rowKey, hash),
    });
    return acts;
  }

  private _renderBody(text: string | null | undefined, mediaNode: HTMLElement | null): TemplateResult | typeof nothing {
    if (!text && !mediaNode) return nothing;
    return html`${text ? html`<div>${text}</div>` : nothing}${mediaNode || nothing}`;
  }

  private _moreSlot(rowKey: string): TemplateResult | typeof nothing {
    if (!this._expandedAuthors.has(rowKey)) return nothing;
    return html`<div class="adm-note" data-adm-author-more=${rowKey}></div>`;
  }

  private _authorMeta(kit: AdminKit, hash: string, nick: string | null | undefined, suffix: string): TemplateResult {
    const who = nick || (hash ? kit.displayName(hash) : 'Anonymous');
    return html`By ${hash ? html`<a class="adm-link" href=${kit.profileHref(hash)}>${who}</a>` : who}${suffix}`;
  }

  private _topicMenuActs(
    topicId: number,
    sticky: boolean,
    locked: boolean,
    slot: StatusSlot,
    rowKey: string,
    includeDelete: boolean,
  ): ItemMenuAct[] {
    const acts: ItemMenuAct[] = [
      {
        label: sticky ? 'Unpin' : 'Pin',
        onPress: () => this._moderateTopic(topicId, sticky ? 'unsticky' : 'sticky', slot, rowKey, true),
      },
      locked
        ? {
            label: 'Unlock',
            onPress: () => this._moderateTopic(topicId, 'unlock', slot, rowKey, true),
          }
        : {
            label: 'Lock',
            danger: true,
            confirm: 'Lock this topic? Members will not be able to reply.',
            okLabel: 'Lock',
            onPress: () => this._moderateTopic(topicId, 'lock', slot, rowKey, true),
          },
    ];
    if (includeDelete) {
      acts.push({
        label: 'Delete topic',
        danger: true,
        confirm: 'Delete this topic and all its replies? This cannot be undone.',
        okLabel: 'Delete topic',
        onPress: () => this._moderateTopic(topicId, 'delete', slot, rowKey, true),
      });
    }
    return acts;
  }

  render() {
    const kit = this.kit;
    if (!kit) return nothing;
    if (this.denied) {
      return adminPage(kit, this, AUDIT_SCREEN, nothing, { denied: true });
    }

    const repCount = this.reports.length;
    const pendCount = this.pending.length;

    const summaryCard = card({
      kind: 'read',
      title: 'Waiting on you',
      body: [
        factRow({
          label: 'Reported posts',
          value: this.auditErr
            ? 'Unavailable'
            : this.auditLoaded
              ? (repCount === 0 ? 'None' : repCount === 1 ? '1 report' : repCount + ' reports')
              : 'Loading',
          pill: this.auditLoaded
            ? pill(repCount > 0 ? 'warn' : 'ok', repCount > 0 ? 'Waiting' : 'Clear')
            : nothing,
        }),
        factRow({
          label: 'Held for review',
          value: this.pendingErr
            ? 'Unavailable'
            : this.pendingLoaded
              ? (pendCount === 0 ? 'None' : pendCount === 1 ? '1 item' : pendCount + ' items')
              : 'Loading',
          pill: this.pendingLoaded
            ? pill(pendCount > 0 ? 'warn' : 'ok', pendCount > 0 ? 'Waiting' : 'Clear')
            : nothing,
        }),
      ],
    });

    /* 1. Reported card */
    let reportedBody;
    if (this.auditErr) {
      reportedBody = failed(this.auditErr, () => this._loadAudit());
    } else if (!this.auditLoaded) {
      reportedBody = loading();
    } else if (!this.reports.length) {
      reportedBody = empty('No open reports');
    } else {
      const shown = this.reports.slice(0, this.reportedLimit);
      reportedBody = html`
        ${shown.map((r) => {
          const isForum = String(r.page).startsWith('board:');
          const isTopic = isForum && Number(r.id) === Number(r.topic_id);
          const rowKey = 'rep-' + r.id;
          const who = r.nick || (r.author_hash ? kit.displayName(r.author_hash) : 'Anonymous');
          const href = isForum
            ? 'community.html?topic=' + r.topic_id + '#comment-' + r.id
            : pageHrefFor(r.page, r.id);
          const menu: ItemMenuAct[] = [];
          if (isTopic && r.topic_id) {
            menu.push(...this._topicMenuActs(r.topic_id, !!r.sticky, !!r.locked, 'reported', rowKey, true));
          } else {
            menu.push({
              label: 'Delete post',
              danger: true,
              confirm: 'Delete this post? This cannot be undone.',
              okLabel: 'Delete',
              onPress: () => this._deleteComment(r.id, 'reported', rowKey, true),
            });
          }
          menu.push(...this._authorActs(rowKey, r.author_hash, who, 'reported'));
          const menuSig = rowKey + ':' + (r.sticky ? 1 : 0) + ':' + (r.locked ? 1 : 0) + ':' + (this._expandedAuthors.has(rowKey) ? 1 : 0) + ':' + this.trustVersion;
          const suffix = ' · ' + kit.fmtDateTime(r.last_reported)
            + (r.status === 'pending' ? ' · held' : '')
            + (r.reasons ? ' · ' + r.reasons : '');
          const bodyTpl = this._renderBody(r.snippet, this._mediaNode(kit, r.media_key));
          return item({
            key: menuSig,
            title: whereLabel(kit, r.page, r.title),
            href,
            meta: this._authorMeta(kit, r.author_hash, r.nick, suffix),
            body: bodyTpl === nothing ? undefined : bodyTpl,
            pill: pill('warn', r.report_count + (r.report_count === 1 ? ' report' : ' reports')),
            verb: {
              verb: 'Dismiss',
              tone: 'quiet',
              busy: this.busyRow === rowKey,
              onPress: () => { void this._dismissReport(r); },
            },
            menu,
            kit,
            cache: this._menuCache,
            more: this._moreSlot(rowKey),
          });
        })}
        ${this.reports.length > this.reportedLimit
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.reportedLimit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }
    const reportedCard = card({
      kind: 'list',
      title: 'Reported',
      help: 'Posts members flagged for review — live until you dismiss or delete',
      body: reportedBody,
      status: this.reportedStatus,
    });

    /* 2. Held for review card */
    let pendingBody;
    if (this.pendingErr) {
      pendingBody = failed(this.pendingErr, () => this._loadPending());
    } else if (!this.pendingLoaded) {
      pendingBody = loading();
    } else if (!this.pending.length) {
      pendingBody = empty('Nothing is held for review');
    } else {
      const shown = this.pending.slice(0, this.pendingLimit);
      pendingBody = html`
        ${shown.map((p) => {
          const who = p.nick || (p.author_hash ? kit.displayName(p.author_hash) : 'Anonymous');
          const what = p.isWall ? (p.wallKind === 'comment' ? 'feed comment' : 'feed post') : 'comment';
          const menu: ItemMenuAct[] = [
            {
              label: 'Delete',
              danger: true,
              confirm: 'Delete this held ' + what + '? This cannot be undone.',
              okLabel: 'Delete',
              onPress: () => this._deletePending(p),
            },
            ...this._authorActs(p.rowKey, p.author_hash, who, 'pending'),
          ];
          const menuSig = p.rowKey + ':' + (this._expandedAuthors.has(p.rowKey) ? 1 : 0) + ':' + this.trustVersion;
          const suffix = ' · ' + kit.fmtDateTime(p.created_at) + (p.ai_verdict ? ' · ' + p.ai_verdict : '');
          const bodyTpl = this._renderBody(p.body, this._mediaNode(kit, p.media_key));
          return item({
            key: menuSig,
            title: p.where,
            meta: this._authorMeta(kit, p.author_hash, p.nick, suffix),
            body: bodyTpl === nothing ? undefined : bodyTpl,
            pill: pill('warn', 'Held'),
            verb: {
              verb: 'Approve',
              tone: 'primary',
              busy: this.busyRow === p.rowKey,
              onPress: () => { void this._approvePending(p); },
            },
            menu,
            kit,
            cache: this._menuCache,
            more: this._moreSlot(p.rowKey),
          });
        })}
        ${this.pending.length > this.pendingLimit
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.pendingLimit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }
    const pendingCard = card({
      kind: 'list',
      title: 'Held for review',
      help: 'Items the automated screen held back — approve to publish or delete to discard',
      body: pendingBody,
      status: this.pendingStatus,
    });

    /* 3. Recent on site pages card */
    let pagesBody;
    if (this.auditErr) {
      pagesBody = failed(this.auditErr, () => this._loadAudit());
    } else if (!this.auditLoaded) {
      pagesBody = loading();
    } else if (!this.pages.length) {
      pagesBody = empty('No recent comments on site pages');
    } else {
      const shown = this.pages.slice(0, this.pagesLimit);
      pagesBody = html`
        ${shown.map((r) => {
          const rowKey = 'pg-' + r.id;
          const who = r.nick || (r.author_hash ? kit.displayName(r.author_hash) : 'Anonymous');
          const menu = this._authorActs(rowKey, r.author_hash, who, 'pages');
          const menuSig = rowKey + ':' + (this._expandedAuthors.has(rowKey) ? 1 : 0) + ':' + this.trustVersion;
          const suffix = ' · ' + kit.fmtDateTime(r.created_at) + (r.status === 'pending' ? ' · held' : '');
          const bodyTpl = this._renderBody(r.snippet, this._mediaNode(kit, r.media_key));
          return item({
            key: menuSig,
            title: r.page,
            href: pageHrefFor(r.page, r.id),
            meta: this._authorMeta(kit, r.author_hash, r.nick, suffix),
            body: bodyTpl === nothing ? undefined : bodyTpl,
            pill: r.status === 'pending' ? pill('warn', 'Held') : nothing,
            verb: {
              verb: 'Delete',
              tone: 'danger',
              busy: this.busyRow === rowKey,
              onPress: () => { void this._deleteComment(r.id, 'pages', rowKey, false); },
            },
            menu,
            kit,
            cache: this._menuCache,
            more: this._moreSlot(rowKey),
          });
        })}
        ${this.pages.length > this.pagesLimit
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.pagesLimit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }
    const pagesCard = card({
      kind: 'list',
      title: 'Recent on site pages',
      help: 'Comments from the last ' + this.days + ' days across writings and journal articles',
      body: pagesBody,
      status: this.pagesStatus,
    });

    /* 4. Recent in the forums card */
    let topicsBody;
    if (this.auditErr) {
      topicsBody = failed(this.auditErr, () => this._loadAudit());
    } else if (!this.auditLoaded) {
      topicsBody = loading();
    } else if (!this.topics.length) {
      topicsBody = empty('No recent forum posts');
    } else {
      const shown = this.topics.slice(0, this.topicsLimit);
      topicsBody = html`
        ${shown.map((r) => {
          const isTopic = Number(r.id) === Number(r.topic_id);
          const rowKey = 'top-' + r.id;
          const who = r.nick || (r.author_hash ? kit.displayName(r.author_hash) : 'Anonymous');
          const menu: ItemMenuAct[] = [];
          if (isTopic && r.topic_id) {
            menu.push(...this._topicMenuActs(r.topic_id, !!r.sticky, !!r.locked, 'topics', rowKey, false));
          }
          menu.push(...this._authorActs(rowKey, r.author_hash, who, 'topics'));
          const menuSig = rowKey + ':' + (r.sticky ? 1 : 0) + ':' + (r.locked ? 1 : 0) + ':' + (this._expandedAuthors.has(rowKey) ? 1 : 0) + ':' + this.trustVersion;
          const suffix = ' · ' + kit.fmtDateTime(r.created_at) + (r.status === 'pending' ? ' · held' : '');
          const bodyTpl = this._renderBody(r.snippet, this._mediaNode(kit, r.media_key));
          const statePill = r.status === 'pending'
            ? pill('warn', 'Held')
            : r.locked
              ? pill('off', 'Locked')
              : r.sticky
                ? pill('ok', 'Pinned')
                : nothing;
          return item({
            key: menuSig,
            title: whereLabel(kit, r.page, r.title),
            href: 'community.html?topic=' + r.topic_id + '#comment-' + r.id,
            meta: this._authorMeta(kit, r.author_hash, r.nick, suffix),
            body: bodyTpl === nothing ? undefined : bodyTpl,
            pill: statePill,
            verb: isTopic && r.topic_id
              ? {
                  verb: 'Delete topic',
                  tone: 'danger',
                  busy: this.busyRow === rowKey,
                  onPress: () => { void this._moderateTopic(r.topic_id!, 'delete', 'topics', rowKey, false); },
                }
              : {
                  verb: 'Delete',
                  tone: 'danger',
                  busy: this.busyRow === rowKey,
                  onPress: () => { void this._deleteComment(r.id, 'topics', rowKey, false); },
                },
            menu,
            kit,
            cache: this._menuCache,
            more: this._moreSlot(rowKey),
          });
        })}
        ${this.topics.length > this.topicsLimit
          ? html`<div class="adm-card-foot">${button({ verb: 'Show 20 more', tone: 'quiet', onPress: () => { this.topicsLimit += PAGE_SIZE; } })}</div>`
          : nothing}
      `;
    }
    const topicsCard = card({
      kind: 'list',
      title: 'Recent in the forums',
      help: 'Topics and replies from the last ' + this.days + ' days',
      body: topicsBody,
      status: this.topicsStatus,
    });

    return adminPage(kit, this, AUDIT_SCREEN, [summaryCard, reportedCard, pendingCard, pagesCard, topicsCard]);
  }
}
customElements.define(AUDIT_SCREEN.tag, McAdmAudit);
