#!/usr/bin/env python3
"""Admin read/observe cluster feature test on prod (retargeted for Admin UI S0):
<mc-adm-hub>, <mc-adm-merecat-threads>, <mc-adm-merecat-thread>, <mc-adm-usage>.
All pure reads, admin-gated. Verified as the owner (admin) and as a logged-out
visitor (gate shows 'This page is for admins', never a false render). Read-only.
"""
import json
import sys
import time

from flows import Flow


def main():
    checks = []
    with Flow(port=9596) as f:
        f.login()
        # let the profile fetch set the admin flag
        f.goto('community.html')
        f.wait("!!(window.mcKit && window.mcKit.isAdmin && window.mcKit.isAdmin())", timeout=20)
        # --- admin hub ---
        f.goto('admin.html')
        f.wait("!!document.querySelector('mc-adm-hub .adm-item-link')", timeout=15)
        doors = f.js1("return document.querySelectorAll('mc-adm-hub .adm-item-link').length;")
        hub_meta = json.loads(f.js1("""return JSON.stringify({
          title: (document.querySelector('mc-adm-hub .adm-title')||{}).textContent||'',
          docTitle: document.title,
          crumbs: document.querySelectorAll('.board-crumb').length,
          ups: document.querySelectorAll('mc-adm-hub .mc-up').length
        });"""))
        checks.append(('admin hub shows all doors', (doors or 0) >= 5))
        checks.append(('admin hub title is Administration', hub_meta['title'].strip() == 'Administration'))
        checks.append(('admin hub has no crumb/.mc-up and Mere Catholicity title',
                       hub_meta['crumbs'] == 0 and hub_meta['ups'] == 0 and hub_meta['docTitle'] == 'Administration | Mere Catholicity'))
        # --- merecat questions list ---
        f.goto('admin.html?merecatthreads=1')
        f.wait("!!document.querySelector('mc-adm-merecat-threads')", timeout=15)
        f.wait("document.querySelectorAll('mc-adm-merecat-threads .adm-item').length>0 || !!document.querySelector('mc-adm-merecat-threads .adm-empty') || !!document.querySelector('mc-adm-merecat-threads .adm-error')", timeout=20)
        time.sleep(1)
        lst = json.loads(f.js1("""var t=document.querySelector('mc-adm-merecat-threads');
          var rows=t.querySelectorAll('.adm-item');
          return JSON.stringify({rows: rows.length,
            up: (t.querySelector('.mc-up')||{}).textContent||'',
            docTitle: document.title,
            empty: (t.querySelector('.adm-empty')||{}).textContent||'',
            firstHref: rows.length? rows[0].querySelector('a.adm-item-title').getAttribute('href'):''});"""))
        has_threads = lst['rows'] > 0
        checks.append(('merecat questions list renders', has_threads or 'No conversations' in lst['empty']))
        checks.append(('merecat questions has Administration .mc-up and title',
                       'Administration' in lst['up'] and lst['docTitle'].endswith(' | Administration')))
        if has_threads:
            checks.append(('questions row links to observe view', 'merecatthread=' in (lst['firstHref'] or '')))
            tid = lst['firstHref'].split('merecatthread=')[1].split('&')[0]
            # --- observe one conversation ---
            f.goto('admin.html?merecatthread=%s' % tid)
            f.wait("!!document.querySelector('mc-adm-merecat-thread .adm-transcript .adm-turn')", timeout=20)
            time.sleep(1)
            obs = json.loads(f.js1("""var t=document.querySelector('mc-adm-merecat-thread');
              return JSON.stringify({msgs: t.querySelectorAll('.adm-turn').length,
                up: (t.querySelector('.mc-up')||{}).textContent||'',
                docTitle: document.title,
                observeNote: (t.textContent||'').indexOf('Read only')!==-1,
                composer: !!t.querySelector('textarea')});"""))
            checks.append(('conversation renders messages', obs['msgs'] >= 1))
            checks.append(('observe note present, no composer', obs['observeNote'] and not obs['composer']))
            checks.append(('conversation has merecat questions .mc-up and Administration title',
                           'merecat questions' in obs['up'] and obs['docTitle'].endswith(' | Administration')))
        # --- usage (the free-tier health bars) ---
        f.goto('admin.html?usage=1')
        f.wait("!!document.querySelector('mc-adm-usage')", timeout=15)
        f.wait("document.querySelectorAll('mc-adm-usage .adm-meter-bar').length>0"
               " || !!document.querySelector('mc-adm-usage .adm-setup-list')"
               " || !!document.querySelector('mc-adm-usage .adm-error')", timeout=30)
        time.sleep(1)
        us = json.loads(f.js1("""var t=document.querySelector('mc-adm-usage');
          return JSON.stringify({bars: t.querySelectorAll('.adm-meter-bar').length,
            setup: !!t.querySelector('.adm-setup-list'),
            cards: t.querySelectorAll('.adm-card').length});"""))
        checks.append(('usage page: health bars or setup card', us['bars'] > 0 or us['setup']))
        if us['bars']:
            checks.append(('usage page: meters grouped in cards', us['cards'] >= 5))
        checks.append(('admin console clean', f.assert_console_clean('admin')))
        fails = list(f.failures)
    # --- visitor gate ---
    with Flow(port=9597) as f:
        f.goto('admin.html')
        f.wait("!!document.querySelector('mc-adm-hub')", timeout=15)
        time.sleep(1)
        g = f.js1("return (document.querySelector('mc-adm-hub .adm-empty')||{}).textContent||'';")
        checks.append(('visitor: admin hub gated', 'for admins' in g))
        f.goto('admin.html?merecatthreads=1')
        f.wait("!!document.querySelector('mc-adm-merecat-threads')", timeout=15)
        time.sleep(1)
        g2 = f.js1("return (document.querySelector('mc-adm-merecat-threads .adm-empty')||{}).textContent||'';")
        checks.append(('visitor: questions gated', 'for admins' in g2))
        f.goto('admin.html?usage=1')
        f.wait("!!document.querySelector('mc-adm-usage')", timeout=15)
        time.sleep(1)
        g3 = f.js1("return (document.querySelector('mc-adm-usage .adm-empty')||{}).textContent||'';")
        checks.append(('visitor: usage gated', 'for admins' in g3))
        fails += list(f.failures)
    for x in fails:
        print('FAIL', x)
    for n, p in checks:
        print(('PASS ' if p else 'FAIL '), n)
    sys.exit(2 if (fails or any(not p for _, p in checks)) else 0)


if __name__ == '__main__':
    main()
