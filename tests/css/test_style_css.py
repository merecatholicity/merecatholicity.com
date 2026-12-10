"""Invariants for the committed Tailwind build, docs/style.css.

The site's single stylesheet is compiled by `npm run build:css` (`make css`) from
the Tailwind v4 entry point styles/main.css into the committed, minified,
UNversioned docs/style.css that every page links. These tests read the
ALREADY-BUILT, committed file (they never rebuild — a unit test must not mutate a
tracked artifact) and lock the build's load-bearing choices so a regression that
would otherwise ship silently fails here instead.

The three things most likely to break silently, and what each test guards:

  * source(none) on the utilities import — Tailwind does NOT scan the ~250
    generated corpus pages for class names, so ordinary English words in the
    reading prose ("table", "block", "hidden") never mint spurious utility rules
    and the file stays small. Removing source(none) would balloon the file and
    emit those utilities. Guarded by the absence of `.table{` / `.block{` /
    `.hidden{` / `.flex{` / `.grid{` and by a byte-size ceiling.
  * Preflight is deliberately NOT imported — the site carries its own base reset
    (01-tokens.css / 04-base.css), and importing Preflight would reset the tuned
    reading typography across every generated page. Guarded by the absence of
    Preflight's signature rules.
  * the design tokens survive the build — the hand-authored, UNLAYERED CSS
    (tokens, .prose surface, components) is carried through verbatim. Guarded by
    the presence of the raw `--maroon` token, its light/dark values, and the
    hand-authored surfaces.

Every expected value below was read out of the real committed file (see the
inline notes); the assertions document ACTUAL behavior, not a wish.
"""

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
BUILT = ROOT / "docs" / "style.css"          # committed, minified build output
ENTRY = ROOT / "styles" / "main.css"          # the Tailwind v4 CSS-first entry


def read(path):
    return path.read_text(encoding="utf-8")


class BuildOutputPresent(unittest.TestCase):
    """The committed artifacts we assert against actually exist and are non-trivial."""

    def test_built_stylesheet_exists(self):
        self.assertTrue(BUILT.is_file(), f"missing committed build output: {BUILT}")
        self.assertGreater(len(read(BUILT)), 10_000,
                           "style.css is suspiciously small — a broken/empty build?")

    def test_entry_source_exists(self):
        self.assertTrue(ENTRY.is_file(), f"missing Tailwind entry: {ENTRY}")


class VersionPin(unittest.TestCase):
    """The build header names the Tailwind version, so a silent major bump is visible."""

    def test_header_names_tailwind_v4(self):
        # docs/style.css opens with:
        #   /*! tailwindcss v4.3.5 | MIT License | https://tailwindcss.com */
        css = read(BUILT)
        self.assertIn("tailwindcss v4", css,
                      "expected a Tailwind v4 build header; a major-version bump changed it")

    def test_header_names_exact_pinned_version(self):
        # The exact version currently committed. If a deliberate upgrade lands,
        # this line is the one to update — which is the point: the bump is reviewed.
        css = read(BUILT)
        self.assertIn("tailwindcss v4.3.5", css)


