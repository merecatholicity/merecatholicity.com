// A link-preview card per title, 1200x630: the cover on Old World Library's deep obsidian ground
// with hammered bronze rules, Cinzel display title, and EB Garamond subtitle and author.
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

const GOLD = "#d4a954";
const CRIMSON = "#9e2f2f";
const INK = "#f2eadc";
const SOFT = "#d5cbb8";

export function cardMaker(root: string, press: Press) {
  const f = (file: string) => readFileSync(join(root, "oldworld/fonts", file));
  const fonts = [
    { name: "Cinzel", data: f("cinzel-500.woff"), weight: 500 as const, style: "normal" as const },
    { name: "Garamond", data: f("garamond-400.woff"), weight: 400 as const, style: "normal" as const },
    { name: "Garamond", data: f("garamond-400-italic.woff"), weight: 400 as const, style: "italic" as const },
  ];

  return async (t: Title, coverJpg: Buffer): Promise<Buffer> => {
    const [w, h] = t.coverSize ?? [1000, 1510];
    const ch = 530, cw = Math.round(ch * w / h);
    const titleSize = t.title.length > 48 ? 38 : t.title.length > 28 ? 46 : 54;
    const subSize = (t.subtitle?.length ?? 0) > 72 ? 25 : 29;
    const cover: Node = { type: "img", props: {
      src: `data:image/jpeg;base64,${coverJpg.toString("base64")}`, width: cw, height: ch,
      style: { borderRadius: 2, border: `1px solid ${GOLD}`, boxShadow: "0 20px 44px rgba(0,0,0,0.72)" } } };
    const rule = el("div", { display: "flex", alignItems: "center", width: 240, margin: "24px 0 20px" },
      el("div", { flex: 1, height: 1, background: GOLD, opacity: 0.65 }),
      el("div", { width: 8, height: 8, background: CRIMSON, border: `1px solid ${GOLD}`, transform: "rotate(45deg)", margin: "0 14px" }),
      el("div", { flex: 1, height: 1, background: GOLD, opacity: 0.65 }));
    const text = el("div", { display: "flex", flexDirection: "column", width: CARD_W - 64 - 72 - cw - 64,
      marginLeft: 64 },
      el("div", { fontFamily: "Cinzel", fontWeight: 500, fontSize: 22, letterSpacing: "0.18em", color: GOLD, marginBottom: 22 },
        press.name.toUpperCase()),
      el("div", { fontFamily: "Cinzel", fontWeight: 500, fontSize: titleSize, lineHeight: 1.12, color: INK },
        t.title),
      ...(t.subtitle ? [el("div", { fontFamily: "Garamond", fontStyle: "italic", fontSize: subSize,
        lineHeight: 1.32, color: SOFT, marginTop: 16 }, t.subtitle)] : []),
      rule,
      el("div", { fontFamily: "Garamond", fontSize: 25, color: SOFT },
        [t.author, saleLink(t) ? "" : "Coming soon"].filter(Boolean).join(" · ")));
    const card = el("div", { width: CARD_W, height: CARD_H, display: "flex", alignItems: "center",
      padding: "0 72px 0 64px",
      backgroundColor: "#100f12",
      backgroundImage: "radial-gradient(circle at 26% 42%, #2a2118 0%, #17151a 48%, #100f12 100%)" },
      cover, text);

    const svg = await satori(card, { width: CARD_W, height: CARD_H, fonts });
    const png = new Resvg(svg, { fitTo: { mode: "width", value: CARD_W }, font: { loadSystemFonts: false } }).render();
    return Buffer.from(jpeg.encode({ data: png.pixels, width: png.width, height: png.height }, 88).data);
  };
}
