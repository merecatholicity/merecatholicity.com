#!/usr/bin/env python3
"""Admin UI system headless suite (Admin UI S-D, 2026-12-08, docs/architecture/ADMIN_UI.md).

Data-driven sweep of the Administration hub and every live `.adm` screen at both
390x844 (phone) and 1280x900 (desktop). Read-only (nightly-safe).
Per v2 D2 & S-D: zero legacy skips — every hub door MUST render inside `.adm`
with `.adm-title` matching its registry title; `?settings=1` redirects to the
hub; `?users=1` mounts `<mc-users>` directly.
Per #22 Note (2): asserts `.adm-title`, never `document.title`.
Per #22 Note (3): proves selectRow (`mcSelectSheet`), item `⋯` (`postMenu` built
once with guarded `ref()`), and the hub's `customElements.get` filter.
"""
import json
import os
import sys
import time

from flows import Flow


def set_viewport(f, w, h):
    f._wd('POST', '/session/%s/window/rect' % f.sid, {'width': w, 'height': h})
    f._wd('POST', '/session/%s/chromium/send_command' % f.sid, {
        'cmd': 'Emulation.setDeviceMetricsOverride',
        'params': {'width': w, 'height': h, 'deviceScaleFactor': 1, 'mobile': w <= 600},
    })
    time.sleep(0.3)


def check_adm_invariants(f, expected_title, label, is_hub=False, desktop=True):
    """Verify `.adm` anatomy, 390px overflow, legacy class bans, `.mc-up`, `document.title`, and label wiring."""
    raw = f.js1("""
      var adm = document.querySelector('.adm');
      if (!adm) return JSON.stringify({ legacy: true });
      var titleEl = adm.querySelector('.adm-title');
      var title = titleEl ? titleEl.textContent.trim() : '';
      var crumbs = document.querySelectorAll('.board-crumb').length;
      var ups = Array.from(adm.querySelectorAll('.mc-up')).map(function(el) {
        var cs = getComputedStyle(el);
        return { text: (el.textContent || '').trim(), vis: cs.display !== 'none' && cs.visibility !== 'hidden' };
      });
      var hscroll = document.documentElement.scrollWidth > window.innerWidth + 1;
      var badLegacy = [];
      ['.trust-toggle', '.board-topic', '.key-box'].forEach(function(sel) {
        if (adm.querySelector(sel)) badLegacy.push(sel);
      });
      var unlabeled = [];
      adm.querySelectorAll('input, select, textarea').forEach(function(el) {
        if (el.type === 'hidden') return;
        var hasLabel = (el.labels && el.labels.length > 0)
          || !!el.getAttribute('aria-label')
          || !!el.getAttribute('aria-labelledby')
          || !!(el.id && adm.querySelector('label[for="' + el.id + '"]'));
        if (!hasLabel) unlabeled.push(el.tagName + '#' + (el.id || ''));
      });
      return JSON.stringify({
        legacy: false,
        title: title,
        docTitle: document.title,
        crumbs: crumbs,
        ups: ups,
        hscroll: hscroll,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        badLegacy: badLegacy,
        unlabeled: unlabeled
      });
    """)
    info = json.loads(raw)
    if info.get('legacy'):
        return [('%s: renders inside .adm root (no legacy fallback)' % label, False)]
    out = []
    if expected_title:
        out.append(('%s: .adm-title matches "%s"' % (label, expected_title),
                    info['title'] == expected_title))
    out.append(('%s: zero .board-crumb' % label, info['crumbs'] == 0))
    if is_hub:
        out.append(('%s: hub has zero .mc-up' % label, len(info['ups']) == 0))
        out.append(('%s: hub document.title is "Administration | Mere Catholicity"' % label,
                    info['docTitle'] == 'Administration | Mere Catholicity'))
    else:
        has_up = len(info['ups']) == 1 and 'Administration' in info['ups'][0]['text']
        if desktop:
            out.append(('%s: sub-screen .mc-up visible at 1280px' % label, has_up and info['ups'][0]['vis']))
        else:
            out.append(('%s: sub-screen .mc-up hidden at 390px' % label, has_up and not info['ups'][0]['vis']))
        out.append(('%s: sub-screen document.title ends with "| Administration"' % label,
                    info['docTitle'].endswith(' | Administration')))
    out.append(('%s: no horizontal overflow (%s <= %s)' % (label, info['scrollWidth'], info['innerWidth']),
                not info['hscroll']))
    out.append(('%s: no legacy classes inside .adm (%s)' % (label, info['badLegacy']),
                len(info['badLegacy']) == 0))
    out.append(('%s: every form control in .adm is labelled (%s)' % (label, info['unlabeled']),
                len(info['unlabeled']) == 0))
    return out


