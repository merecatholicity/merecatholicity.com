/* Admin UI registry (Admin UI S0, 2026-12-08, docs/architecture/ADMIN_UI.md).
   Pure data and pure helpers — zero imports, directly importable by Node unit
   tests. Every admin.html screen is one entry here; the hub renders from this
   registry and filters live screens by customElements.get(screen.tag). */

export const CATEGORIES = [
  'Moderation',
  'People',
  'Platform',
  'Operations',
  'merecat',
] as const;

export type AdminCategory = (typeof CATEGORIES)[number];

export const KINDS = [
  'settings',
  'list',
  'queue',
  'report',
  'observe',
] as const;

export type AdminKind = (typeof KINDS)[number];

export interface AdminScreenSpec {
  readonly id: string;
  readonly cat: AdminCategory;
  readonly title: string;
  readonly purpose: string;
  readonly kind: AdminKind;
  readonly href: string;
  readonly tag: string;
  readonly sub?: true;
}

export interface AdminHubSpec {
  readonly id: 'hub';
  readonly title: string;
  readonly purpose: string;
  readonly kind: 'hub';
  readonly href: string;
  readonly tag: string;
}

export interface LegacyDoorSpec {
  readonly id: string;
  readonly cat: AdminCategory;
  readonly title: string;
  readonly purpose: string;
  readonly href: string;
  readonly replacedBy: ReadonlyArray<string>;
}

export const HUB_SCREEN: AdminHubSpec = {
  id: 'hub',
  title: 'Administration',
  purpose: 'Moderation, people, platform settings, operations, and merecat',
  kind: 'hub',
  href: 'admin.html',
  tag: 'mc-adm-hub',
};

export const SCREENS: ReadonlyArray<AdminScreenSpec> = [
  /* Moderation */
  {
    id: 'audit',
    cat: 'Moderation',
    title: 'Moderation queue',
    purpose: 'Reported posts, items held for review, and recent activity',
    kind: 'queue',
    href: 'admin.html?audit=1',
    tag: 'mc-adm-audit',
  },
  /* People */
  {
    id: 'admins',
    cat: 'People',
    title: 'Admins',
    purpose: 'Grant admin powers to a member or take them back',
    kind: 'list',
    href: 'admin.html?admins=1',
    tag: 'mc-adm-admins',
  },
  {
    id: 'shadowbans',
    cat: 'People',
    title: 'Shadow bans',
    purpose: 'Quietly hide a member’s public posts without telling them',
    kind: 'list',
    href: 'admin.html?shadowbans=1',
    tag: 'mc-adm-shadowbans',
  },
  {
    id: 'ipbans',
    cat: 'People',
    title: 'IP bans',
    purpose: 'Block signed-in access from specific IP addresses',
    kind: 'list',
    href: 'admin.html?ipbans=1',
    tag: 'mc-adm-ipbans',
  },
  /* Platform */
  {
    id: 'features',
    cat: 'Platform',
    title: 'Features',
    purpose: 'Site-wide social switch, journal page, and Turnstile verification',
    kind: 'settings',
    href: 'admin.html?settings=features',
    tag: 'mc-adm-features',
  },
  {
    id: 'comments',
    cat: 'Platform',
    title: 'Comments sections',
    purpose: 'Choose which writings and journal articles open a comments section',
    kind: 'settings',
    href: 'admin.html?settings=comments',
    tag: 'mc-adm-comments',
  },
  {
    id: 'media',
    cat: 'Platform',
    title: 'Media and storage',
    purpose: 'File limits, voice notes, screening, storage caps, retention, and purges',
    kind: 'settings',
    href: 'admin.html?settings=media',
    tag: 'mc-adm-media',
  },
  {
    id: 'calls',
    cat: 'Platform',
    title: 'Messages and calls',
    purpose: 'Disappearing DM defaults, voice calls, relay guard, and idle hang-up',
    kind: 'settings',
    href: 'admin.html?settings=calls',
    tag: 'mc-adm-calls',
  },
  /* Operations */
  {
    id: 'health',
    cat: 'Operations',
    title: 'Health',
    purpose: 'Backups, scheduled heartbeats, alerts, and nightly check status',
    kind: 'report',
    href: 'admin.html?settings=health',
    tag: 'mc-adm-health',
  },
  {
    id: 'usage',
    cat: 'Operations',
    title: 'Usage',
    purpose: 'Live Cloudflare free-tier meters and daily alert thresholds',
    kind: 'report',
    href: 'admin.html?usage=1',
    tag: 'mc-adm-usage',
  },
  {
    id: 'alerts',
    cat: 'Operations',
    title: 'Alerts',
    purpose: 'Email, Discord, and admin DM channels for system warnings',
    kind: 'settings',
    href: 'admin.html?settings=alerts',
    tag: 'mc-adm-alerts',
  },
  {
    id: 'discord',
    cat: 'Operations',
    title: 'Discord',
    purpose: 'Global post announcements and per-feed Discord channel subscriptions',
    kind: 'settings',
    href: 'admin.html?discord=1',
    tag: 'mc-adm-discord',
  },
  /* merecat */
  {
    id: 'merecat-settings',
    cat: 'merecat',
    title: 'merecat settings',
    purpose: 'Master switch, daily caps, reasoning levels, budget guard, and instructions',
    kind: 'settings',
    href: 'admin.html?merecatadmin=1',
    tag: 'mc-adm-merecat-settings',
  },
  {
    id: 'merecat-threads',
    cat: 'merecat',
    title: 'merecat questions',
    purpose: 'Read-only window on recent questions members asked merecat',
    kind: 'observe',
    href: 'admin.html?merecatthreads=1',
    tag: 'mc-adm-merecat-threads',
  },
  {
    id: 'merecat-thread',
    cat: 'merecat',
    title: 'Conversation',
    purpose: 'Read-only transcript of one member conversation with merecat',
    kind: 'observe',
    href: 'admin.html?merecatthread=',
    tag: 'mc-adm-merecat-thread',
    sub: true,
  },
];