class SourceNoneRegressionGuard(unittest.TestCase):
    """styles/main.css imports the utilities layer with source(none):

        @import "tailwindcss/utilities.css" layer(utilities) source(none);

    so Tailwind does NOT auto-scan content for class names. The generated reading
    corpus is full of English words that are also Tailwind utility names ("table",
    "block", "hidden", ...); without source(none) Tailwind would emit a rule for
    each. These tests fail if that scanning is ever re-enabled.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_entry_still_declares_source_none(self):
        # Lock the CAUSE too, so the guard below has a named reason. The utilities
        # import must carry source(none); dropping it is exactly the regression.
        entry = read(ENTRY)
        self.assertRegex(
            entry,
            r'@import\s+"tailwindcss/utilities\.css"\s+layer\(utilities\)\s+source\(none\)\s*;',
            "styles/main.css must import the utilities layer with source(none)",
        )

    def test_no_spurious_utility_rules_for_corpus_words(self):
        # Each of these is a real Tailwind utility whose class name is also a
        # common English word (or layout name) appearing throughout the prose.
        # With source(none) NONE of them is generated. The exact `.word{` form is
        # the minified utility rule; it cannot false-match the hand-authored
        # `.table-wrap{` / `.table-note{` (different next character).
        for utility in (".table{", ".block{", ".hidden{", ".flex{", ".grid{"):
            self.assertNotIn(
                utility, self.css,
                f"found generated utility rule {utility!r} — has source(none) been removed "
                "from the utilities import? Tailwind is scanning the corpus prose again.",
            )

    def test_hand_authored_table_classes_are_present(self):
        # Sanity floor for the check above: the file is NOT simply devoid of
        # everything table-shaped. The hand-authored .table-wrap / .table-note
        # classes DO ship — proving the absence of `.table{` is meaningful, not
        # an artifact of an empty stylesheet.
        self.assertIn(".table-wrap{", self.css)
        self.assertIn(".table-note{", self.css)

    def test_byte_size_stays_under_ceiling(self):
        # source(none) is what keeps the file small. Removing it — or otherwise
        # letting utility generation balloon — would blow well past this ceiling:
        # Tailwind scanning ~250 pages of corpus prose adds TENS of KB, so the
        # tripwire stays decisive with plenty of room for hand-CSS.
        #
        # The number tracks reality and has been raised deliberately as the
        # hand-authored CSS grew (the original comment said "~63 KB today" long
        # after the file had passed 89 KB — a stale ceiling comment is how a
        # tripwire quietly turns into a nuisance). 2026-09-06: 91.5 KB after the
        # perceived-speed block (skeletons + tap feedback), ceiling 110 KB.
        size = len(self.css)
        self.assertLess(
            size, 110_000,
            f"style.css grew to {size} bytes; a source(none) removal or a utility "
            "explosion is the usual cause of a jump this large.",
        )
        # Guard the other direction loosely too: it should not collapse tiny.
        self.assertGreater(size, 40_000, "style.css shrank unexpectedly — truncated build?")


class BrandTokensSurvive(unittest.TestCase):
    """The hand-authored, UNLAYERED design tokens are carried into the build verbatim.

    Note the asymmetry this documents: the RAW `--maroon` custom property (defined
    in the inlined 01-tokens.css :root block) ships, but the Tailwind @theme
    MAPPING `--color-maroon: var(--maroon)` does NOT — with source(none) no
    utility references it, so Tailwind tree-shakes the whole @theme color ramp out
    of the output. Both facts are locked below.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_raw_maroon_token_light_value(self):
        # From the :root light block: --maroon: #8b1a1a (minified, no spaces).
        self.assertIn("--maroon:#8b1a1a", self.css,
                      "the raw --maroon brand token (light value) did not survive the build")

    def test_raw_maroon_token_dark_override(self):
        # The dark theme lightens the accent for contrast: --maroon: #ef6b6b.
        # Its presence proves the theme-switching token blocks survived too.
        self.assertIn("--maroon:#ef6b6b", self.css,
                      "the dark-mode --maroon override did not survive the build")

    def test_dark_theme_selector_present(self):
        # The reader's explicit dark choice keys on this selector.
        self.assertIn("data-theme=dark", self.css)

    def test_theme_color_mapping_is_tree_shaken_out(self):
        # Consequence of source(none): because no bg-*/text-*/border-* utility is
        # generated, Tailwind emits NO --color-* @theme variables at all. If this
        # ever starts failing, an @source line has begun generating color
        # utilities — a deliberate build change, not a silent one.
        self.assertNotIn("--color-maroon", self.css,
                         "--color-maroon appeared: color utilities are now being generated "
                         "(an @source line was added). Review the build-size impact.")
        self.assertNotIn("--color-", self.css)

    def test_entry_defines_the_theme_mapping(self):
        # The mapping exists in SOURCE (so utilities *could* be turned on per
        # surface later); it is simply tree-shaken from the current output.
        entry = read(ENTRY)
        self.assertIn("--color-maroon: var(--maroon);", entry)