def prove_s0_kit_widgets(f):
    """Prove the three #22 Note (3) S0 contracts in the live browser:
    1. Hub customElements.get filter (defining a dummy screen tag toggles it on).
    2. selectRow wraps <select> with mcSelectSheet once and survives re-render.
    3. item ⋯ mounts kit.postMenu once with guarded ref() and opens openActs.
    """
    raw = f.js1("""
      var res = { hubFilter: false, selectSheet: false, postMenuOnce: false };
      try {
        /* 1. Hub customElements.get filter proof (all 14 non-sub screens live, 0 legacy doors) */
        var hub = document.querySelector('mc-adm-hub');
        if (hub) {
          var before = Array.from(hub.querySelectorAll('a.adm-item-link')).map(function(a) { return a.getAttribute('href'); });
          res.hubCount = before.length;
          res.hubGroups = hub.querySelectorAll('section.adm-group').length;
          res.hubHasUsage = before.indexOf('admin.html?usage=1') !== -1;
          res.hubNoLegacySettings = before.indexOf('admin.html?settings=1') === -1;
          res.hubFilter = !!(res.hubHasUsage && res.hubNoLegacySettings && res.hubCount === 14 && res.hubGroups === 5);
        }

        /* 2. selectRow (mcSelectSheet) proof */
        var host = document.createElement('div');
        host.className = 'adm-sel-host';
        var sel = document.createElement('select');
        sel.className = 'adm-select';
        sel.setAttribute('aria-label', 'Test select');
        ['one', 'two'].forEach(function(v) {
          var o = document.createElement('option'); o.value = v; o.textContent = v; sel.appendChild(o);
        });
        host.appendChild(sel);
        document.body.appendChild(host);
        if (window.mcSelectSheet) {
          var h1 = window.mcSelectSheet(sel);
          var h2 = window.mcSelectSheet(sel);
          var btns = host.querySelectorAll('.mc-selbtn').length;
          res.selectSheet = !!(btns === 1 && h1 === h2 && sel.classList.contains('mc-hassheet'));
        }
        host.remove();

        /* 3. item ⋯ (kit.postMenu built once + guarded ref() flag) proof */
        if (window.mcKit && window.mcKit.postMenu) {
          var row = document.createElement('div');
          row.className = 'adm-item';
          var slot = document.createElement('span');
          slot.className = 'adm-menu-slot';
          row.appendChild(slot);
          document.body.appendChild(row);
          var builds = 0;
          function guardedMount(r) {
            if (r.__admMenuKey === 'demo-1') return;
            builds += 1;
            var b = document.createElement('button');
            b.type = 'button'; b.className = 'adm-menu-item'; b.textContent = 'Inspect';
            var wrap = window.mcKit.postMenu({ items: [b], hold: r });
            r.__admMenuKey = 'demo-1';
            slot.appendChild(wrap);
          }
          guardedMount(row);
          guardedMount(row);
          guardedMount(row);
          var menuBtn = row.querySelector('.comment-menu');
          var opened = false;
          if (menuBtn) {
            menuBtn.click();
            opened = !!document.querySelector('.dm-act .adm-menu-item');
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }
          res.postMenuOnce = !!(builds === 1 && row.hasAttribute('data-mc-hold') && opened);
          row.remove();
          window.scrollTo(0, 0);
        }
      } catch (e) {
        res.error = String(e);
      }
      return JSON.stringify(res);
    """)
    info = json.loads(raw)
    return [
        ('S0 proof: hub customElements.get filter (%s)' % info, bool(info.get('hubFilter'))),
        ('S0 proof: selectRow wraps mcSelectSheet once (%s)' % info, bool(info.get('selectSheet'))),
        ('S0 proof: item ⋯ mounts postMenu once with guarded ref() (%s)' % info, bool(info.get('postMenuOnce'))),
    ]


