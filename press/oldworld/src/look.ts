// Old World Library's look: Illuminated Folio & Forged Bronze, in obsidian dark and warm vellum light.
import type { Look } from "../../src/look.ts";

/** Obsidian dark ground and warm illuminated vellum light ground, and where the reader's choice is stored. */
export const DARK = "#100f12";
export const LIGHT = "#f6f0e4";
export const MODE_KEY = "owl-mode";

const cinzelLic = { licence: "oldworld/fonts/cinzel-OFL.txt", licenceAs: "cinzel-OFL.txt" };
const garamondLic = { licence: "oldworld/fonts/garamond-OFL.txt", licenceAs: "garamond-OFL.txt" };

export const look: Look = {
  css: "oldworld/src/site.css",
  themeColor: DARK,
  onePage: true,
  // Default to obsidian dark when no choice is stored unless device explicitly asks for light;
  // wait: honor device preference cleanly so dark-mode systems get obsidian immediately and light systems get vellum,
  // matching mode.ts and press_split.test.ts.
  head: `(function(m){try{m=localStorage.getItem("${MODE_KEY}")||m}catch(e){}`
    + `if(m==="dark"){document.documentElement.dataset.mode=m;document.querySelector('meta[name="theme-color"]').content="${DARK}"}`
    + `else{document.querySelector('meta[name="theme-color"]').content="${LIGHT}"}`
    + `})(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark")`,
  faces: [
    { from: "oldworld/fonts/cinzel-500.woff2", css: "/assets/fonts/cinzel-500.woff2", as: "cinzel-500",
      ...cinzelLic, preload: true },
    { from: "oldworld/fonts/cinzel-400.woff2", css: "/assets/fonts/cinzel-400.woff2", as: "cinzel-400",
      ...cinzelLic },
    { from: "oldworld/fonts/garamond-400.woff2", css: "/assets/fonts/garamond-400.woff2", as: "garamond-400",
      ...garamondLic, preload: true },
    { from: "oldworld/fonts/garamond-400-italic.woff2", css: "/assets/fonts/garamond-400-italic.woff2", as: "garamond-400-italic",
      ...garamondLic },
  ],
};
