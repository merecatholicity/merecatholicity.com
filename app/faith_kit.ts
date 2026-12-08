/* Faith declaration drilldown & progressive picker (Domain.FaithDetail), behind
   its own membrane. Imported lazily by client/profile.ts (and via mcKit from
   client/admin.ts and app/appchrome.ts) so its PureScript Array/String/CodePoints
   code lands in its own chunk, never in app.ts / chrome.js / comments.js
   (tests/js/bundle_budget). */
import * as FaithDetail from '../purescript/output/Domain.FaithDetail/index.js';
import * as Maybe from '../purescript/output/Data.Maybe/index.js';

export interface FaithOption { code: string; label: string; hint: string; }
export interface FaithBranchSchema { code: string; label: string; subLabel: string; subs: ReadonlyArray<FaithOption>; }
export interface FaithTraditionSchema {
  code: string;
  label: string;
  branches: ReadonlyArray<FaithBranchSchema>;
  subLabel: string;
  subs: ReadonlyArray<FaithOption>;
  catholicQuestion: string;
  confessions: ReadonlyArray<FaithOption>;
  bcpOptions: ReadonlyArray<FaithOption>;
  hasNote: boolean;
}
export interface FaithConfAnswer { code: string; answer: string; }
export interface FaithRaw {
  tradition: string;
  branch: string;
  sub: string;
  catholic: string;
  confessions: FaithConfAnswer[];
  bcp: string;
  note: string;
}
export interface FaithNormalized {
  ok: boolean;
  code: string;
  detail: FaithRaw;
  hasDetail: boolean;
}
export interface FaithProfileView {
  headline: string;
  subline: string;
  note: string;
}

const faithStr = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export const faithCoerceRaw = (raw: unknown): FaithRaw => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { tradition: '', branch: '', sub: '', catholic: '', confessions: [], bcp: '', note: '' };
  }
  const r = raw as Record<string, unknown>;
  const confessions: FaithConfAnswer[] = [];
  if (Array.isArray(r.confessions)) {
    for (const item of r.confessions) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const cr = item as Record<string, unknown>;
        confessions.push({ code: faithStr(cr.code), answer: faithStr(cr.answer) });
      }
    }
  }
  return {
    tradition: faithStr(r.tradition),
    branch: faithStr(r.branch),
    sub: faithStr(r.sub),
    catholic: faithStr(r.catholic),
    confessions,
    bcp: faithStr(r.bcp),
    note: faithStr(r.note),
  };
};

export const faithSchema: ReadonlyArray<FaithTraditionSchema> = FaithDetail.faithSchema;
export const faithNoteMax: number = FaithDetail.noteMaxLen;
export const faithNormalize = (raw: unknown): FaithNormalized => FaithDetail.normalize(faithCoerceRaw(raw));
export const faithHydrate = (code: string, raw: unknown): FaithRaw =>
  FaithDetail.hydrate(String(code == null ? '' : code))(
    raw && typeof raw === 'object' && !Array.isArray(raw) ? Maybe.Just.create(faithCoerceRaw(raw)) : Maybe.Nothing.value
  );
export const faithProfileView = (code: string, raw: unknown): FaithProfileView =>
  FaithDetail.profileView(String(code == null ? '' : code))(
    raw && typeof raw === 'object' && !Array.isArray(raw) ? Maybe.Just.create(faithCoerceRaw(raw)) : Maybe.Nothing.value
  );

export interface FaithPickerSelection {
  code: string;
  detail: FaithRaw | null;
}

export interface FaithPickerInit {
  code?: string | null;
  detail?: unknown;
  allowClear?: boolean;
  legend?: string;
}

let seq = 0;

