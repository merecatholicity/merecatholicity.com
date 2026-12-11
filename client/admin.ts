/* The admin doors and contextual admin profile editor (Admin UI S-D, 2026-12-08,
   docs/architecture/ADMIN_UI.md). LAZY (P2-5, 2026-09-16): its own chunk, fetched
   the first time an admin route or profile admin editor opens; nothing eager binds
   a name from here. Every admin.html screen renders via window.mcViews.admin in
   the lazy app/views/admin*.ts chunk. */
import type { Boot } from './boot';

export function installAdmin(B: Boot) {
  let API: string;
  let annotateProfileMeta: (hash: string, card: HTMLElement) => void;
  let appConfirm: (msg: string, opts: { okLabel?: string; danger?: boolean }, cb: (ok: boolean) => void) => void;
  let attachAuthorPicker: (input: HTMLInputElement, actionLabel?: string) => { hash: () => string };
  let catByKey: (key: string) => ReadonlyArray<string> | undefined;
  let dmTtlChoices: () => ReadonlyArray<[number, string]>;
  let el: (tag: string, cls?: string | null, text?: string | number | null) => HTMLElement;
  let fetchRetry: (url: string, opts: RequestInit | undefined, delays: number[], onRetry?: () => void) => Promise<Response>;
  let fmtBytes: (n: number) => string;
  let go: (href: string, replace?: boolean) => void;
  let mountFaithPicker: (host: HTMLElement, init: { code?: string | null; detail?: unknown; allowClear?: boolean; legend?: string }, onChange: (sel: { code: string; detail: unknown }) => void) => void;
  let profileLimits: () => { nick: number; bio: number; sig: number };
  let profileLinkFields: (host: HTMLElement, links: Record<string, string> | null | undefined, label: string) => () => Record<string, string>;
  let section: HTMLElement;
  let spinStatus: Boot['spinStatus'];
  let stampFresh: () => void;
  let state: { key: string };
  let topicAdminItems: (topic: { id: unknown; title: unknown; sticky?: unknown; locked?: unknown; readonly?: unknown }, curCat: unknown) => HTMLElement[];
  let wallMediaNode: (mediaKey: string, post: unknown) => HTMLElement | null;

  /* The admin kit handed to the Lit admin screens (Admin UI S0, 2026-12-08):
     built here in the lazy admin chunk so docs/comments.js grows 0 bytes. */
  function adminKit() {
    return Object.assign({}, window.mcKit, {
      attachAuthorPicker: attachAuthorPicker,
      annotateProfileMeta: annotateProfileMeta,
      wallMediaNode: wallMediaNode,
      dmTtlChoices: dmTtlChoices,
      fmtBytes: fmtBytes,
      catByKey: catByKey,
      topicAdminItems: topicAdminItems,
      go: go,
      stampFresh: stampFresh,
    });
  }

  function adminScreen(id: string) {
    return window.mcViews!.admin(section, adminKit(), id);
  }

  function viewUsage() {
    return adminScreen('usage');
  }

  function viewAdminHome() {
    return adminScreen('hub');
  }

  function viewAdmins() {
    return adminScreen('admins');
  }

  function viewAudit() {
    return adminScreen('audit');
  }

  function viewIpBans() {
    return adminScreen('ipbans');
  }

  function viewShadowbans() {
    return adminScreen('shadowbans');
  }

  function viewPlatformSettings() {
    var s = new URLSearchParams(location.search).get('settings') || '';
    if (s === 'features') return adminScreen('features');
    if (s === 'comments') return adminScreen('comments');
    if (s === 'media') return adminScreen('media');
    if (s === 'calls') return adminScreen('calls');
    if (s === 'ads') return adminScreen('ads');
    if (s === 'health') return adminScreen('health');
    if (s === 'alerts') return adminScreen('alerts');
    return go('admin.html', true);
  }

  function viewDiscordHooks() {
    return adminScreen('discord');
  }

  function openAdminProfileForm(
    slot: HTMLElement,
    hash: string,
    prof: {
      nick?: string | null;
      bio?: string | null;
      signature?: string | null;
      handle?: string | null;
      links?: Record<string, string> | null;
      faith?: string | null;
      faith_detail?: unknown;
    },
  ) {
    slot.textContent = '';
    function field(label: string, value: string | null | undefined, max: number, tag?: 'input' | 'textarea') {
      slot.appendChild(el('div', 'profile-label', label));
      var inp = el(tag || 'input', 'key-input') as HTMLInputElement | HTMLTextAreaElement;
      if (!tag) (inp as HTMLInputElement).type = 'text';
      inp.value = value || '';
      inp.maxLength = max;
      slot.appendChild(inp);
      return inp;
    }
    var PLIM = profileLimits();
    var nick = field('Nickname', prof.nick, PLIM.nick);
    var nickNote = el('p', 'comments-status', '');
    slot.appendChild(nickNote);
    function checkAdminNick(): string {
      var err = window.mcCore ? window.mcCore.reservedNickError(nick.value) : '';
      nickNote.textContent = err;
      return err;
    }
    nick.addEventListener('input', checkAdminNick);
    var bio = field('Bio', prof.bio, PLIM.bio, 'textarea');
    var sig = field('Signature', prof.signature, PLIM.sig, 'textarea');
    var chosenFaith = String(prof.faith || '');
    var chosenDetail: unknown = prof.faith_detail || null;
    var faithHost = el('div');
    slot.appendChild(faithHost);
    mountFaithPicker(
      faithHost,
      { code: chosenFaith, detail: chosenDetail, allowClear: true, legend: 'Faith declaration' },
      function (sel) {
        chosenFaith = sel.code;
        chosenDetail = sel.detail;
      },
    );
    var handle = field('Profile @handle', prof.handle, window.mcCore!.handleMax) as HTMLInputElement;
    handle.autocapitalize = 'none';
    handle.autocomplete = 'off';
    handle.spellcheck = false;
    var readLinks = profileLinkFields(slot, prof.links, 'Links — clear a field to remove it');
    var avRow = el('label', 'profile-label');
    var avChk = el('input') as HTMLInputElement;
    avChk.type = 'checkbox';
    avRow.appendChild(avChk);
    avRow.appendChild(document.createTextNode(' Remove their avatar'));
    slot.appendChild(avRow);
    var note = el('p', 'comments-status', '');
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    var save = el('button', 'mc-btn mc-btn-p', 'Save profile') as HTMLButtonElement;
    save.type = 'button';
    var cancel = el('button', 'mc-btn mc-btn-g', 'Cancel') as HTMLButtonElement;
    cancel.type = 'button';
    slot.appendChild(save);
    slot.appendChild(document.createTextNode(' '));
    slot.appendChild(cancel);
    slot.appendChild(note);
    cancel.addEventListener('click', function (ev) { ev.preventDefault(); location.reload(); });
    function doSave() {
      save.disabled = true;
      spinStatus(note, 'Saving…');
      fetchRetry(API + '/profile/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: state.key,
          hash: hash,
          nick: nick.value,
          bio: bio.value,
          signature: sig.value,
          faith: chosenFaith,
          faith_detail: chosenDetail,
          handle: handle.value,
          links: readLinks(),
          clear_avatar: avChk.checked,
        }),
      }, [1000])
        .then(function (r) { return r.json() as Promise<{ ok?: boolean; error?: string }>; })
        .then(function (d) {
          if (d.ok) { stampFresh(); location.reload(); return; }
          save.disabled = false;
          note.textContent = 'Could not save profile: ' + (d.error || 'try again');
        })
        .catch(function () {
          save.disabled = false;
          note.textContent = 'Could not save profile — check your connection';
        });
    }
    save.addEventListener('click', function () {
      var nickErr = checkAdminNick();
      if (nickErr) { note.textContent = nickErr; nick.focus(); return; }
      if (avChk.checked) {
        appConfirm(
          'Remove this member’s avatar and save profile changes? The avatar cannot be restored.',
          { okLabel: 'Save profile', danger: true },
          function (ok) { if (ok) doSave(); },
        );
      } else {
        doSave();
      }
    });
  }

  function bind() {
    API = B.API;
    annotateProfileMeta = B.annotateProfileMeta;
    appConfirm = B.appConfirm;
    attachAuthorPicker = B.attachAuthorPicker;
    catByKey = B.catByKey;
    dmTtlChoices = B.dmTtlChoices;
    el = B.el;
    fetchRetry = B.fetchRetry;
    fmtBytes = B.fmtBytes;
    go = B.go;
    mountFaithPicker = B.mountFaithPicker;
    profileLimits = B.profileLimits;
    profileLinkFields = B.profileLinkFields;
    section = B.section;
    spinStatus = B.spinStatus;
    stampFresh = B.stampFresh;
    state = B.state;
    topicAdminItems = B.topicAdminItems;
    wallMediaNode = B.wallMediaNode;
  }
  function run() {
  }
  return { bind, run, exports: { openAdminProfileForm, viewAdminHome, viewAdmins, viewAudit, viewDiscordHooks, viewIpBans, viewPlatformSettings, viewShadowbans, viewUsage } };
}
