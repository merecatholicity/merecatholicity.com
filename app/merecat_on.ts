/* merecat's master switch, as THIS browser last heard it (2026-12-03).

   The worker's word is /config `merecat.enabled` (app_settings
   `merecat_enabled`, read through Domain.Merecat.switchOnFrom); every
   member-facing merecat road refuses on its own while it is off. This mirror
   is the client's courtesy, for the surfaces that must decide SYNCHRONOUSLY,
   before any fetch, on any page: the Merecat tab in the bottom bar and the
   desktop rail, the "Ask merecat" chip on a selection in a library work, the
   librarian in the @ picker, the library's line about it. A corpus page reads
   no /config (the free-tier budget law), so it goes by the mirror the last
   platform page wrote.

   It stores the server's DECISION ('1' while merecat is on), never the raw
   setting, so there is no polarity here to re-derive; an absent mirror reads
   OFF, which is the kernel's `switchDefault` (tests/js/merecat_on.test.ts
   holds the two together). Dependency-free on purpose: the page scripts
   (pagejs/deeplink.ts) bundle it too. */
export const MERECAT_MIRROR = 'mc-merecat';
export const MERECAT_CHANGE = 'mc-merecat-change';

export function merecatOn(): boolean {
  try { return localStorage.getItem(MERECAT_MIRROR) === '1'; } catch (e) { return false; }
}

/* Write the server's answer; tell the chrome when it changed, so the tab
   appears or vanishes without a reload. */
export function merecatMirror(on: boolean): void {
  const was = merecatOn();
  try {
    if (on) localStorage.setItem(MERECAT_MIRROR, '1');
    else localStorage.removeItem(MERECAT_MIRROR);
  } catch (e) { /* blocked storage: the server still refuses what is off */ }
  if (was !== on) {
    try { document.dispatchEvent(new CustomEvent(MERECAT_CHANGE, { detail: { on } })); } catch (e) { /* no DOM */ }
  }
}
