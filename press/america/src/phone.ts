// A phone (owner, 2026-12-21: "on desktop i want to keep the animations, on mobile i prefer to use the bold
// finished versions of the animations as stills"): a narrow screen, or one driven by touch alone, so a phone
// turned on its side and a tablet count too. There the four drawings that ink on a desktop (the hero, the
// masthead's name, the footer's mark, the strip closing the home page) are their finished ink from the first
// paint, and no film is fetched: the hero's <picture> and site.css choose the ink, hero.ts and cutfilm.ts
// make no player. site.css repeats this query (a stylesheet cannot import it): keep the two the same.
export const PHONE = "(max-width: 720px), (hover: none) and (pointer: coarse)";
