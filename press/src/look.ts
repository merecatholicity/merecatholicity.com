// What the build needs to know of a site's look beyond its pages: its stylesheet, its browser bar's
// colour and its faces. The press's own; American Paperbacks has its own in america/src/look.ts.

export interface Face {
  /** The file, from press/, and the URL the stylesheet calls it by until the build names it by its hash. */
  from: string; css: string;
  /** Its name under /assets/, before the hash, and its licence, published beside it. */
  as: string; licence: string; licenceAs: string;
  /** Asked for in the head, ahead of the stylesheet's own call. */
  preload?: true;
  /** The characters a cut face holds: a name set in it with another is refused. */
  chars?: string;
}
export interface Look { css: string; themeColor: string; faces: Face[];
  /** A line of script the head runs before the first paint (American Paperbacks' dark or light). */
  head?: string;
  /** Its collections stand on the home page alone, with no page of their own (American Paperbacks). */
  onePage?: true }

export const look: Look = {
  css: "src/press.css",
  themeColor: "#0f1113",
  faces: [
    // The wordmark's face, cut to the characters the press's and the shelves' names use
    // (scripts/subset-cinzel.sh: 6.8 KB, against the whole Latin face's 15).
    { from: "content/fonts/cinzel-500-subset.woff2", css: "/assets/fonts/cinzel-latin-500-normal.woff2", as: "cinzel-500",
      licence: "node_modules/@fontsource/cinzel/LICENSE", licenceAs: "cinzel-OFL.txt", preload: true, chars: "content/fonts/cinzel-chars.txt" },
    // The recommendation shelves' thanks heading's script (Pinyon Script, SIL OFL): its Latin cut
    // alone, fetched only by a page that sets it.
    { from: "node_modules/@fontsource/pinyon-script/files/pinyon-script-latin-400-normal.woff2",
      css: "/assets/fonts/pinyon-script-latin-400-normal.woff2", as: "pinyon-script-400",
      licence: "node_modules/@fontsource/pinyon-script/LICENSE", licenceAs: "pinyon-script-OFL.txt" },
  ],
};
