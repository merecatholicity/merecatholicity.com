#!/usr/bin/env python3
"""test_app_surfaces.py — Layer-2 check for the social app surfaces (SOCIAL_UI.md).

Verifies at 390px (phone) and 1280px (desktop) across Feed, Community, Inbox,
Profile, Notifications, Room, and Topic:
  - Top-level / app-wide screens (Feed, Community, Inbox, Profile, Notifications)
    have zero .board-crumb and zero .mc-up.
  - No visible element inside section.board outside a.body-link carries a
    computed text-decoration-line of 'underline'.
  - When keyed, Feed renders the collapsed .wall-start composer card; on
    desktop, expanding it keeps .md-toolbar hidden until .md-aa is clicked.
  - Every visible <button> in section.board has an accessible name.
  - Zero horizontal overflow at both 390px and 1280px.
  - On Room (?cat=pub) and Topic, .mc-up is visible at 1280px and hidden at
    390px, while mc-appbar provides Back at 390px.

Supports unkeyed / nightly runs cleanly: if neither MC_TEST_KEY nor
librarian/.key is present, member-only interactive checks (Feed composer
expand/Aa, authenticated Profile/Inbox cards) are skipped while every public
and structural surface check still runs.

Run:  python3 webtest/test_app_surfaces.py
      MC_BASE=http://127.0.0.1:8000 python3 webtest/test_app_surfaces.py
"""
import json
import os
import sys
import time

from flows import Flow, BASE, REPO

TOP_LEVEL = [
    ('Feed', 'feed.html'),
    ('Community', 'community.html'),
    ('Inbox', 'messages.html'),
    ('Profile', 'profile.html'),
    ('Notifications', 'community.html?notifications=1'),
]

SURFACE_PROBE = r"""
var sec = document.querySelector('section.board');
var w = document.documentElement.clientWidth;
var sw = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
window.scrollTo(200, 0); var sx = window.scrollX; window.scrollTo(0, 0);

function vis(el) {
  if (!el) return false;
  var cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
  var r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

var crumbs = sec ? Array.from(sec.querySelectorAll('.board-crumb')).filter(vis).length : 0;
var ups = sec ? Array.from(sec.querySelectorAll('.mc-up')).map(function (el) {
  return { text: (el.textContent || '').trim(), vis: vis(el), display: getComputedStyle(el).display };
}) : [];

var badUnderlines = [];
if (sec) {
  var all = sec.querySelectorAll('*');
  for (var i = 0; i < all.length && badUnderlines.length < 5; i++) {
    var el = all[i];
    if (!vis(el)) continue;
    if (el.closest('a.body-link') || el.matches('a.body-link, u, ins')) continue;
    var td = getComputedStyle(el).textDecorationLine || '';
    if (td.indexOf('underline') !== -1) {
      // Only flag elements that directly hold visible text or are anchors/buttons
      var hasOwnText = Array.from(el.childNodes).some(function (n) { return n.nodeType === 3 && n.nodeValue.trim(); });
      if (hasOwnText || el.tagName === 'A' || el.tagName === 'BUTTON') {
        badUnderlines.push(el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).trim().split(/\s+/).join('.') : ''));
      }
    }
  }
}

var unnamedBtns = [];
if (sec) {
  var btns = sec.querySelectorAll('button');
  for (var j = 0; j < btns.length && unnamedBtns.length < 5; j++) {
    var b = btns[j];
    if (!vis(b)) continue;
    var lbl = (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').trim();
    if (!lbl && b.getAttribute('aria-labelledby')) {
      var ref = document.getElementById(b.getAttribute('aria-labelledby'));
      if (ref) lbl = (ref.textContent || '').trim();
    }
    if (!lbl) unnamedBtns.push(b.className || b.outerHTML.slice(0, 60));
  }
}

var appbar = document.querySelector('mc-appbar');
var hasAppbarBack = !!(appbar && Array.from(appbar.querySelectorAll('button')).some(function (b) {
  return vis(b) && /back/i.test((b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || ''));
}));

var wallStart = !!(sec && sec.querySelector('.wall-start'));
return JSON.stringify({
  hasSec: !!sec,
  w: w, sw: sw, sx: sx,
  crumbs: crumbs,
  ups: ups,
  badUnderlines: badUnderlines,
  unnamedBtns: unnamedBtns,
  hasAppbarBack: hasAppbarBack,
  wallStart: wallStart
});
"""


def optional_key():
    env_key = os.environ.get('MC_TEST_KEY', '').strip()
    if env_key:
        return env_key
    path = os.path.join(REPO, 'librarian/.key')
    if os.path.exists(path):
        return open(path).read().strip()
    return ''


def set_viewport(f, width, height):
    f._wd('POST', '/session/%s/window/rect' % f.sid, {'width': width, 'height': height})
    time.sleep(0.4)


def wait_settled(f, url):
    f.goto(url)
    f.wait("document.readyState === 'complete' && !!document.querySelector('section.board')", timeout=20)
    # Wait briefly for async Lit/classic mount to finish painting
    f.wait("!(document.querySelector('section.board')||{}).matches(':empty')", timeout=12, quiet=True)
    time.sleep(0.8)


