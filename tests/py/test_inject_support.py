"""Tests for the retired static affiliate injector and site-wide affiliate removal."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'scripts'))
import inject_support as m  # noqa: E402

SCAN_DIRS = ('content', 'app', 'client', 'scripts', 'partials')
SCAN_FILES = (
    os.path.join('docs', 'kjv.html'),
    os.path.join('docs', 'douay-rheims.html'),
)
BANNED_MARKERS = (
    'tag=lerinspress-20',
    'rel="sponsored',
    'As an Amazon Associate',
)


class StripDoors(unittest.TestCase):
    def test_strips_fenced_block_cleanly_and_is_idempotent(self):
        page = (
            '<body>\n<main class="prose">\n<header id="title-block-header">\n'
            '<h1>Title</h1>\n</header>\n'
            '<!--mc-door-->\n<aside class="mc-edition">legacy</aside>\n<!--/mc-door-->\n'
            '<nav id="TOC"></nav>\n</main>\n</body>'
        )
        expected = (
            '<body>\n<main class="prose">\n<header id="title-block-header">\n'
            '<h1>Title</h1>\n</header>\n'
            '<nav id="TOC"></nav>\n</main>\n</body>'
        )
        once = m.strip_doors(page)
        self.assertEqual(once, expected)
        self.assertEqual(m.strip_doors(once), once)

    def test_strips_fences_at_edges_without_extra_newlines(self):
        self.assertEqual(m.strip_doors('<!--mc-door-->box<!--/mc-door-->'), '')
        self.assertEqual(m.strip_doors('a<!--mc-door-->box<!--/mc-door-->b'), 'ab')
        self.assertEqual(m.strip_doors('a\n<!--mc-door-->\nbox\n<!--/mc-door-->'), 'a')
        self.assertEqual(m.strip_doors('<!--mc-door-->\nbox\n<!--/mc-door-->\nb'), 'b')

    def test_leaves_unfenced_pages_byte_identical(self):
        samples = (
            '',
            '<html>\r\n<body><p>Plain text</p></body>\r\n</html>',
            '<main><h1>Confessions</h1>\n<p>Body</p></main>\n',
        )
        for sample in samples:
            self.assertEqual(m.strip_doors(sample), sample)


class NoAffiliateLeftovers(unittest.TestCase):
    def test_zero_affiliate_markers_outside_press(self):
        hits = []
        targets = []
        for d in SCAN_DIRS:
            base = os.path.join(m.ROOT, d)
            if not os.path.isdir(base):
                continue
            for dirpath, _, filenames in os.walk(base):
                rel_dir = os.path.relpath(dirpath, m.ROOT)
                if rel_dir == 'press' or rel_dir.startswith('press' + os.sep):
                    continue
                for name in sorted(filenames):
                    targets.append(os.path.join(dirpath, name))
        for rel in SCAN_FILES:
            p = os.path.join(m.ROOT, rel)
            if os.path.isfile(p):
                targets.append(p)

        for path in targets:
            try:
                with open(path, encoding='utf-8') as f:
                    text = f.read()
            except UnicodeDecodeError:
                continue
            rel = os.path.relpath(path, m.ROOT)
            for marker in BANNED_MARKERS:
                if marker in text:
                    hits.append(f'{rel}: found {marker!r}')

        self.assertEqual(hits, [], 'affiliate markers remain outside press/:\n  ' + '\n  '.join(hits))

    def test_affiliate_json_is_retired_notice(self):
        with open(os.path.join(m.ROOT, 'content', 'affiliate.json'), encoding='utf-8') as f:
            data = json.load(f)
        self.assertIn('retired', data)
        self.assertNotIn('books', data)
        self.assertNotIn('lerinspress-20', json.dumps(data))

    def test_board_door_uses_versioned_support_css(self):
        with open(os.path.join(m.ROOT, 'app', 'views', 'board_door.ts'), encoding='utf-8') as f:
            src = f.read()
        self.assertIn("window.mcAsset('support.css')", src)
        self.assertNotIn('support.css?v=', src)


if __name__ == '__main__':
    unittest.main()
