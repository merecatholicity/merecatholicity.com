// American Paperbacks' look, as the build needs it: the stylesheet, the browser bar's colour and the
// faces (what each field means is ../../src/look.ts). Change any of it here: the press never reads it.
import type { Look } from "../../src/look.ts";

/** The dark look's page and the light one's, for the browser's bar, and where the choice is kept (mode.ts). */
export const DARK = "#0b1221";
export const LIGHT = "#ffffff";
export const MODE_KEY = "ap-mode";

const caslon = { licence: "america/fonts/libre-caslon-LICENSE", licenceAs: "libre-caslon-OFL.txt" };

export const look: Look = {
  css: "america/src/site.css",
  themeColor: DARK,
  onePage: true,
  head: `try{if(localStorage.getItem("${MODE_KEY}")==="light"){document.documentElement.dataset.mode="light";`
    + `document.querySelector('meta[name="theme-color"]').content="${LIGHT}"}}catch(e){}`,
  faces: [
    { from: "america/fonts/libre-caslon-text-latin-400-normal.woff2", css: "/assets/fonts/caslon-400.woff2", as: "caslon-400",
      ...caslon, preload: true },
    { from: "america/fonts/libre-caslon-text-latin-400-italic.woff2", css: "/assets/fonts/caslon-400-italic.woff2", as: "caslon-400-italic",
      ...caslon },
  ],
};