class NoPreflightLeak(unittest.TestCase):
    """Preflight is intentionally NOT imported (styles/main.css imports only the
    theme + utilities layers). These assert the absence of Preflight's most
    distinctive rules — signatures the site's own reset never emits, so their
    absence robustly proves Preflight stayed out.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_no_preflight_html_root_reset(self):
        # Preflight's html/:host rule sets these; the site's reset does not.
        self.assertNotIn("-webkit-text-size-adjust", self.css,
                         "a Preflight html-root reset leaked in")
        self.assertNotIn("tab-size:4", self.css,
                         "a Preflight tab-size reset leaked in")

    def test_no_preflight_button_appearance_reset(self):
        # Preflight normalizes button/input appearance with this grouped selector.
        self.assertNotIn("button,[type=button]", self.css,
                         "a Preflight button-appearance reset leaked in")

    def test_no_preflight_blockquote_figure_margin_reset(self):
        # Preflight zeroes margins on this grouped selector; the site keeps its own
        # reading margins on blockquote/figure, so this signature must be absent.
        self.assertNotIn("blockquote,figure", self.css,
                         "a Preflight margin reset leaked in")


class NoCompileDirectivesLeak(unittest.TestCase):
    """Tailwind at-rules are compile-time directives; none may survive into the
    served CSS (a browser cannot act on them). Their presence would mean the file
    is raw source, not the compiled artifact.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_no_unresolved_at_rules(self):
        for directive in ("@import", "@tailwind", "@source", "source(none)", "@apply"):
            self.assertNotIn(
                directive, self.css,
                f"unresolved {directive!r} in the built CSS — is docs/style.css the "
                "compiled output, or was raw source committed by mistake?",
            )

    def test_hand_authored_surfaces_are_present(self):
        # Positive floor: the compiled file DOES carry the hand-authored surfaces
        # (the .prose reading scope and the reception matrix), so the negatives
        # above are about compilation, not an empty/wrong file.
        self.assertIn(".prose ", self.css)
        self.assertIn("table.reception", self.css)


class SheetOwnsTheScroll(unittest.TestCase):
    """While a sheet is open, the sheet is the only thing that scrolls (2026-09-09).

    The live report, on phones: scrolling the Settings sheet sometimes scrolled
    the page behind it. The source rules are held by tests/js/sheet_lock.test.ts;
    this class proves the BUILD carries them, since a Tailwind/Lightning pass
    that dropped or rewrote them would ship the bug back silently.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_document_lock_rule_survives(self):
        self.assertRegex(self.css, r"html\.mc-sheet-open body\{[^}]*position:fixed",
                         "the html.mc-sheet-open body lock did not survive the build")

    def test_sheet_contains_its_overscroll(self):
        # two sheet blocks (phone + desktop) and the desktop account menu: three
        self.assertGreaterEqual(self.css.count("overscroll-behavior:contain"), 3,
                                "overscroll-behavior: contain is missing from a sheet or menu rule")

    def test_scrim_is_inert_to_touch(self):
        self.assertRegex(self.css, r"\.mc-sheet-scrim\{[^}]*touch-action:none",
                         "the scrim lost touch-action: none in the build")


class DmBubbleIsTheMount(unittest.TestCase):
    """The DM bubble (2026-09-10) is the box the reaction pill and the hover ⌄ hang
    from — both absolutely positioned by the injected DM stylesheet, so the base
    card in main.css must be position: relative or they land in the page."""

    def setUp(self):
        self.css = read(BUILT)

    def test_dm_bubble_is_position_relative(self):
        self.assertRegex(self.css, r"\.dm-msg\{[^}]*position:relative",
                         "the .dm-msg card lost position:relative in the build")

    def test_dm_body_has_no_top_margin(self):
        # No author line since 2026-09-10: the body opens the bubble.
        self.assertRegex(self.css, r"\.dm-msg \.comment-body\{margin-top:0\}")


class SentAndReceivedReadApart(unittest.TestCase):
    """DM bubbles (2026-09-11): mine on the surface tinted with the palette's own
    accent by color-mix, theirs on the neutral surface — so every palette gets a
    distinct, sane pair. The tint rules must survive the build, light and dark."""

    def setUp(self):
        self.css = read(BUILT)

    PALETTES = {
        # selector prefix as the minifier writes it → the pair that block defines
        ':root{': ('#efdfdf', '#af8673'),                                     # paper
        ':root[data-theme=dark]{': ('#442c2f', '#694549'),                    # charcoal
        ':root[data-theme=dark][data-dark=slate]{': ('#412b31', '#654249'),
        ':root[data-theme=dark][data-dark=ink]{': ('#482b27', '#6f443e'),
        ':root[data-theme=light][data-light=mist]{': ('#efdfdf', '#beacb2'),
        ':root[data-theme=light][data-light=sepia]{': ('#ebd6c9', '#be9679'),
    }

    def test_the_light_phone_red_fill_is_retired(self):
        # 2026-09-11: "a harsh red against the white" — light phones take the
        # palette-tinted bubble like everywhere else, with the palette's inks
        self.assertNotRegex(self.css, r"data-theme=light\] \.dm-msg\.dm-mine\{[^}]*background:var\(--accent-fill\)")
        self.assertNotRegex(self.css, r"data-theme=light\] \.dm-msg\.dm-mine[^{]*\{[^}]*color:#fff")

    def test_an_unread_inbox_row_draws_the_eye(self):
        self.assertRegex(self.css, r"\.mc-dot\{[^}]*background:var\(--accent-fill\)")
        self.assertRegex(self.css, r"\.dm-t\.dm-unread\{[^}]*font-weight:700")
        self.assertRegex(self.css, r"\.mc-badge\{[^}]*background:var\(--accent-fill\)")

    def test_every_palette_defines_its_sent_bubble_pair(self):
        for prefix, (bg, rule) in self.PALETTES.items():
            i = self.css.find(prefix)
            self.assertGreater(i, -1, "palette block missing: " + prefix)
            block = self.css[i:self.css.find('}', i)]
            self.assertIn('--bubble-mine:' + bg, block, prefix + ' lost its --bubble-mine')
            self.assertIn('--bubble-mine-rule:' + rule, block, prefix + ' lost its --bubble-mine-rule')

    def test_mine_reads_the_tokens_never_color_mix(self):
        # the minifier writes a color-mix fallback from its FIRST color, which
        # would paint a bubble solid maroon in a browser without color-mix
        self.assertRegex(self.css, r"\.dm-msg\.dm-mine\{[^}]*background:var\(--bubble-mine,var\(--cream\)\)")
        self.assertNotRegex(self.css, r"\.dm-msg\.dm-mine\{[^}]*color-mix")

    def test_theirs_stays_neutral(self):
        self.assertRegex(self.css, r"\.dm-msg\{[^}]*background:var\(--surface\)")
        self.assertRegex(self.css, r"\.dm-msg:not\(\.dm-mine\)\{[^}]*background:var\(--cream-2\)")

    def test_the_librarian_takes_the_same_pair(self):
        self.assertRegex(self.css, r"\.merecat-log \.merecat-msg\.you\{[^}]*background:var\(--bubble-mine,var\(--cream\)\)")


class PhonesShowNoFooterAndAboutIsADialog(unittest.TestCase):
    """Phones show no footer except on the home tab (2026-09-11): the footer's
    information lives in Settings → About, a themed dialog that keeps the
    overlay's three layers. Both must survive the build."""

    def setUp(self):
        self.css = read(BUILT)

    def test_phone_footer_rule_survives(self):
        # the build merges equal declarations into one selector list, so the rule
        # may be followed by siblings (2026-09-17: the pre-shell rules joined it)
        self.assertRegex(self.css, r'body\.mc-app:not\(\[data-mc-tab="?home"?\]\) mc-footer[^{]*\{display:none\}',
                         "the phone rule hiding mc-footer off the home tab did not survive the build")

    def test_desktop_footer_base_rule_survives(self):
        self.assertIn("mc-footer{display:block}", self.css)

    def test_dialog_scrim_is_inert_and_contained(self):
        self.assertRegex(self.css, r"\.mc-dialog-scrim\{[^}]*touch-action:none")
        self.assertRegex(self.css, r"\.mc-dialog-scrim\{[^}]*overscroll-behavior:contain")
        self.assertRegex(self.css, r"\.mc-dialog\{[^}]*user-select:text")


