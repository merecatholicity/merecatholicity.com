#!/usr/bin/env python3
"""The platform settings screens (?settings=features, ?settings=media, and ?settings=1 redirect).

Pure-DOM assertions as the owner (admin), updated for the unified Lit Admin UI
(2026-12-08, docs/architecture/ADMIN_UI.md):
  - ?settings=1 redirects to the Administration hub (admin.html)
  - ?settings=features renders the live social kill switch matching /api/comments/config
  - ?settings=media renders the three per-section media cards, the honest E2E DM
    AI-screening fact row, three storage-budget rows, the Danger zone last with
    all three purge buttons, and per-card Save bars.
No save round-trip, no purge click — read-only against prod.

GATED on the test identity being an admin: when `webtest/.testkeys` holds only a
read-only probe the suite SKIPS (exit 0).
Run: python3 webtest/test_settings_page.py
"""
import json
import sys
import urllib.request

import flows
from flows import Flow

PURGES = ['Purge feed media', 'Purge forum media', 'Purge DM media']


def config_social_enabled():
    """What the server says right now — the Features switch must agree with it."""
    req = urllib.request.Request(flows.BASE + '/api/comments/config',
                                 headers={'User-Agent': 'curl/8.14.1'})
    with urllib.request.urlopen(req, timeout=30) as r:
        d = json.loads(r.read().decode('utf-8', 'replace'))
    return bool(((d.get('social') or {}).get('enabled', True)))


def main():
    checks = []
    with Flow(port=9604) as f:
        f.login()
        f.goto('community.html')
        if not f.wait("!!(window.mcKit && window.mcKit.isAdmin && window.mcKit.isAdmin())", timeout=20):
            print('SKIP  test_settings_page — the .testkeys identity is not an admin, and the page is '
                  'for the admins; run it from a box whose owner key is one')
            sys.exit(0)

        # 1. ?settings=1 redirects to the Administration hub
        f.goto('community.html?settings=1')
        f.wait("!!document.querySelector('mc-adm-hub .adm-item-link')", timeout=20)
        redir = json.loads(f.js1("return JSON.stringify({ path: location.pathname, search: location.search, hub: !!document.querySelector('mc-adm-hub') });"))
        checks.append(('?settings=1 redirects to admin.html hub',
                       redir['hub'] and redir['path'].endswith('/admin.html') and redir['search'] == ''))

        # 2. Features screen: live social kill switch agrees with /api/comments/config
        f.goto('admin.html?settings=features')
        f.wait("!!document.querySelector('mc-adm-features #adm-features-social-social_enabled')", timeout=25)
        feat = json.loads(f.js1("""
          var sw = document.querySelector('mc-adm-features #adm-features-social-social_enabled');
          var titles = Array.from(document.querySelectorAll('mc-adm-features .adm-card-title')).map(function(h){ return h.textContent.trim(); });
          return JSON.stringify({
            titles: titles,
            soc: !!sw,
            socOn: !!(sw && sw.checked),
            socEnabled: !!(sw && !sw.disabled),
            savebars: document.querySelectorAll('mc-adm-features .adm-savebar').length
          });"""))
        checks.append(('features card order: ' + ' / '.join(feat['titles']),
                       feat['titles'] == ['Social community', 'Journal page', 'Verification']))
        checks.append(('the social kill switch has its own live, operable switch',
                       feat['soc'] and feat['socEnabled']))
        checks.append(('the switch matches /config social.enabled (%s)' % feat['socOn'],
                       feat['socOn'] == config_social_enabled()))

        # 3. Media and storage screen: DM E2E fact row, 3 storage budgets, Danger zone last with 3 purges
        f.goto('admin.html?settings=media')
        f.wait("document.querySelectorAll('mc-adm-media .adm-card').length >= 6", timeout=25)
        med = json.loads(f.js1("""
          var root = document.querySelector('mc-adm-media');
          var cards = Array.from(root.querySelectorAll('.adm-card'));
          var lastIsDanger = cards.length > 0 && cards[cards.length - 1].getAttribute('data-kind') === 'danger';
          var e2eFact = Array.from(root.querySelectorAll('.adm-row[data-control="fact"]')).some(function(row){
            return (row.textContent || '').indexOf('end-to-end encrypted') !== -1;
          });
          var budgets = Array.from(root.querySelectorAll('.adm-row-label')).filter(function(el){
            return el.textContent.trim() === 'Storage budget';
          }).length;
          var dangers = Array.from(root.querySelectorAll('.adm-danger-title')).map(function(t){ return t.textContent.trim(); });
          var savebars = root.querySelectorAll('.adm-savebar').length;
          return JSON.stringify({ lastIsDanger: lastIsDanger, e2eFact: e2eFact, budgets: budgets, dangers: dangers, savebars: savebars });"""))
        checks.append(('the honest E2E DM screening fact row is present', med['e2eFact']))
        checks.append(('three per-section storage-budget rows (%d)' % med['budgets'], med['budgets'] == 3))
        checks.append(('Danger zone is last with all three purge actions',
                       med['lastIsDanger'] and all(p in med['dangers'] for p in PURGES)))
        checks.append(('per-card Save bars present (%d)' % med['savebars'], med['savebars'] >= 5))

        checks.append(('console clean', f.assert_console_clean('settings-page')))
        fails = list(f.failures)
    for x in fails:
        print('FAIL', x)
    for n, p in checks:
        print(('PASS ' if p else 'FAIL '), n)
    sys.exit(2 if (fails or any(not p for _, p in checks)) else 0)


if __name__ == '__main__':
    main()