function ensureFaithStyles(): void {
  if (document.getElementById('mc-faith-css')) return;
  const st = document.createElement('style');
  st.id = 'mc-faith-css';
  st.textContent = [
    '.mc-fp{min-width:0;}',
    '.mc-fp-head{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:0.4rem;min-width:0;}',
    '.mc-fp-clear{background:transparent;border:0;padding:0;font:inherit;font-size:0.85rem;color:var(--maroon);text-decoration:underline;cursor:pointer;}',
    '.mc-fp-item{min-width:0;}',
    '.mc-fp-drill{margin:0.35rem 0 0.65rem 0.65rem;padding:0.55rem 0.7rem;border-left:2px solid var(--maroon);background:var(--cream-2);border-radius:0 8px 8px 0;display:flex;flex-direction:column;gap:0.55rem;min-width:0;}',
    '.mc-fp-hint{font-size:0.8rem;color:var(--muted);margin:0;}',
    '.mc-fp-sec-lbl{font-size:0.82rem;font-weight:600;color:var(--ink);margin:0 0 0.25rem;}',
    '.mc-fp-chips{display:flex;flex-wrap:wrap;gap:0.35rem;min-width:0;}',
    '.mc-fp-chip{border:1px solid var(--rule);background:transparent;color:var(--ink);border-radius:999px;padding:0.24rem 0.62rem;font-size:0.82rem;cursor:pointer;max-width:100%;text-align:left;line-height:1.25;}',
    '.mc-fp-chip[aria-pressed="true"]{border-color:var(--maroon);background:var(--maroon);color:#fff;}',
    '.mc-fp-qrow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.4rem;min-width:0;}',
    '.mc-fp-qlbl{font-size:0.85rem;color:var(--ink);min-width:0;flex:1 1 10rem;}',
    '.mc-fp-tri{display:inline-flex;border:1px solid var(--rule);border-radius:6px;overflow:hidden;flex:none;}',
    '.mc-fp-tri button{border:0;border-right:1px solid var(--rule);background:transparent;color:var(--muted);padding:0.2rem 0.52rem;font-size:0.78rem;cursor:pointer;}',
    '.mc-fp-tri button:last-child{border-right:0;}',
    '.mc-fp-tri button[aria-pressed="true"]{background:var(--maroon);color:#fff;font-weight:600;}',
    '.mc-fp-note{width:100%;box-sizing:border-box;font-size:0.86rem;min-height:3.4rem;}',
  ].join('');
  document.head.appendChild(st);
}

function makeChipSection(
  title: string,
  opts: ReadonlyArray<{ code: string; label: string; hint?: string }>,
  selected: string,
  onPick: (code: string) => void,
): HTMLElement {
  const sec = document.createElement('div');
  const lbl = document.createElement('p');
  lbl.className = 'mc-fp-sec-lbl';
  lbl.textContent = title;
  sec.appendChild(lbl);

  const chips = document.createElement('div');
  chips.className = 'mc-fp-chips';
  opts.forEach((opt) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mc-fp-chip';
    btn.textContent = opt.hint ? opt.label + ' (' + opt.hint + ')' : opt.label;
    btn.setAttribute('aria-pressed', String(selected === opt.code));
    btn.addEventListener('click', () => onPick(opt.code));
    chips.appendChild(btn);
  });
  sec.appendChild(chips);
  return sec;
}

function makeTriRow(
  label: string,
  value: string,
  onPick: (val: string) => void,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'mc-fp-qrow';

  const lbl = document.createElement('span');
  lbl.className = 'mc-fp-qlbl';
  lbl.textContent = label;
  row.appendChild(lbl);

  const tri = document.createElement('div');
  tri.className = 'mc-fp-tri';
  const choices: ReadonlyArray<readonly [string, string]> = [
    ['yes', 'Yes'],
    ['no', 'No'],
    ['', '—'],
  ];
  choices.forEach(([val, text]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = text;
    btn.setAttribute('aria-pressed', String(value === val));
    btn.addEventListener('click', () => onPick(val));
    tri.appendChild(btn);
  });
  row.appendChild(tri);
  return row;
}