class NothingScrollsSideways(unittest.TestCase):
    """No page pans sideways on a phone (2026-09-09).

    The owner's report: many pages — the Bible, the articles — scrolled
    horizontally in the installed app. html{overflow-x:hidden} stops a
    scrollbar, not iOS's panning of an over-wide body. A phone-width sweep of
    the built site found three sources, each fixed at its root in
    styles/main.css; this class proves the build carries the fixes.
    """

    def setUp(self):
        self.css = read(BUILT)

    def test_body_clips_sideways_and_pads_by_variable(self):
        # the net under everything, and the padding the edge-to-edge rule mirrors
        body = re.search(r"(?:^|})body\{([^}]*)}", self.css)
        self.assertIsNotNone(body, "no body rule in the build")
        self.assertIn("overflow-x:clip", body.group(1), "the body no longer clips horizontal overflow")
        self.assertIn("--page-pad:1rem", body.group(1), "the body's inline padding is no longer a variable")
        self.assertIn("padding:1.25rem var(--page-pad) 3rem", body.group(1))
        self.assertIn("--page-pad:.8rem", self.css, "the phone override of --page-pad is gone")

    def test_edge_to_edge_article_pulls_out_by_the_body_padding(self):
        # was a hard -1rem against a 0.8rem phone padding: 3px of sideways scroll on every article
        self.assertIn("margin-inline:calc(-1 * var(--page-pad))", self.css,
                      "the art-backed article must pull out by the body's OWN padding, not a guess")
        self.assertNotRegex(self.css, r"main\.prose[^{]*\{[^}]*margin-inline:-1rem",
                            "the hard -1rem edge-to-edge margin is back")

    def test_reading_column_breaks_unbreakable_runs(self):
        # dotted leaders, run-together Greek, rows of '=', a ratio string: all wider than a phone
        self.assertRegex(self.css, r"main\.prose\{[^}]*overflow-wrap:break-word",
                         "main.prose must carry overflow-wrap:break-word (inherited by every paragraph and footnote)")

    def test_bible_bar_wraps_and_the_find_box_shrinks(self):
        self.assertRegex(self.css, r"\.bible-bar\{[^}]*flex-wrap:wrap", "the Bible bar must wrap")
        self.assertRegex(self.css, r"\.bp-row\{[^}]*flex-wrap:wrap", "the player row must wrap")
        find = re.search(r"\.bible-find\{([^}]*)}", self.css)
        self.assertIsNotNone(find, "no .bible-find rule in the build")
        self.assertIn("max-width:100%", find.group(1))
        self.assertIn("flex:", find.group(1), "the find box must be allowed to shrink")
        # and the reader's own injected copy of the rule agrees (it is injected
        # later and wins on equal specificity)
        reader = read(ROOT / "pagejs" / "bible-reader.ts")
        self.assertRegex(reader, r"\.bible-find\{[^}]*flex:1 1 11em;max-width:100%",
                         "pagejs/bible-reader.ts injects a .bible-find rule that no longer lets it shrink")


