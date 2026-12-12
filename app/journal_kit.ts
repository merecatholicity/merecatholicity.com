/* The journal's teaser (Domain.Journal), behind its own membrane. Imported only by
   the journal view (client/board.ts viewJournal) and only by import(), so its kernel
   code is a chunk of its own: not in comments.js, and not in the app's graph, where
   sharing the PureScript runtime with core.ts would split chunks the cold open loads
   (tests/js/bundle_budget). */
import * as Journal from '../purescript/output/Domain.Journal/index.js';

/* Whole paragraphs to the limit, or a long first one cut at a sentence; `more` when
   it is not the whole body. */
export const journalTeaser = (limit: number, body: unknown): { text: string; more: boolean } =>
  Journal.journalTeaser(limit | 0)(body == null ? '' : String(body));

export interface JournalArticleInput {
  id?: unknown;
  title?: unknown;
  body?: unknown;
  author?: unknown;
  created_at?: unknown;
  edited_at?: unknown;
  media_key?: unknown;
  media_expired?: unknown;
}

export interface JournalRenderDeps {
  el: (tag: string, cls?: string | null, text?: string | number | null) => HTMLElement;
  fmtDateTime: (epoch: unknown) => string;
  fillBody: (node: HTMLElement, text: unknown, plain?: boolean) => unknown;
  wallMediaNode?: (mediaKey: unknown, post: unknown) => HTMLElement | null;
}

const JOURNAL_TEASER = 420;

let adQueued = false;

function queueJournalAds(): void {
  if (adQueued) return;
  adQueued = true;
  queueMicrotask(() => {
    adQueued = false;
    if (typeof window !== 'undefined' && window.mcAds) void window.mcAds.syncJournal();
  });
}

if (typeof document !== 'undefined') {
  document.addEventListener('mc-ads-ready', () => {
    if (typeof window !== 'undefined' && window.mcAds) void window.mcAds.syncJournal();
  });
}

function journalDateLine(a: JournalArticleInput, deps: JournalRenderDeps): HTMLElement {
  const meta = deps.el('div', 'journal-meta');
  meta.appendChild(deps.el('time', 'journal-date', deps.fmtDateTime(a.created_at)));
  if (a.author) meta.appendChild(deps.el('span', 'journal-by', ' · ' + String(a.author)));
  if (Number(a.edited_at) > Number(a.created_at)) meta.appendChild(deps.el('span', 'journal-edited', ' · updated'));
  return meta;
}

function journalShare(id: unknown, deps: JournalRenderDeps): HTMLElement {
  const wrap = deps.el('div', 'journal-share');
  const perma = deps.el('a', 'journal-permalink', 'Permalink') as HTMLAnchorElement;
  perma.href = 'journal.html?a=' + String(id ?? '');
  wrap.appendChild(perma);
  const copy = deps.el('button', 'journal-copy', 'Copy link') as HTMLButtonElement;
  copy.type = 'button';
  copy.addEventListener('click', () => {
    const url = location.origin + '/journal.html?a=' + String(id ?? '');
    const done = () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy link'; }, 1500); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, () => {});
        return;
      }
    } catch { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch { /* ignore */ }
    document.body.removeChild(ta);
  });
  wrap.appendChild(copy);
  return wrap;
}

export function renderJournalEntry(a: JournalArticleInput, full: boolean, deps: JournalRenderDeps): HTMLElement {
  const art = deps.el('article', full ? 'journal-entry journal-full' : 'journal-entry');
  art.appendChild(journalDateLine(a, deps));
  const titleText = a.title ? String(a.title) : deps.fmtDateTime(a.created_at);
  const h = deps.el(full ? 'h1' : 'h2', 'journal-entry-title');
  if (full) {
    h.textContent = titleText;
  } else {
    const link = deps.el('a', null, titleText) as HTMLAnchorElement;
    link.href = 'journal.html?a=' + String(a.id ?? '');
    h.appendChild(link);
  }
  art.appendChild(h);
  const bodyEl = deps.el('div', 'journal-body prose');
  art.appendChild(bodyEl);
  if (full) {
    deps.fillBody(bodyEl, a.body);
    if (a.media_key && deps.wallMediaNode) {
      const media = deps.wallMediaNode(a.media_key, null);
      if (media) art.appendChild(media);
    } else if (a.media_expired) {
      art.appendChild(deps.el('p', 'comment-note wall-media-gone', 'The attachment expired.'));
    }
    art.appendChild(journalShare(a.id, deps));
    queueJournalAds();
    return art;
  }
  const teaser = journalTeaser(JOURNAL_TEASER, a.body);
  deps.fillBody(bodyEl, teaser.text);
  if (teaser.more) {
    const more = deps.el('div', 'journal-share');
    const go = deps.el('a', 'journal-permalink', 'Continue reading ›') as HTMLAnchorElement;
    go.href = 'journal.html?a=' + String(a.id ?? '');
    more.appendChild(go);
    art.appendChild(more);
  }
  queueJournalAds();
  return art;
}
