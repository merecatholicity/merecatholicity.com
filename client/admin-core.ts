/* The admin core every page needs: isAdmin and the admin-page gate, the moderation lines a topic's admin corner and a profile card carry (lock, shadow ban, IP block and reverse DNS, delete user, trust), the profile fingerprint, the admin profile editor. Eager: the board, the wall and the profile bind these.
   Split out of client/admin.ts on 2026-09-16 (the six DM factories); every declaration
   moved verbatim. Names from the boot and the other modules are bound in bind(). */
import type { Boot } from './boot';

export function installAdminCore(B: Boot) {
  /* Names this module takes from the boot — the root's helpers and the other
     modules' exports — bound in bind() once every module is installed, so
     order of installation never matters and every body reads as it did. */
  let API: any;
  let CATS: any;
  let appConfirm: (msg: any, opts: any, cb: any) => any;
  let authSig: () => any;
  let catByKey: (key: any) => any;
  let el: (tag: string, cls?: string | null, text?: string | number | null) => any;
  let fetchRetry: (url: string, opts: RequestInit | undefined, delays: number[], onRetry?: () => void) => Promise<Response>;
  let getKey: () => string;
  let isSharedV4Client: (ip: any) => any;
  let pageKey: any;
  let postMenu: (opts: any) => any;
  let renderTrustLine: (line: any, hash: any, trusted: any) => any;
  let section: any;
  let skeleton: (kind?: string) => any;
  let stampFresh: () => any;
  let state: any;

  /* The built-in ADMIN_HASHES list is gone (2026-11-04): it held ACCOUNT hashes,
     which no row or id on this side of the wire is, so every lookup in it missed.
     A row says its own author is an admin (`author_admin`, stamped by the worker);
     the pre-load hint is this device's last answer (comments.ts lastAdminAnswer). */

  function activeAdminKey(): string {
    var live = getKey ? getKey() : '';
    if (!live || !state.key || state.key !== live) {
      state.key = '';
      state.myAdmin = false;
      state.adminHint = false;
      return '';
    }
    return live;
  }

  function adminPost(path: string, extra: Record<string, unknown>, onOut?: () => void) {
    var k = activeAdminKey();
    if (!k) { if (onOut) onOut(); return null; }
    return fetch(API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, extra, { key: k })),
    }).then(function (r) { return r.json(); });
  }

  function isAdmin() {
    return window.mcCore!.authIsAdmin(authSig());
  }

  /* Guard for an admin-only view. Owners pass at once. If we cannot yet tell (a
     key is present but its profile has not loaded), show a neutral wait and
     redraw when it does, rather than flash a false "not for you". With no key,
     or once the profile is in, the answer is certain. Returns true when the
     caller should stop. */
  function adminGate(rerender: any) {
    var g = window.mcCore!.authGate(authSig());
    if (g === 'pass') return false;
    if (g === 'deny') {
      section.appendChild(el('p', 'comments-status', 'This page is for the admins.'));
      return true;
    }
    section.appendChild(skeleton());
    if (rerender) B.profileWaiters.push(function () { section.textContent = ''; rerender(); });
    return true;
  }

  /* Reverse-DNS results, cached per address across drawers so a fingerprint
     opened twice never looks the same IP up twice. */
  var rdnsCache: Record<string, any> = {};

  function lineErr(line: HTMLElement, msg: string) {
    let s = line.querySelector('.mod-err') as HTMLElement | null;
    if (!s) { s = el('span', 'mod-err') as HTMLElement; line.appendChild(s); }
    s.textContent = ' ' + msg;
  }

  /* Build the admin moderation drawer from one meta row and the
     identity->IPs map. Identical whether it hangs under a comment or on a
     profile, so both surfaces carry the very same controls. */
  function buildFingerprint(m: any, identities: any) {
    var details = el('details', 'comment-meta');
    details.appendChild(el('summary', null, 'Moderation'));
    details.appendChild(el('div', null,
      (m.ip ? (m.ip.indexOf(':') !== -1 ? 'IPv6 ' : 'IPv4 ') + m.ip : 'IP unknown') +
      (m.os ? ' · ' + m.os : '') + (m.tz ? ' · ' + m.tz : '') +
      (m.lang ? ' · ' + m.lang : '')));
    if (m.ua) details.appendChild(el('div', null, m.ua));
    /* Trusted authors skip the AI screen. The line states the standing fact
       and offers the reversal, and flipping it updates every fingerprint of
       the same author on the page. The author never sees any of this. */
    if (m.author_hash) {
      var line = el('div', 'trust-line');
      line.setAttribute('data-hash', m.author_hash);
      renderTrustLine(line, m.author_hash, !!m.trusted);
      details.appendChild(line);
      details.appendChild(modLockLine(m.author_hash, !!m.locked));
      details.appendChild(modShadowLine(m.author_hash, !!m.shadowbanned));
      var ips = (identities && identities[m.author_hash]) || [];
      if (!ips.length && m.ip) ips = [{ ip_display: m.ip, ip_key: m.ip,
        family: m.ip.indexOf(':') !== -1 ? 6 : 4, source: 'seen', banned: !!m.ipbanned }];
      details.appendChild(modIpBlock(ips));
      wireRdns(details, ips);
      details.appendChild(modDeleteUserLine(m.author_hash));
      details.appendChild(modHelpNote());
    }
    return details;
  }

  function annotateMeta(forPage?: any) {
    if (!isAdmin()) return;
    var req = adminPost('/meta', { page: forPage || pageKey() });
    if (!req) return;
    req.then(function (d) {
      if (!d.ok) return;
      d.meta.forEach(function (m: any) {
        var node = document.getElementById('comment-' + m.id);
        if (!node || node.querySelector('.comment-meta')) return;
        node.appendChild(buildFingerprint(m, d.identities));
      });
    }).catch(function () {});
  }

  /* Admin moderation controls, all inside the user-fingerprint dropdown and
     each guarded by appConfirm() — a slide-up sheet on phones, the native
     confirm on desktop, reading the same either way. A reload after each so
     the page returns true. */

  function modLockLine(hash: any, locked: any) {
    var line = el('div', 'trust-line');
    line.appendChild(document.createTextNode(locked ? 'Locked. ' : 'Unlocked. '));
    var a = el('a', 'trust-toggle', locked ? 'Unlock' : 'Lock');
    a.href = '#';
    a.addEventListener('click', function (e: any) {
      e.preventDefault();
      var verb = locked ? 'unlock' : 'lock';
      var doLock = function () {
        var req = adminPost('/lock', { hash: hash, locked: !locked }, function () { lineErr(line, 'Signed out — reload the page.'); });
        if (!req) return;
        req.then(function (d) {
          if (d && d.ok) { stampFresh(); location.reload(); return; }
          lineErr(line, 'Could not ' + verb + ': ' + ((d && d.error) || 'request failed'));
        }).catch(function () { lineErr(line, 'Could not ' + verb + ' — check your connection'); });
      };
      if (locked) doLock();
      else appConfirm('Lock this identity? They will be logged out and unable to interact until you unlock them.', { okLabel: 'Lock', danger: true }, function (ok: any) { if (ok) doLock(); });
    });
    line.appendChild(a);
    return line;
  }

  /* Shadow ban: a quiet global mute. Their posts keep succeeding and they are
     never logged out or told, but their public content is hidden from everyone
     else and announces nothing. Toggles in place (no reload) so nothing about
     the admin's own view flashes. The author never sees any of this. */
  function modShadowLine(hash: any, shadowbanned: any) {
    var line = el('div', 'trust-line');
    function render(on: any) {
      line.textContent = '';
      line.appendChild(document.createTextNode(on
        ? 'Shadow banned. Their posts are muted globally — hidden from everyone else, and they are not told. '
        : 'Not shadow banned. '));
      var a = el('a', 'trust-toggle', on ? 'Lift shadow ban' : 'Shadow ban');
      a.href = '#';
      a.addEventListener('click', function (e: any) {
        e.preventDefault();
        var verb = on ? 'lift shadow ban' : 'shadow ban';
        var doShadow = function () {
          var req = adminPost('/shadowban', { hash: hash, on: !on }, function () { lineErr(line, 'Signed out — reload the page.'); });
          if (!req) return;
          req.then(function (d) {
            if (d && d.ok) { stampFresh(); render(!!d.shadowbanned); return; }
            lineErr(line, 'Could not ' + verb + ': ' + ((d && d.error) || 'request failed'));
          }).catch(function () { lineErr(line, 'Could not ' + verb + ' — check your connection'); });
        };
        if (on) doShadow();
        else appConfirm('Shadow ban this identity? Their posts will be hidden from everyone else site-wide, but they can keep posting and will not be told. Undo it here any time.', { okLabel: 'Shadow ban', danger: true }, function (ok: any) { if (ok) doShadow(); });
      });
      line.appendChild(a);
    }
    render(shadowbanned);
    return line;
  }

  /* The IP block in a fingerprint: every address known for this identity, each
     bannable on its own, and a ban-all that shuts both families of a dual-stack
     user in one act. A v4 that looks like carrier-grade NAT is flagged, since it
     may be shared by many people. */
  function modIpBlock(rows: any) {
    var wrap = el('div', 'ip-block');
    if (!rows.length) {
      wrap.appendChild(el('div', 'trust-line', 'No IP on record.'));
      return wrap;
    }
    if (rows.length > 1) {
      var allBanned = rows.every(function (r: any) { return r.banned; });
      var head = el('div', 'trust-line');
      head.appendChild(document.createTextNode('Known IPs (' + rows.length + '). '));
      var all = el('a', 'trust-toggle', allBanned ? 'Unban all' : 'Ban all');
      all.href = '#';
      all.addEventListener('click', function (e: any) {
        e.preventDefault();
        var doBan = function () { ipbanRequest(rows.map(function (r: any) { return r.ip_key; }), !allBanned, head); };
        if (allBanned) doBan();
        else appConfirm(banAllPrompt(rows), { okLabel: 'Ban all', danger: true }, function (ok: any) { if (ok) doBan(); });
      });
      head.appendChild(all);
      wrap.appendChild(head);
    }
    rows.forEach(function (r: any) { wrap.appendChild(ipRow(r)); });
    return wrap;
  }

  function ipRow(r: any) {
    var line = el('div', 'trust-line');
    line.appendChild(document.createTextNode((r.banned ? 'Banned. ' : 'Not banned. ') +
      (r.family === 6 ? 'IPv6 ' : 'IPv4 ') + r.ip_display +
      (r.source === 'claimed' ? ' · claimed' : '') + ' '));
    var rd = el('span', 'ip-rdns');
    rd.setAttribute('data-ip', r.ip_display);
    if (rdnsCache[r.ip_display]) rd.textContent = rdnsCache[r.ip_display] + ' ';
    line.appendChild(rd);
    var a = el('a', 'trust-toggle', r.banned ? 'Unban' : 'Ban');
    a.href = '#';
    a.addEventListener('click', function (e: any) {
      e.preventDefault();
      var doBan = function () { ipbanRequest([r.ip_key], !r.banned, line); };
      if (r.banned) { doBan(); return; }
      appConfirm('Ban ' + r.ip_display + '?' +
        (isSharedV4Client(r.ip_display) ? ' This looks like a shared carrier network used by many people; banning it may block innocents.' : '') +
        '\n\nLogged-in users from it will be blocked and sent to the terms page.',
      { okLabel: 'Ban', danger: true }, function (ok: any) { if (ok) doBan(); });
    });
    line.appendChild(a);
    return line;
  }

  function banAllPrompt(rows: any) {
    var shared = rows.filter(function (r: any) { return isSharedV4Client(r.ip_display); });
    return 'Ban all ' + rows.length + ' IPs for this identity?\n\n' +
      rows.map(function (r: any) { return (r.family === 6 ? 'IPv6 ' : 'IPv4 ') + r.ip_display; }).join('\n') +
      (shared.length ? '\n\nNote: ' + shared.map(function (r: any) { return r.ip_display; }).join(', ') +
        ' looks like a shared carrier network used by many people; banning may block innocents.' : '') +
      '\n\nLogged-in users from any of them will be blocked and sent to the terms page.';
  }

  function ipbanRequest(keys: any, banned: any, line: HTMLElement) {
    var verb = banned ? 'ban' : 'unban';
    var req = adminPost('/ipban', { ips: keys, banned: banned }, function () { lineErr(line, 'Signed out — reload the page.'); });
    if (!req) return;
    req.then(function (d) {
      if (d && d.ok) { stampFresh(); location.reload(); return; }
      lineErr(line, 'Could not ' + verb + ': ' + ((d && d.error) || 'request failed'));
    }).catch(function () { lineErr(line, 'Could not ' + verb + ' — check your connection'); });
  }

  /* Reverse-DNS the identity's addresses the first time its drawer opens, then
     fill every matching row. Admin-only and lazy, so the bulk fingerprint fetch
     and the poster's own path never pay for it. */
  function wireRdns(details: any, rows: any) {
    if (!rows.length) return;
    details.addEventListener('toggle', function () {
      if (!details.open || details.__rdnsDone) return;
      details.__rdnsDone = true;
      var want = rows.map(function (r: any) { return r.ip_display; })
        .filter(function (ip: any) { return !(ip in rdnsCache); });
      if (!want.length) return fillRdns(details);
      var req = adminPost('/rdns', { ips: want });
      if (!req) return;
      req.then(function (d) {
        if (d.ok && d.rdns) Object.keys(d.rdns).forEach(function (ip) { rdnsCache[ip] = d.rdns[ip] || ''; });
        fillRdns(details);
      }).catch(function () {});
    });
  }

  function fillRdns(details: any) {
    details.querySelectorAll('.ip-rdns').forEach(function (span: any) {
      var host = rdnsCache[span.getAttribute('data-ip')];
      if (host) span.textContent = host + ' ';
    });
  }

  function modHelpNote() {
    return el('p', 'mod-help',
      'Handling a troublesome user: an identity is only a key in a browser, so a locked or deleted one can be remade in a click. To actually keep someone out, ban the IP first, while it still shows above, then lock or delete the identity. IP bans reach signed-in users only, never anonymous cached reading, and a determined person can switch networks. Lean on bans sparingly, and reserve deletion for the worst.');
  }

  function modDeleteUserLine(hash: any) {
    var line = el('div', 'trust-line');
    var a = el('a', 'trust-toggle danger', 'Delete user and all posts');
    a.href = '#';
    a.addEventListener('click', function (e: any) {
      e.preventDefault();
      appConfirm('Delete this user? This permanently deletes all of their posts, their profile, and their avatar, and locks the identity so they cannot post again. This cannot be undone.', { okLabel: 'Continue', danger: true }, function (ok1: any) {
        if (!ok1) return;
        appConfirm('Are you sure? There is no undo.', { okLabel: 'Delete user', danger: true }, function (ok2: any) {
          if (!ok2) return;
          var req = adminPost('/deleteuser', { hash: hash }, function () { lineErr(line, 'Signed out — reload the page.'); });
          if (!req) return;
          req.then(function (d) {
            if (d && d.ok) { stampFresh(); location.reload(); return; }
            lineErr(line, 'Could not delete user: ' + ((d && d.error) || 'request failed'));
          }).catch(function () { lineErr(line, 'Could not delete user — check your connection'); });
        });
      });
    });
    line.appendChild(a);
    return line;
  }

  /* Admin topic controls on the category page. Reload after the act so
     the list, markers, and counts return true. */
  function modLinkEl(id: any, act: any, label: any, onErr?: (msg: string) => void) {
    var a = el('a', 'trust-toggle' + (act === 'delete' ? ' danger' : ''), label);
    a.href = '#';
    var reportErr = function (msg: string) {
      if (onErr) onErr(msg);
      else a.textContent = label + ' — ' + msg;
    };
    a.addEventListener('click', function (e: any) {
      e.preventDefault();
      var doAct = function () {
        var req = adminPost('/moderate', { id: id, act: act }, function () { reportErr('Signed out — reload the page.'); });
        if (!req) return;
        req.then(function (d) {
          if (d && d.ok) { stampFresh(); location.reload(); return; }
          reportErr('Could not ' + label.toLowerCase() + ': ' + ((d && d.error) || 'request failed'));
        }).catch(function () { reportErr('Could not ' + label.toLowerCase() + ' — check your connection'); });
      };
      if (act === 'delete') appConfirm('Delete this topic? This cannot be undone.', { okLabel: 'Delete topic', danger: true }, function (ok: any) { if (ok) doAct(); });
      else if (act === 'lock') appConfirm('Lock this topic? Members will not be able to reply.', { okLabel: 'Lock', danger: true }, function (ok: boolean) { if (ok) doAct(); });
      else doAct();
    });
    return a;
  }

  /* The governance controls for one topic (Move select + pin/lock/read-only/delete),
     shared by topicAdminCorner (board) and the Lit moderation queue (adminKit). */
  function topicAdminItems(topic: { id: unknown; title: unknown; sticky?: unknown; locked?: unknown; readonly?: unknown }, curCat: unknown, onErr?: (msg: string) => void) {
    var moveSel = el('select', 'board-move');
    var movePh = el('option', null, 'Move'); movePh.value = ''; moveSel.appendChild(movePh);
    CATS.forEach(function (c: string[]) {
      var o = el('option', null, c[1]); o.value = c[0];
      if (c[0] === curCat) o.disabled = true;
      moveSel.appendChild(o);
    });
    var resetMove = function () { moveSel.value = ''; if (moveSel.__mcHandle) moveSel.__mcHandle.refresh(); };
    moveSel.addEventListener('change', function () {
      var target = moveSel.value;
      if (!target) return;
      var name = catByKey(target)![1];
      appConfirm('Move "' + topic.title + '" to ' + name + '? The original poster will be notified by DM.', { okLabel: 'Move' }, function (ok: boolean) {
        if (!ok) { resetMove(); return; }
        var req = adminPost('/move', { id: topic.id, cat: target, catName: name }, function () {
          resetMove();
          if (onErr) onErr('Signed out — reload the page.');
        });
        if (!req) return;
        req.then(function (d) {
          if (d && d.ok) { stampFresh(); location.reload(); return; }
          resetMove();
          if (onErr) onErr('Could not move topic: ' + ((d && d.error) || 'request failed'));
        }).catch(function () {
          resetMove();
          if (onErr) onErr('Could not move topic — check your connection');
        });
      });
    });
    moveSel.setAttribute('aria-label', 'Move to category');
    return [
      moveSel,
      modLinkEl(topic.id, topic.sticky ? 'unsticky' : 'sticky', topic.sticky ? 'Unpin' : 'Pin', onErr),
      modLinkEl(topic.id, topic.locked ? 'unlock' : 'lock', topic.locked ? 'Unlock' : 'Lock', onErr),
      modLinkEl(topic.id, topic.readonly ? 'unreadonly' : 'readonly', topic.readonly ? 'Allow replies' : 'Make read-only', onErr),
      modLinkEl(topic.id, 'delete', 'Delete topic', onErr),
    ];
  }

  /* The full admin corner for one topic: a Move dropdown plus pin, lock, and
     delete. Shared by the category listing and the moderation console, so a topic
     is governed the same way wherever it shows. `curCat` is the topic's own
     category key, greyed in the Move list. Every act reloads the view on success. */
  function topicAdminCorner(topic: { id: unknown; title: unknown; sticky?: unknown; locked?: unknown; readonly?: unknown }, curCat: unknown) {
    var admin = el('span', 'board-admin-links board-admin-corner');
    var note = el('span', 'mod-err');
    var items = topicAdminItems(topic, curCat, function (msg: string) { note.textContent = msg ? ' ' + msg : ''; });
    /* The whole governance kit folds into one row-level ⋯ (the readability
       standard) — the Move select and every mod link keep their classes and
       handlers, they just live in the menu now. mcSelectSheet wraps the select
       AFTER it is parented inside the menu. */
    admin.appendChild(postMenu({ items: items }));
    admin.appendChild(note);
    if (window.mcSelectSheet) window.mcSelectSheet(items[0]);
    return admin;
  }

  function adminProfileEditor(card: any, hash: any, prof: any) {
    var slot = el('div', 'profile-admin-edit');
    var open = el('button', 'mc-btn mc-btn-s', 'Edit this profile');
    open.type = 'button';
    slot.appendChild(open);
    card.appendChild(slot);
    open.addEventListener('click', function (e: any) {
      e.preventDefault();
      B.ensure('admin').then(function () { B.openAdminProfileForm(slot, hash, prof); });
    });
  }

  function bind() {
    API = B.API;
    CATS = B.CATS;
    appConfirm = B.appConfirm;
    authSig = B.authSig;
    catByKey = B.catByKey;
    el = B.el;
    fetchRetry = B.fetchRetry;
    getKey = B.getKey;
    isSharedV4Client = B.isSharedV4Client;
    pageKey = B.pageKey;
    postMenu = B.postMenu;
    renderTrustLine = B.renderTrustLine;
    section = B.section;
    skeleton = B.skeleton;
    stampFresh = B.stampFresh;
    state = B.state;
  }
  function run() { /* nothing of this module ran at the boot's top level */ }
  return { bind, run, exports: { adminGate, adminProfileEditor, annotateMeta, buildFingerprint, isAdmin, topicAdminCorner, topicAdminItems } };
}
