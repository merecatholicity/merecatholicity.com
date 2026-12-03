#!/usr/bin/env python3
"""Pages that send the reader home (2026-12-03).

the-book.html, book.html and logos.html are small hand pages now: a cold load
lands on the home page by a meta refresh, and a soft navigation lands there too,
because the shell refuses to swap in a document marked `data-noshell` and takes
the ordinary road (a full load) instead, which then meets the refresh. They are
kept out of every index, nothing builds them, and no page of the site links them.
"""
import os
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS = os.path.join(ROOT, 'docs')
sys.path.insert(0, os.path.join(ROOT, 'scripts'))

import gen_sitemap  # noqa: E402

HOME_BOUND = ('the-book.html', 'book.html', 'logos.html')
LINK_RE = re.compile(r'''(?:href|src)\s*=\s*["'](?:https?://merecatholicity\.com/|/)?'''
                     r'''(the-book|book|logos)\.html(?:[#?][^"']*)?["']''')
# the book's files and its shop page: still in the bucket and the press, linked from nowhere here
BOOK_FILES_RE = re.compile(r'Mere_Catholicity(?:_Paperback)?\.pdf|Mere_Catholicity_Logos\.docx'
                           r'|titles/mere-catholicity/|lerins:mere-catholicity\b')


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding='utf-8') as f:
        return f.read()


def tracked(*paths):
    out = subprocess.run(['git', 'ls-files', *paths], capture_output=True, text=True, cwd=ROOT)
    return out.stdout.split()


class TheyGoHome(unittest.TestCase):
    def test_each_is_a_tracked_hand_page(self):
        have = set(tracked('docs'))
        ignore = read('.gitignore')
        for name in HOME_BOUND:
            self.assertIn('docs/' + name, have, name + ' must be committed: the cache would keep an old build')
            self.assertIn('!docs/' + name + '\n', ignore)

    def test_a_cold_load_is_refreshed_home_and_never_indexed(self):
        for name in HOME_BOUND:
            page = read('docs', name)
            self.assertRegex(page, r'<meta http-equiv="refresh" content="0; url=/">', name)
            self.assertRegex(page, r'<meta name="robots" content="noindex', name)
            self.assertNotIn('og:', page, name + ' shares no card')
            self.assertNotIn('nav.js', page, name + ' boots no client')

    def test_a_soft_navigation_takes_the_ordinary_road(self):
        shell = read('app', 'shell.ts')
        self.assertIn("doc.querySelector('.away, [data-noshell]')", shell,
                      'the shell must still refuse a data-noshell document')
        self.assertIn("if (noShell(doc)) throw new Error('noshell');", shell)
        for name in HOME_BOUND:
            self.assertRegex(read('docs', name), r'<body data-noshell>', name)

    def test_nothing_builds_them(self):
        mk = read('Makefile')
        for name in HOME_BOUND:
            self.assertNotIn('../docs/' + name, mk)
        self.assertFalse(os.path.exists(os.path.join(ROOT, 'content', 'logos.html')),
                         'content.py would write docs/logos.html over the hand page')
        self.assertNotRegex(read('librarian', 'works.yml'), r'url:\s*(book|logos|the-book)\.html')
        import page_meta
        for name in HOME_BOUND:  # the in-place rewrite of built pages leaves a door (and its heading) alone
            self.assertIn(name, page_meta.SKIP, name)

    def test_a_cold_cache_is_not_told_by_a_tracked_page(self):
        """workers.yml builds the site when its sentinel page is missing, and a
        tracked page is always there after checkout, so it would never build."""
        wf = read('.github', 'workflows', 'workers.yml')
        m = re.search(r'if \[ ! -f (docs/[\w.-]+) \]; then\s+echo "::notice::site cache miss', wf)
        self.assertIsNotNone(m, 'the cold-cache test in workers.yml moved')
        self.assertFalse(m.group(1) in tracked('docs'), m.group(1) + ' is tracked: the cache miss never shows')


class NothingLinksThem(unittest.TestCase):
    def sources(self):
        """Every hand-written source a served page is made from."""
        files = [p for p in tracked('docs') if p.endswith('.html')
                 and os.path.basename(p) not in HOME_BOUND]
        files += [p for p in tracked('content', 'partials') if p.endswith(('.html', '.md', '.json'))]
        files += ['app/home.ts', 'app/appchrome.ts', 'scripts/nav.yml', 'scripts/sync_index.py',
                  'docs/manifest.webmanifest']
        return files

    def test_no_served_page_or_source_links_them(self):
        hits = []
        for rel in self.sources():
            text = read(rel)
            for m in LINK_RE.finditer(text):
                hits.append(rel + ': ' + m.group(0))
            for m in BOOK_FILES_RE.finditer(text):
                hits.append(rel + ': ' + m.group(0))
            if rel == 'scripts/nav.yml':
                for name in HOME_BOUND:
                    if re.search(r':\s*' + re.escape(name) + r'\s*$', text, re.M):
                        hits.append(rel + ': ' + name)
        self.assertEqual(hits, [], 'a link to a page that only sends the reader home:\n  ' + '\n  '.join(hits))

    def test_the_sitemap_leaves_out_a_noindex_page(self):
        with tempfile.TemporaryDirectory() as d:
            for name, body in (('index.html', '<title>x</title>'),
                               ('credo.html', '<title>Credo</title>'),
                               ('book.html', read('docs', 'book.html'))):
                with open(os.path.join(d, name), 'w', encoding='utf-8') as f:
                    f.write(body)
            was = gen_sitemap.DOCS
            gen_sitemap.DOCS = d
            try:
                gen_sitemap.main()
            finally:
                gen_sitemap.DOCS = was
            with open(os.path.join(d, 'sitemap.xml'), encoding='utf-8') as f:
                xml = f.read()
        self.assertIn('https://merecatholicity.com/credo.html', xml)
        self.assertNotIn('book.html', xml)


if __name__ == '__main__':
    unittest.main()
