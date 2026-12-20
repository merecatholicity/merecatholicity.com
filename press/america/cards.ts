// A link-preview card per title, 1200x630: the cover on the dark look's night blue, beside
// the house's name, the title, the subtitle and the author. The build makes one for
// every entry in content/titles.json, so a new book needs nothing beyond its entry and its cover.
//
// A cover alone is a poor preview: it is portrait, and X, Facebook, iMessage and Discord crop
// a large card to about 1.91:1, which leaves a strip across its middle.
//
// satori lays the card out (text set from the font files given, never the system's) and resvg
// paints it; jpeg-js encodes it, since a PNG of a cover runs past what WhatsApp will show.
// Nothing reads the clock or the machine's fonts, so the same sources give the same bytes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import jpeg from "jpeg-js";
import { saleLink, type Press, type Title } from "../src/types.ts";

export const CARD_W = 1200;
export const CARD_H = 630;

type Node = { type: string; props: { style?: Record<string, string | number>; src?: string;
  width?: number; height?: number; children?: (Node | string)[] | Node | string } };
const el = (type: string, style: Record<string, string | number>, ...children: (Node | string)[]): Node =>
  ({ type, props: { style, children } });

/** The palette of src/site.css's dark look, and its one face, Caslon (america/fonts). */
const GOLD = "#d8b061";
const INK = "#f5eddf";
const SOFT = "#ded6c8";

export function cardMaker(root: string, press: Press) {
  const font = (file: string) => readFileSync(join(root, "america/fonts", `libre-caslon-text-latin-400-${file}.woff`));
  const fonts = [
    { name: "Caslon", data: font("normal"), weight: 400 as const, style: "normal" as const },
    { name: "Caslon", data: font("italic"), weight: 400 as const, style: "italic" as const },
  ];

  return async (t: Title, coverJpg: Buffer): Promise<Buffer> => {
    // The cover's height fills the card less its margins; its width keeps the cover's ratio.
    const [w, h] = t.coverSize ?? [1000, 1510];
    const ch = 530, cw = Math.round(ch * w / h);
    const titleSize = t.title.length > 40 ? 44 : t.title.length > 22 ? 52 : 62;
    const subSize = (t.subtitle?.length ?? 0) > 70 ? 26 : 30;
    const cover: Node = { type: "img", props: {
      src: `data:image/jpeg;base64,${coverJpg.toString("base64")}`, width: cw, height: ch,
      style: { borderRadius: 4, boxShadow: "0 18px 40px rgba(0,0,0,0.65)" } } };
    const rule = el("div", { display: "flex", alignItems: "center", width: 220, margin: "26px 0 22px" },
      el("div", { flex: 1, height: 1, background: GOLD, opacity: 0.7 }),
      el("div", { width: 6, height: 6, borderRadius: 3, background: GOLD, margin: "0 12px" }),
      el("div", { flex: 1, height: 1, background: GOLD, opacity: 0.7 }));
    // The text takes what the cover and the margins leave, and wraps inside it.
    const text = el("div", { display: "flex", flexDirection: "column", width: CARD_W - 64 - 72 - cw - 64,
      marginLeft: 64 },
      el("div", { fontFamily: "Caslon", fontSize: 30, color: GOLD, marginBottom: 26 },
        press.name),
      el("div", { fontFamily: "Caslon", fontSize: titleSize, lineHeight: 1.08, color: INK },
        t.title),
      ...(t.subtitle ? [el("div", { fontFamily: "Caslon", fontStyle: "italic", fontSize: subSize,
        lineHeight: 1.3, color: SOFT, marginTop: 18 }, t.subtitle)] : []),
      rule,
      el("div", { fontFamily: "Caslon", fontSize: 26, color: SOFT },
        [t.author, saleLink(t) ? "" : "Coming soon"].filter(Boolean).join(" · ")));
    const card = el("div", { width: CARD_W, height: CARD_H, display: "flex", alignItems: "center",
      padding: "0 72px 0 64px",
      backgroundColor: "#0b1221",
      backgroundImage: "radial-gradient(circle at 30% 45%, #24324f 0%, #131d31 45%, #0b1221 100%)" },
      cover, text);

    const svg = await satori(card, { width: CARD_W, height: CARD_H, fonts });
    const png = new Resvg(svg, { fitTo: { mode: "width", value: CARD_W }, font: { loadSystemFonts: false } }).render();
    return Buffer.from(jpeg.encode({ data: png.pixels, width: png.width, height: png.height }, 88).data);
  };
}
