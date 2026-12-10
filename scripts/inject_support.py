#!/usr/bin/env python3
"""Strip any legacy static recommendation fence blocks from built HTML pages.

Live Lérins Press book recommendations are rendered dynamically by the client
ads engine (app/views/board_door.ts + Domain.Ads + /api/comments/ads).
Run at the end of `make html` and `make content` so rebuilt trees never retain
retired static fence blocks."""
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')

FENCE_OPEN = '<!--mc-door-->'
FENCE_CLOSE = '<!--/mc-door-->'
FENCE_RE = re.compile(r'\n?' + re.escape(FENCE_OPEN) + '.*?' + re.escape(FENCE_CLOSE) + r'\n?', re.S)


def strip_doors(page: str) -> str:
    """Remove any legacy <!--mc-door-->...<!--/mc-door--> block, leaving unfenced pages byte-identical."""
    if FENCE_OPEN not in page:
        return page

    def _repl(m: re.Match[str]) -> str:
        txt = m.group(0)
        return '\n' if txt.startswith('\n') and txt.endswith('\n') else ''

    return FENCE_RE.sub(_repl, page)


def main() -> None:
    if not os.path.isdir(DOCS):
        print('inject_support: docs/ missing, nothing to strip')
        return
    stripped = 0
    for name in sorted(os.listdir(DOCS)):
        if not name.endswith('.html'):
            continue
        path = os.path.join(DOCS, name)
        if not os.path.isfile(path):
            continue
        with open(path, encoding='utf-8') as f:
            old = f.read()
        new = strip_doors(old)
        if new != old:
            with open(path, 'w', encoding='utf-8') as f:
                f.write(new)
            stripped += 1
    print(f'inject_support: stripped legacy doors from {stripped} pages')


if __name__ == '__main__':
    main()
