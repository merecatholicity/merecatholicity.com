// One worker, two domains (2026-12-20): the host a reader typed picks the storefront. lerinspress.com,
// the press's own since 2026-12-21, gets dist/; americanpaperbacks.com gets the site scripts/mount.ts
// put under dist/_america/, at its own root. press.merecatholicity.com, the press's address before,
// is printed in the books: its pages redirect to the same page here, for good. The pictures, the scripts and the cards stand under names
// that hold one file for both hosts, and never reach this code (wrangler.jsonc, run_worker_first).
// The default export is the only one: the runtime refuses a worker that exports a plain value.

import { MOUNT, MOUNT_OLDWORLD } from "./cut.ts";

interface Env { ASSETS: { fetch(request: Request): Promise<Response> } }

const PRESS = "lerinspress.com";
const WAS = "press.merecatholicity.com";
const AMERICA = "americanpaperbacks.com";
const OLDWORLD = "oldworldlibrary.com";

/** What merecatholicity.com's zone rule sets on the press (terraform/rulesets.tf), here because that
 *  rule does not reach another zone: only what is enforced there, and HSTS for this host alone. */
const HEADERS: Record<string, string> = {
  "Content-Security-Policy": "form-action 'self' https://contact-api.merecatholicity.com; base-uri 'none'; object-src 'none'; frame-ancestors 'self'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === `www.${AMERICA}` || url.hostname === `www.${PRESS}` || url.hostname === `www.${OLDWORLD}`) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.href, 301);
    }
    if (url.hostname === WAS) return Response.redirect(`https://${PRESS}${url.pathname}${url.search}`, 301);
    if (url.hostname === AMERICA && url.pathname.startsWith("/collections/"))
      return Response.redirect(`https://${AMERICA}/#books`, 301);
    if (url.hostname === OLDWORLD && url.pathname.startsWith("/collections/"))
      return Response.redirect(`https://${OLDWORLD}/#books`, 301);
    const hidden = url.pathname === MOUNT || url.pathname.startsWith(`${MOUNT}/`)
      || url.pathname === MOUNT_OLDWORLD || url.pathname.startsWith(`${MOUNT_OLDWORLD}/`);
    const prefix = url.hostname === AMERICA ? MOUNT : url.hostname === OLDWORLD ? MOUNT_OLDWORLD : "";
    url.pathname = prefix + (hidden ? "/no-such-page" : url.pathname);
    const found = await env.ASSETS.fetch(new Request(url, request));
    const answer = new Response(found.body, found);
    for (const [k, v] of Object.entries(HEADERS)) answer.headers.set(k, v);
    const to = answer.headers.get("Location");
    if (to) {
      const at = new URL(to, url);
      if (prefix && at.pathname.startsWith(`${prefix}/`)) answer.headers.set("Location", at.pathname.slice(prefix.length) + at.search);
    }
    return answer;
  },
};