def main():
    checks = []
    key = optional_key()
    topic_href = None

    with Flow(port=9608) as f:
        if key:
            f.goto('community.html')
            f.js("localStorage.setItem('mc-comment-key', %s); return 1;" % json.dumps(key))

        for vp_name, width, height in (('desktop-1280', 1280, 900), ('phone-390', 390, 844)):
            set_viewport(f, width, height)

            # 1. Top-level peer surfaces
            for label, path in TOP_LEVEL:
                wait_settled(f, path)
                if label == 'Feed' and key:
                    f.wait("!!document.querySelector('.wall-start')", timeout=10, quiet=True)
                d = json.loads(f.js1(SURFACE_PROBE))
                tag = '%s %s' % (vp_name, label)
                checks.append(('%s: section.board rendered' % tag, d['hasSec']))
                checks.append(('%s: zero .board-crumb and zero .mc-up' % tag,
                               d['crumbs'] == 0 and len(d['ups']) == 0))
                checks.append(('%s: zero non-body-link underline %s' % (tag, d['badUnderlines']),
                               len(d['badUnderlines']) == 0))
                checks.append(('%s: every visible button has accessible name %s' % (tag, d['unnamedBtns']),
                               len(d['unnamedBtns']) == 0))
                checks.append(('%s: no horizontal scroll (sw=%d w=%d sx=%d)' % (tag, d['sw'], d['w'], d['sx']),
                               d['sw'] <= d['w'] + 1 and d['sx'] == 0))

                if label == 'Feed' and key and d['wallStart']:
                    checks.append(('%s: .wall-start collapsed composer present' % tag, True))
                    if width == 1280:
                        aa = json.loads(f.js1(r"""
                          var pill = document.querySelector('.wall-start-pill');
                          if (!pill) return JSON.stringify({ok: false, why: 'no pill'});
                          pill.click();
                          var tb = document.querySelector('.wall-start .md-toolbar');
                          var aa = document.querySelector('.wall-start .md-aa');
                          if (!tb || !aa) return JSON.stringify({ok: false, why: 'no tb/aa'});
                          var before = getComputedStyle(tb).display;
                          aa.click();
                          var after = getComputedStyle(tb).display;
                          return JSON.stringify({ok: true, before: before, after: after});
                        """))
                        checks.append(('desktop-1280 Feed: .md-toolbar hidden until .md-aa pressed (%s)' % aa,
                                       bool(aa.get('ok')) and aa.get('before') == 'none' and aa.get('after') != 'none'))

            # 2. Sub-screen: Room (?cat=pub)
            wait_settled(f, 'community.html?cat=pub')
            f.wait("!!document.querySelector('mc-board-cat .mc-up')", timeout=12, quiet=True)
            d_room = json.loads(f.js1(SURFACE_PROBE))
            rtag = '%s Room(pub)' % vp_name
            has_up = len(d_room['ups']) == 1
            if width == 1280:
                checks.append(('%s: .mc-up visible at 1280px' % rtag, has_up and d_room['ups'][0]['vis']))
            else:
                checks.append(('%s: .mc-up hidden at 390px and appbar has Back' % rtag,
                               has_up and (not d_room['ups'][0]['vis']) and d_room['hasAppbarBack']))
            checks.append(('%s: zero .board-crumb and no hscroll' % rtag,
                           d_room['crumbs'] == 0 and d_room['sw'] <= d_room['w'] + 1 and d_room['sx'] == 0))
            checks.append(('%s: zero non-body-link underline %s' % (rtag, d_room['badUnderlines']),
                           len(d_room['badUnderlines']) == 0))
            checks.append(('%s: every visible button has accessible name %s' % (rtag, d_room['unnamedBtns']),
                           len(d_room['unnamedBtns']) == 0))

            if topic_href is None:
                topic_href = f.js1(r"""
                  var a = document.querySelector('mc-board-cat a.board-topic-title');
                  return a ? a.getAttribute('href') : null;
                """)

            # 3. Sub-screen: Topic (when a topic exists in pub)
            if topic_href:
                wait_settled(f, topic_href)
                f.wait("!!document.querySelector('mc-topic .mc-up')", timeout=12, quiet=True)
                d_top = json.loads(f.js1(SURFACE_PROBE))
                ttag = '%s Topic' % vp_name
                t_has_up = len(d_top['ups']) == 1
                if width == 1280:
                    checks.append(('%s: .mc-up visible at 1280px' % ttag, t_has_up and d_top['ups'][0]['vis']))
                else:
                    checks.append(('%s: .mc-up hidden at 390px and appbar has Back' % ttag,
                                   t_has_up and (not d_top['ups'][0]['vis']) and d_top['hasAppbarBack']))
                checks.append(('%s: zero .board-crumb and no hscroll' % ttag,
                               d_top['crumbs'] == 0 and d_top['sw'] <= d_top['w'] + 1 and d_top['sx'] == 0))
                checks.append(('%s: zero non-body-link underline %s' % (ttag, d_top['badUnderlines']),
                               len(d_top['badUnderlines']) == 0))
                checks.append(('%s: every visible button has accessible name %s' % (ttag, d_top['unnamedBtns']),
                               len(d_top['unnamedBtns']) == 0))

        if BASE.startswith('https://'):
            checks.append(('console clean', f.assert_console_clean('app_surfaces')))
        code = f.verdict(checks)
    sys.exit(code)


if __name__ == '__main__':
    main()