class AHoldPicksAMessageNeverAWord(unittest.TestCase):
    """On a phone (2026-09-11) the app bar and the tab bar are never selectable
    text: iOS anchors a long-press selection in the nearest selectable text, so
    a hold on a DM bubble beside them would seed a selection there and extend
    it. The chat screen's own rule rides the DM client's injected block
    (tests/js/dm_actions.test.ts); this is the stylesheet's half."""

    def setUp(self):
        self.css = read(BUILT)

    def test_phone_chrome_is_not_selectable_under_hover_none(self):
        # the build merges the phone chrome's rule with .comment's (2026-09-12): one selector list
        self.assertRegex(self.css, r"\(hover:\s*none\)[^{]*\{[^}]*\.mc-appbar,\s*mc-tabbar,\s*\.mc-tabbar(?:,\s*\.comment)?\{[^}]*user-select:none",
                         "the app bar / tab bar lost their user-select:none under (hover: none)")


class AHoldPicksAPostNeverAWord(unittest.TestCase):
    """On a phone (2026-09-12) a post — a board post, an article-page comment,
    a feed post or comment — is not selectable text either: the shared
    press-and-hold surface opens over it, and a hold that seeds a selection
    under the finger is the DM's 2026-09-11 lesson. Its fields stay text."""

    def setUp(self):
        self.css = read(BUILT)

    def test_posts_are_not_selectable_under_hover_none_but_their_fields_are(self):
        self.assertRegex(self.css, r"\(hover:\s*none\)[^{]*\{[^}]*\.comment\{[^}]*user-select:none",
                         ".comment lost its user-select:none under (hover: none)")
        self.assertRegex(self.css, r"\.comment textarea,\s*\.comment input\{[^}]*user-select:text",
                         "the fields inside a post must stay selectable text")


class SixEqualTabsInTheBottomBar(unittest.TestCase):
    """The bottom bar is six equal tabs (2026-09-11, the owner's ask): Community
    is no longer a raised hero, and no tab may steal its neighbours' width.

    What breaks silently: `flex: 1` alone keeps the default `min-width: auto`, so
    the longest label ("Community", 61px) refuses to shrink and the bar goes
    crooked on a narrow phone — 61px against 49px at a 320px device width, with
    nothing red anywhere. The label must also never wrap: a second line breaks
    the bar's fixed height."""

    def setUp(self):
        self.css = read(BUILT)

    def test_every_tab_is_an_equal_slot_that_may_shrink(self):
        tab = re.search(r"\.mc-tab\{([^}]*)}", self.css)
        self.assertIsNotNone(tab, "no .mc-tab rule in the build")
        self.assertIn("flex:1 1 0", tab.group(1), "the tabs must share the bar equally, from a zero basis")
        self.assertIn("min-width:0", tab.group(1), "without this the widest label eats its neighbours' width")

    def test_the_label_scales_and_never_wraps(self):
        lbl = re.search(r"\.mc-tab-lbl\{([^}]*)}", self.css)
        self.assertIsNotNone(lbl, "no .mc-tab-lbl rule in the build")
        self.assertIn("white-space:nowrap", lbl.group(1))
        self.assertIn("text-overflow:ellipsis", lbl.group(1), "clip the longest word, never wrap it")
        self.assertRegex(self.css, r"\.mc-tab\{[^}]*font-size:clamp\(",
                         "the label size must follow the viewport so it fits the slot on a narrow phone")

    def test_the_raised_hero_is_gone(self):
        self.assertNotIn("mc-tab-hero", self.css,
                         "the raised centre hero came back — six equal tabs is the rule")