/* Legacy doors shown on the hub during the incremental migration (D2).
   Each door disappears once EVERY screen id in `replacedBy` has its custom
   element registered. Platform settings stays until both Platform (S-B) and
   Operations (S-C) land. Deleted in Slice D. */
export const LEGACY_DOORS: ReadonlyArray<LegacyDoorSpec> = [
  {
    id: 'legacy-audit',
    cat: 'Moderation',
    title: 'Activity audit',
    purpose: 'Reported posts, the review queue, and recent activity across the site',
    href: 'admin.html?audit=1',
    replacedBy: ['audit'],
  },
  {
    id: 'legacy-admins',
    cat: 'People',
    title: 'Add / Remove Admins',
    purpose: 'Grant admin powers to a member or take them back',
    href: 'admin.html?admins=1',
    replacedBy: ['admins'],
  },
  {
    id: 'legacy-shadowbans',
    cat: 'People',
    title: 'Shadow bans',
    purpose: 'Quietly hide a member’s public posts without telling them',
    href: 'admin.html?shadowbans=1',
    replacedBy: ['shadowbans'],
  },
  {
    id: 'legacy-ipbans',
    cat: 'People',
    title: 'IP ban list',
    purpose: 'Block signed-in access from specific IP addresses',
    href: 'admin.html?ipbans=1',
    replacedBy: ['ipbans'],
  },
  {
    id: 'legacy-settings',
    cat: 'Platform',
    title: 'Platform settings',
    purpose: 'Site switches, comments sections, media limits, calls, alerts, and health',
    href: 'admin.html?settings=1',
    replacedBy: ['features', 'comments', 'media', 'calls', 'health', 'alerts'],
  },
  {
    id: 'legacy-discord',
    cat: 'Operations',
    title: 'Discord webhooks',
    purpose: 'Global post announcements and per-feed Discord channel subscriptions',
    href: 'admin.html?discord=1',
    replacedBy: ['discord'],
  },
  {
    id: 'legacy-merecat-settings',
    cat: 'merecat',
    title: 'merecat administration',
    purpose: 'Daily caps, reasoning levels, budget guard, and standing instructions',
    href: 'admin.html?merecatadmin=1',
    replacedBy: ['merecat-settings'],
  },
];

export function findScreen(id: string): AdminScreenSpec | AdminHubSpec | null {
  if (id === 'hub') return HUB_SCREEN;
  return SCREENS.find((s) => s.id === id) || null;
}

export interface HubEntry {
  readonly id: string;
  readonly title: string;
  readonly purpose: string;
  readonly href: string;
  readonly legacy: boolean;
  readonly pillKey?: 'health' | 'pending';
}

export interface HubGroup {
  readonly cat: AdminCategory;
  readonly entries: ReadonlyArray<HubEntry>;
}

/* Compute the visible hub groups for a given `isDefined(tag)` predicate (in the
   browser: `tag => !!customElements.get(tag)`). A registry screen appears only
   once its custom element is defined; a legacy door appears until every screen
   in `replacedBy` is defined. Live hub pills attach to the active screen if
   defined, otherwise to the legacy door that still covers it. */
export function hubGroupsFor(isDefined: (tag: string) => boolean): ReadonlyArray<HubGroup> {
  const byId = new Map<string, AdminScreenSpec>(SCREENS.map((s) => [s.id, s]));
  const definedId = (id: string): boolean => {
    const s = byId.get(id);
    return !!(s && isDefined(s.tag));
  };
  const healthLive = definedId('health');
  const auditLive = definedId('audit');

  return CATEGORIES.map((cat) => {
    const entries: HubEntry[] = [];
    for (const s of SCREENS) {
      if (s.cat !== cat || s.sub || !isDefined(s.tag)) continue;
      const pillKey = s.id === 'health' ? 'health' : s.id === 'audit' ? 'pending' : undefined;
      entries.push({ id: s.id, title: s.title, purpose: s.purpose, href: s.href, legacy: false, pillKey });
    }
    for (const d of LEGACY_DOORS) {
      if (d.cat !== cat) continue;
      if (d.replacedBy.every(definedId)) continue;
      let pillKey: 'health' | 'pending' | undefined;
      if (!healthLive && d.replacedBy.includes('health')) pillKey = 'health';
      else if (!auditLive && d.replacedBy.includes('audit')) pillKey = 'pending';
      entries.push({ id: d.id, title: d.title, purpose: d.purpose, href: d.href, legacy: true, pillKey });
    }
    return { cat, entries };
  }).filter((g) => g.entries.length > 0);
}
