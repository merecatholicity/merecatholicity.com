// American Paperbacks' look, as the build needs it: the stylesheet, the browser bar's colour and the
// faces (what each field means is ../../src/look.ts). Change any of it here: the press never reads it.
import type { Look } from "../../src/look.ts";

export const look: Look = {
  css: "america/src/site.css",
  themeColor: "#0f1113",
  faces: [
    { from: "america/fonts/cinzel-500-subset.woff2", css: "/assets/fonts/cinzel-latin-500-normal.woff2", as: "cinzel-500",
      licence: "node_modules/@fontsource/cinzel/LICENSE", licenceAs: "cinzel-OFL.txt", preload: true, chars: "america/fonts/cinzel-chars.txt" },
  ],
};