class PreShellPaint(unittest.TestCase):
    """The first paint on a phone, before the shell mounts (2026-09-17).

    What breaks silently: a phone painting the PLAIN SITE — a page title, the
    desktop footer's link rows, no bars — for as long as app.js takes on a cold
    cache, and then the shell replacing all three at once. Nothing turns red;
    the reader just sees the page change identity, which is what the owner
    reported as "a flash like an extra page reload". The rules below dress the
    page as the app until `body.mc-app` exists, and they must stay gated on
    `html:not(.mc-noapp)` so the ?app=0 reader keeps the plain site."""

    def setUp(self):
        self.css = read(BUILT)
        self.nav = read(ROOT / "pagejs" / "nav.ts")

    def test_the_page_title_and_the_static_footer_wait_for_the_shell(self):
        self.assertRegex(self.css, r"html:not\(\.mc-noapp\) body:not\(\.mc-app\)>footer",
                         "the static footer must not paint before the shell decides")
        self.assertRegex(self.css, r"html:not\(\.mc-noapp\) body:not\(\.mc-app\) main\.prose>\.home-title",
                         "nor the page title the app bar replaces")

    def test_both_bars_hold_their_place_from_the_first_frame(self):
        self.assertRegex(self.css, r"html:not\(\.mc-noapp\):not\(\.mc-bars\) body:not\(\.mc-app\):before",
                         "the app bar's surface must hold its place until the real bar stands")
        self.assertRegex(self.css, r"html:not\(\.mc-noapp\):not\(\.mc-bars\) body:not\(\.mc-app\):after",
                         "and the tab bar's")
        strips = re.search(r"html:not\(\.mc-noapp\):not\(\.mc-bars\) body:not\(\.mc-app\):before,html:not\(\.mc-noapp\):not\(\.mc-bars\) body:not\(\.mc-app\):after\{([^}]*)}", self.css)
        self.assertIsNotNone(strips, "the two placeholders share one rule")
        self.assertIn("position:fixed", strips.group(1))
        self.assertIn("background:var(--surface)", strips.group(1), "the bars' own surface, not a guess")
        self.assertIn("pointer-events:none", strips.group(1), "a placeholder must never take a press")
        self.assertRegex(strips.group(1), r"content:(''|\"\")",
                         "an empty box: a placeholder that painted a guessed title or tab label would be a second lie")
        self.assertRegex(self.css, r"--mc-appbar-h.*?--mc-tabbar-h|--mc-tabbar-h", "the bars' heights are the tokens'")

    def test_the_plain_site_latch_marks_itself_at_once(self):
        self.assertIn("classList.add('mc-noapp')", self.nav,
                      "nav.js must mark the ?app=0 reader, or the app dress never comes off for them")
        self.assertRegex(self.nav, r"localStorage\.getItem\('mc-app'\) === '0'\) document\.documentElement\.classList\.add\('mc-noapp'\)")