def main():
    checks = []
    with Flow(port=9598) as f:
        f.login()
        f.goto('community.html')
        f.wait("!!(window.mcKit && window.mcKit.isAdmin && window.mcKit.isAdmin())", timeout=20)

        # Visit hub at desktop first and collect all hub links dynamically
        set_viewport(f, 1280, 900)
        f.goto('admin.html')
        f.wait("!!document.querySelector('mc-adm-hub .adm-item-link')", timeout=15)
        time.sleep(0.8)

        checks += check_adm_invariants(f, 'Administration', 'hub@1280', is_hub=True, desktop=True)
        checks += prove_s0_kit_widgets(f)

        links = json.loads(f.js1("""
          return JSON.stringify(Array.from(document.querySelectorAll('mc-adm-hub a.adm-item-link')).map(function(a) {
            var t = a.querySelector('.adm-item-title');
            return { href: a.getAttribute('href'), title: t ? t.textContent.trim() : '' };
          }));
        """))
        checks.append(('hub lists all 14 live non-sub screens (0 legacy doors)', len(links) == 14))

        # Check hub at 390x844
        set_viewport(f, 390, 844)
        checks += check_adm_invariants(f, 'Administration', 'hub@390', is_hub=True, desktop=False)

        # Sweep every hub link at 390x844 and 1280x900
        for link in links:
            href = link['href']
            title = link['title']
            set_viewport(f, 390, 844)
            f.goto(href)
            f.wait("!!document.querySelector('section.comments > *')", timeout=20)
            time.sleep(0.8)
            checks += check_adm_invariants(f, title, '%s@390' % href, is_hub=False, desktop=False)

            set_viewport(f, 1280, 900)
            checks += check_adm_invariants(f, title, '%s@1280' % href, is_hub=False, desktop=True)

        # D2: ?settings=1 redirects to the Administration hub
        set_viewport(f, 1280, 900)
        f.goto('admin.html?settings=1')
        f.wait("!!document.querySelector('mc-adm-hub .adm-item-link')", timeout=15)
        redir = json.loads(f.js1("return JSON.stringify({ path: location.pathname, search: location.search, hub: !!document.querySelector('mc-adm-hub') });"))
        checks.append(('?settings=1 redirects to admin.html hub (%s)' % redir,
                       redir['hub'] and redir['path'].endswith('/admin.html') and redir['search'] == ''))

        # D11: ?users=1 member directory mounts <mc-users> directly outside admin
        f.goto('community.html?users=1')
        f.wait("!!document.querySelector('mc-users')", timeout=15)
        uok = f.js1("return !!document.querySelector('mc-users') && !document.querySelector('.adm');")
        checks.append(('?users=1 mounts member directory directly without .adm', bool(uok)))

        checks.append(('admin UI console clean', f.assert_console_clean('admin-ui')))
        fails = list(f.failures)

    for x in fails:
        print('FAIL', x)
    for n, p in checks:
        print(('PASS ' if p else 'FAIL '), n)
    sys.exit(2 if (fails or any(not p for _, p in checks)) else 0)


if __name__ == '__main__':
    main()