export function mountFaithPicker(
  host: HTMLElement,
  init: FaithPickerInit,
  onChange: (sel: FaithPickerSelection) => void,
): void {
  ensureFaithStyles();
  host.textContent = '';

  const radioName = 'mc-faith-' + (++seq);
  let state: FaithRaw = faithHydrate(init.code || '', init.detail);

  function emit(): void {
    const n = faithNormalize(state);
    onChange({
      code: n.ok ? n.code : '',
      detail: n.ok && n.hasDetail ? n.detail : null,
    });
  }

  function renderDrill(t: FaithTraditionSchema): HTMLElement {
    const drill = document.createElement('div');
    drill.className = 'mc-fp-drill';

    const hint = document.createElement('p');
    hint.className = 'mc-fp-hint';
    hint.textContent = 'Optional — share as much or as little as you wish:';
    drill.appendChild(hint);

    if (t.branches.length > 0) {
      drill.appendChild(
        makeChipSection('Communion (optional)', t.branches, state.branch, (code) => {
          state = state.branch === code
            ? { ...state, branch: '', sub: '' }
            : { ...state, branch: code, sub: '' };
          render();
          emit();
        }),
      );
      const activeBranch = t.branches.find((b) => b.code === state.branch);
      if (activeBranch) {
        drill.appendChild(
          makeChipSection(activeBranch.subLabel, activeBranch.subs, state.sub, (code) => {
            state = { ...state, sub: state.sub === code ? '' : code };
            render();
            emit();
          }),
        );
      }
    }

    if (t.subs.length > 0) {
      drill.appendChild(
        makeChipSection(t.subLabel, t.subs, state.sub, (code) => {
          state = { ...state, sub: state.sub === code ? '' : code };
          render();
          emit();
        }),
      );
    }

    if (t.catholicQuestion) {
      drill.appendChild(
        makeTriRow(t.catholicQuestion, state.catholic, (val) => {
          state = { ...state, catholic: val };
          render();
          emit();
        }),
      );
    }

    if (t.confessions.length > 0) {
      const confSec = document.createElement('div');
      const confLbl = document.createElement('p');
      confLbl.className = 'mc-fp-sec-lbl';
      confLbl.textContent = 'Confessions subscribed (optional)';
      confSec.appendChild(confLbl);

      t.confessions.forEach((conf: FaithOption) => {
        const cur = state.confessions.find((c) => c.code === conf.code)?.answer || '';
        confSec.appendChild(
          makeTriRow(conf.label, cur, (val) => {
            const rest = state.confessions.filter((c) => c.code !== conf.code);
            state = {
              ...state,
              confessions: val ? [...rest, { code: conf.code, answer: val }] : rest,
            };
            render();
            emit();
          }),
        );
      });
      drill.appendChild(confSec);
    }

    if (t.bcpOptions.length > 0) {
      drill.appendChild(
        makeChipSection('Book of Common Prayer (optional)', t.bcpOptions, state.bcp, (code) => {
          state = { ...state, bcp: state.bcp === code ? '' : code };
          render();
          emit();
        }),
      );
    }

    if (t.hasNote) {
      const noteSec = document.createElement('div');
      const noteLbl = document.createElement('p');
      noteLbl.className = 'mc-fp-sec-lbl';
      noteLbl.textContent = 'Exceptions / notes (optional)';
      noteSec.appendChild(noteLbl);

      const ta = document.createElement('textarea');
      ta.className = 'comment-text mc-fp-note';
      ta.rows = 2;
      ta.maxLength = faithNoteMax;
      ta.placeholder = 'e.g. Subscribe to 1662, taking exception to…';
      ta.value = state.note;
      ta.addEventListener('input', () => {
        state = { ...state, note: ta.value };
        emit();
      });
      noteSec.appendChild(ta);
      drill.appendChild(noteSec);
    }

    return drill;
  }

  function render(): void {
    host.textContent = '';

    const wrap = document.createElement('div');
    wrap.className = 'mc-fp';

    const head = document.createElement('div');
    head.className = 'mc-fp-head';
    const legend = document.createElement('div');
    legend.className = 'faith-legend';
    legend.textContent = init.legend || 'I hold to:';
    head.appendChild(legend);

    if (init.allowClear && state.tradition !== '') {
      const clr = document.createElement('button');
      clr.type = 'button';
      clr.className = 'mc-fp-clear';
      clr.textContent = 'Clear';
      clr.addEventListener('click', () => {
        state = faithHydrate('', null);
        render();
        emit();
      });
      head.appendChild(clr);
    }
    wrap.appendChild(head);

    faithSchema.forEach((t) => {
      const item = document.createElement('div');
      item.className = 'mc-fp-item';

      const lab = document.createElement('label');
      lab.className = 'faith-option';

      const rad = document.createElement('input');
      rad.type = 'radio';
      rad.name = radioName;
      rad.value = t.code;
      rad.checked = state.tradition === t.code;
      rad.addEventListener('change', () => {
        if (!rad.checked) return;
        state = faithNormalize({ ...state, tradition: t.code }).detail;
        render();
        emit();
      });

      lab.appendChild(rad);
      lab.appendChild(document.createTextNode(' ' + t.label));
      item.appendChild(lab);

      if (state.tradition === t.code && t.code !== 'seeking') {
        item.appendChild(renderDrill(t));
      }

      wrap.appendChild(item);
    });

    host.appendChild(wrap);
  }

  render();
}