class DesktopPreShellPaint(unittest.TestCase):
    """The same first paint on a desktop (2026-10-10).

    What breaks silently: layout shift. body.mc-app pads the content clear of
    the fixed deskbar and the left rail, and when nothing held those lanes
    before the shell, every line on the screen slid down and right the frame
    app.js landed. Nothing looked broken to a person on a fast machine;
    Lighthouse's desktop run measured CLS 0.200 on Home and scored 91. Each rule
    below is one thing that moved."""

    def setUp(self):
        self.css = read(BUILT)
        self.nav = read(ROOT / "pagejs" / "nav.ts")

    def test_the_body_holds_the_bars_lanes_before_the_shell(self):
        lanes = re.search(r"html:not\(\.mc-noapp\) body:not\(\.mc-app\)\{([^}]*)}", self.css)
        self.assertIsNotNone(lanes, "the pre-shell body must reserve the bars' lanes")
        self.assertIn("padding-top:calc(var(--mc-deskbar-h) + .4rem)", lanes.group(1),
                      "the same headroom body.mc-app gives the deskbar")
        self.assertIn("padding-left:calc(var(--mc-sidebar-w) + 1.5rem)", lanes.group(1),
                      "the same lane body.mc-app.mc-sb-wide gives the rail (the default)")
        self.assertIn("body.mc-app{padding-top:calc(var(--mc-deskbar-h) + .4rem)}", self.css,
                      "and that is the shell's own headroom; change one, change both")
        self.assertIn("body.mc-app.mc-sb-wide{padding-left:calc(var(--mc-sidebar-w) + 1.5rem)}", self.css,
                      "and the shell's own lane")

    def test_a_collapsed_rail_is_marked_before_the_shell(self):
        self.assertRegex(self.css, r"html\.mc-sb-icons:not\(\.mc-noapp\) body:not\(\.mc-app\)\{padding-left:calc\(var\(--mc-sidebar-min\) \+ 1\.5rem\)}")
        self.assertRegex(self.nav, r"localStorage\.getItem\('mc-sidebar'\) === 'icons'\) document\.documentElement\.classList\.add\('mc-sb-icons'\)",
                         "nav.js marks the collapsed rail at once, as it marks mc-noapp")

    def test_the_deskbar_surface_holds_its_place(self):
        bar = re.search(r"html:not\(\.mc-noapp\) body:not\(\.mc-app\):after\{([^}]*)}", self.css)
        self.assertIsNotNone(bar)
        self.assertIn("position:fixed", bar.group(1))
        self.assertIn("height:var(--mc-deskbar-h)", bar.group(1))
        self.assertIn("pointer-events:none", bar.group(1), "a placeholder must never take a press")
        self.assertRegex(bar.group(1), r"content:(''|\"\")", "an empty box, as on the phone")

    def test_the_title_is_where_the_shell_puts_it(self):
        self.assertRegex(self.css, r"html:not\(\.mc-noapp\) body:not\(\.mc-app\) main\.prose>\.home-title[^{]*\{clip:",
                         "the title is visually hidden from the first frame, as the shell hides it")

    def test_the_home_launcher_is_one_width_in_every_state(self):
        self.assertRegex(self.css, r"@media \(min-width:992px\)\{\.mc-home\{max-width:none}",
                         "keyed on main.mc-app-home, the grid reflowed under the reader when mountHome ran")


