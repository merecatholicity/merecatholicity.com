// American Paperbacks' look, as the build needs it: the stylesheet, the browser bar's colour and the
// faces (what each field means is ../../src/look.ts). Change any of it here: the press never reads it.
import type { Look } from "../../src/look.ts";

/** The page's ground in dark and in light, for the browser's bar, and where a reader's choice is kept (mode.ts). */
export const DARK = "#0b1221";
export const LIGHT = "#ffffff";
export const MODE_KEY = "ap-mode";

const caslon = { licence: "america/fonts/libre-caslon-LICENSE", licenceAs: "libre-caslon-OFL.txt" };

export const look: Look = {
  css: "america/src/site.css",
  themeColor: LIGHT,
  onePage: true,
  // Before the first paint: the reader's own choice if they have made one, else what their device asks for;
  // and the drawings' pencils wait to near the screen (src/cutfilm.ts), which a page without scripts never asks.
  head: `document.documentElement.classList.add("lazy-art");`
    + `(function(m){try{m=localStorage.getItem("${MODE_KEY}")||m}catch(e){}`
    + `if(m==="dark"){document.documentElement.dataset.mode=m;document.querySelector('meta[name="theme-color"]').content="${DARK}"}`
    + `})(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")`,
  faces: [
    { from: "america/fonts/libre-caslon-text-latin-400-normal.woff2", css: "/assets/fonts/caslon-400.woff2", as: "caslon-400",
      ...caslon, preload: true },
    { from: "america/fonts/libre-caslon-text-latin-400-italic.woff2", css: "/assets/fonts/caslon-400-italic.woff2", as: "caslon-400-italic",
      ...caslon },
  ],
};