class SocialAppVocabulary(unittest.TestCase):
    """Slice S0 of the social UI (docs/architecture/SOCIAL_UI.md): the closed mc-* vocabulary
    and the mapped hooks that give TODAY's markup the app look with no JS.

    What breaks silently: a link underlined in a list (the 2000s-forum look), a second
    competing pager or card definition left in the cascade (the later one quietly wins, and
    the look depends on source order), a hex literal or an `!important` creeping into the
    vocabulary, an emoji painted through `::before`, a slice marker deleted so S1-S3 have
    nowhere to put their CSS.
    """

    def setUp(self):
        self.css = read(BUILT)
        self.src = read(ENTRY)
        i = self.src.find("The social app's vocabulary")
        self.assertGreater(i, -1, "the S0 vocabulary block is gone from styles/main.css")
        self.block = self.src[i:]

    def test_anchors_underline_only_in_member_written_rich_text(self):
        # D-B4: the link is the key — richtext marks every link it makes a.body-link
        self.assertIn("section.comments.board a{text-decoration:none}", self.css)
        self.assertIn("section.comments.board a.body-link{text-decoration:underline}", self.css)

    def test_the_retired_site_menu_is_gone_but_its_net_stays(self):
        self.assertNotIn("nav.site .nav-list", self.css)
        self.assertIn("nav.site{display:none!important}", self.css, "the net under the retired menu must stay")

    def test_one_pager_one_definition(self):
        self.assertEqual(self.css.count(".board-pages a{"), 1, "a second .board-pages a rule is back in the cascade")
        self.assertEqual(len(re.findall(r"(?:^|})\.board-pages\{", self.css)), 1)

    def test_the_vocabulary_is_present(self):
        for sel in (".mc-btn", ".mc-btn-p", ".mc-btn-s", ".mc-btn-g", ".mc-btn-i", ".mc-card", "a.mc-row",
                    ".mc-row-lead", ".mc-row-main", ".mc-row-t", ".mc-row-s", ".mc-row-end", ".mc-row-go",
                    ".mc-up", ".mc-head", ".mc-seg", ".mc-badge", ".mc-tag", ".mc-dot", ".mc-av", ".mc-av-ph",
                    ".mc-search", ".mc-empty", ".wall-who", ".mc-note", ".mc-list"):
            self.assertIn(sel, self.css, sel + " is missing from the build")

    def test_today_s_hooks_are_mapped_onto_it(self):
        # primary / secondary / icon / ghost, and retryTpl's anchor — all in the one rule
        self.assertRegex(self.css, r"\.mc-btn,a\.mc-retry,section\.comments\.board :is\(\.btn-anon,\.btn-attach,\.btn-preview\),section\.comments\.board \.btn-send:not\(")
        # and the rows: the room tile and the topic row ARE rows
        self.assertRegex(self.css, r"\.board-cat,\.board-topic,\.mc-row\{[^}]*display:flex")
        self.assertRegex(self.css, r"\.board-cats,\.board-topics,\.mc-list\{[^}]*overflow:hidden")

    def test_a_button_has_no_hover_lift(self):
        self.assertRegex(self.css, r"\.mc-btn:hover,[^{]*\{[^}]*transform:none")

    def test_no_hex_and_no_important_in_the_vocabulary(self):
        body = re.sub(r"/\*.*?\*/", "", self.block, flags=re.S)
        self.assertNotRegex(body, r"#[0-9a-fA-F]{3,8}\b", "the vocabulary uses existing tokens only")
        self.assertNotIn("!important", body)

    def test_an_empty_state_has_no_emoji_and_a_group_head_no_caps(self):
        self.assertNotRegex(self.css, r"\.mc-empty::?before\{[^}]*content:attr\(")
        self.assertNotIn("attr(data-ico)", self.css)
        head = re.search(r"\.board-group-head\{([^}]*)}", self.css)
        self.assertIsNotNone(head)
        self.assertNotIn("uppercase", head.group(1))
        self.assertNotIn("letter-spacing", head.group(1))

    def test_the_screen_title_is_visually_hidden_on_both_breakpoints(self):
        self.assertRegex(self.css, r"\.mc-screen-title\{[^}]*clip:rect\(0 0 0 0\)")
        self.assertNotRegex(self.css, r"\.mc-screen-title\{[^}]*display:block")

    def test_widths_follow_the_shells_tab(self):
        self.assertRegex(self.css, r"body\[data-mc-tab=feed\] section\.board,body\[data-mc-tab=profile\] section\.board,body\[data-mc-tab=messages\] section\.board\{max-width:42rem}")
        self.assertIn("body[data-mc-tab=community] section.board{max-width:56rem}", self.css)

    def test_the_rail_is_sans_serif(self):
        self.assertRegex(self.css, r"mc-settings,mc-sidebar,[^{]*\{font-family:var\(--font-sans\)")

    def test_a_signature_is_hidden_on_posts(self):
        self.assertIn(".comment>.comment-sig{display:none}", self.css)

    def test_legacy_rules_and_slice_markers_are_retired(self):
        for n in (1, 2, 3):
            self.assertNotIn(f"/* social:S{n} */", self.src)
        for retired in (".comment-admin{", ".board-locked{", ".board-audit-link{", ".topic-pages{",
                        ".dm-unread-badge{", ".board-topic.dm-row-unread{", ".board-topic-head .comments-rss",
                        ".board-crumb"):
            self.assertNotIn(retired, self.css, retired + " should be retired from the build")
        for m in re.finditer(r"([^{};]*:hover[^{};]*)\{([^}]*text-decoration:underline[^}]*)\}", self.css):
            self.assertNotRegex(m.group(1), r"\.(?:board|wall|comment|user|identity)-",
                                f"social selector underlines on hover: {m.group(1)}")

    def test_the_four_hand_pages_carry_their_tab_for_the_first_paint(self):
        # S5: widths are right before app.js arrives; the shell's stamp then agrees
        for page, tab in (("feed", "feed"), ("community", "community"), ("messages", "messages"), ("profile", "profile")):
            html = read(ROOT / "docs" / f"{page}.html")
            self.assertIn(f'<body data-mc-tab="{tab}">', html, page + ".html lost its data-mc-tab")


if __name__ == "__main__":
    unittest.main()
