/* The post renderer (interior campaign, Wave B3b): commentNode ported
   VERBATIM from comments.js, parameterized by the per-boot kit — the one
   builder every view will render posts through (the topic view consumes it
   at B4; merecat and the page threads follow). Bodies render through the
   living richtext module (window.mcRich). The classic copy was deleted on
   2026-09-16 (One UI): client/board.ts's commentNode is a one-line door here. */

import * as Core from '../core.ts';
import { fetchRetry, stampFresh } from '../transport.ts';

function el(tag: string, cls?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function link(cls: string, text: string, fn: () => void, title?: string): HTMLAnchorElement {
  const a = el('a', cls, text) as HTMLAnchorElement;
  a.href = '#';
  if (title) a.title = title;
  a.addEventListener('click', (e) => { e.preventDefault(); fn(); });
  return a;
}

function btn(text: string, fn: (e: Event) => void): HTMLButtonElement {
  const b = el('button', 'mc-btn mc-btn-g', text) as HTMLButtonElement;
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}

function commentNode(kit: any, c: any, pending?: boolean, quoteCtx?: any, reveal?: boolean): HTMLElement {
  /* A BLOCKED member's post does not exist for you (the 2026-08-03 block
     unification: no collapse, no "show"). The hidden stub keeps every
     caller's append/anchor bookkeeping intact. */
  if (!reveal && c.author_hash && c.author_hash !== kit.state.myHash && kit.isMuted(c.author_hash)) {
    const ph = el('div', 'comment-blocked');
    ph.id = 'comment-' + c.id;
    ph.style.display = 'none';
    ph.hidden = true;
    return ph;
  }
  const article = el('article', 'comment' + (pending ? ' comment-pending' : ''));
  article.id = 'comment-' + c.id;
  /* Machine-readable notice that this is a visitor's comment, not the
     site's own text. */
  article.setAttribute('itemscope', '');
  article.setAttribute('itemtype', 'https://schema.org/Comment');
  const head = el('div', 'comment-head');
  /* Every post wears a round avatar — photo when set, initial placeholder
     when not — linked to the profile for keyed authors. */
  const avInit = (c.nick || (c.author_hash ? kit.displayName(c.author_hash) : 'A'))[0].toUpperCase();
  let av: HTMLElement = c.avatar && c.author_hash
    ? (() => {
        const img = Object.assign(el('img', 'mc-av'), { src: `${kit.API}/avatar?hash=${c.author_hash}&v=${encodeURIComponent(c.avatar)}`, alt: '' });
        img.addEventListener('error', () => {
          const ph = el('span', 'mc-av mc-av-ph', avInit);
          ph.setAttribute('aria-hidden', 'true');
          img.replaceWith(ph);
        });
        return img;
      })()
    : el('span', 'mc-av mc-av-ph', avInit);
  if (c.author_hash) {
    const avLink = Object.assign(el('a', 'comment-avatar-link'), { href: kit.profileHref(c.author_hash), tabIndex: -1 });
    avLink.append(av);
    av = avLink;
  }
  av.setAttribute('aria-hidden', 'true');
  head.append(av);
  const who = el('div', 'wall-who');
  const author = kit.authorNode(c.author_hash, c.nick, true, c.faith, c.posts);
  author.setAttribute('itemprop', 'author');
  who.append(author);
  /* The house speaks under its own colors: the worker says so on the row
     (`author_admin`), the one side that sees whose account wrote it. */
  if (c.author_admin) who.append(el('span', 'mc-tag', 'Admin'));
  if (c.edited_at) who.append(el('span', 'comment-edited', 'edited'));
  /* The date doubles as the comment's shareable permalink — compact form,
     the full wording on hover (the readability standard). */
  const date = Object.assign(el('a', 'comment-date', kit.fmtTimeCompact(c.created_at)), {
    title: kit.fmtDateTime(c.created_at), href: '#comment-' + c.id,
  });
  who.append(date);
  head.append(who);
  /* Every action folds into the ⋯ menu (the owner's ruling): the head keeps
     only author + time + ⋯. The links are built EXACTLY as before — same
     classes, same handlers — only their home moved. */
  const items: HTMLElement[] = [];
  /* A door to a private word with the author, for keyed readers only.
     The librarian holds no inbox: its posts carry no DM link. */
  if (Core.canInteract(c.author_hash, kit.state.myHash, kit.MERECAT_BOT_HASH)) {
    items.push(Object.assign(el('a', 'comment-dm', 'Message'), {
      href: 'messages.html?dm=' + c.author_hash, title: 'Send a message',
    }));
    /* Block, the one member control (2026-08-03): their posts vanish for
       you and their messages stop. Re-routing re-renders the view in place
       so it takes at once, everywhere they appear. */
    items.push(link('comment-quote-link', kit.isBlocked(c.author_hash) ? 'unblock' : 'block', () => {
      const settle = () => kit.reroute ? kit.reroute() : location.reload();
      if (kit.isBlocked(c.author_hash)) { kit.setBlock(c.author_hash, false, settle); return; }
      kit.appConfirm(kit.BLOCK_CONFIRM, { okLabel: 'Block', danger: true }, (ok: boolean) => {
        if (ok) kit.setBlock(c.author_hash, true, settle);
      });
    }, 'Block this member: hide their posts and stop their messages'));
    /* Members flag a post for the moderators; admins act directly and don't
       see this. Reporting never hides the post — it only queues it for review. */
    if (!kit.isAdmin()) {
      const reportLink = link('comment-quote-link', 'report', () => {
        const ask = kit.promptSheet
          ? kit.promptSheet('Report this post to the moderators. Optionally, a short reason:', 'Reason (optional)')
          : Promise.resolve(prompt('Report this post to the moderators.\nOptionally, a short reason:'));
        ask.then((reason: string | null) => {
          if (reason === null) return;
          fetch(kit.API + '/report', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: kit.state.key, id: c.id, reason }),
          }).then((r) => r.json()).then((d) => {
            if (kit.blockedOut(d)) return;
            reportLink.textContent = d.ok ? 'reported' : 'report';
            reportLink.title = d.ok ? 'Reported to the moderators. Thank you.' : (d.error || 'Could not report.');
          }).catch(() => {});
        });
      }, 'Report this post to the moderators');
      items.push(reportLink);
    }
  }
  /* Anyone may quote any post into the reply box, so unlike edit/delete this
     is ungated. The selection grab moved to the ⋯ MOUSEDOWN (postMenu's
     onOpen) — opening the menu is now the click that would have cleared it. */
  items.push(link('comment-quote-link', 'quote', () => kit.quoteTake(c, quoteCtx)));
  if (Core.canEdit(c.author_hash, kit.state.myHash, kit.isAdmin())) {
    items.push(link('comment-edit', 'edit', () => kit.startEdit(c, article)));
  }
  if (Core.canDelete(c.author_hash, kit.state.myHash, kit.isAdmin())) {
    items.push(link('comment-delete', 'delete', () => {
      const go = (ok: boolean) => {
        if (!ok) return;
        fetchRetry(kit.API + '/delete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: c.id, key: kit.state.key }),
        }, [1500]).then((r) => r.json()).then((d) => {
          if (d.ok) {
            article.remove();
            /* Same freshness stamp as posting: the deleter's own reloads
               must not resurrect the comment from the list or SWR cache. */
            stampFresh();
          } else kit.setStatus(d.error || 'Could not delete the comment.');
        }).catch(() => kit.setStatus('Network error. The comment was not deleted.'));
      };
      if (window.mcConfirm) window.mcConfirm('Delete this comment?', { okLabel: 'Delete', danger: true }).then(go);
      else go(confirm('Delete this comment?'));
    }));
  }
  /* The ⋯ and a hold open the post's surface (2026-09-12): the reaction bar
     for a keyed reader, the acts below — so a post with no acts still wears it. */
  if (items.length || kit.state.myHash) {
    head.append(kit.postMenu({ items, onOpen: () => kit.quoteGrab(c),
      hold: article, react: { target: 'post', id: c.id, seed: c } }));
  }
  const body = window.mcRich!.fillBody(el('div', 'comment-body'), c.body,
    c.author_hash === kit.MERECAT_BOT_HASH);
  body.setAttribute('itemprop', 'text');
  article.append(head, body);
  if (c.signature) article.append(window.mcRich!.fillBody(el('div', 'comment-sig'), c.signature,
    c.author_hash === kit.MERECAT_BOT_HASH));
  /* Board attachments render through the kit's wall media node (post=null =
     the plain viewer); an attachment the sweep has taken leaves a muted note. */
  if (c.media_key && kit.wallMediaNode) {
    const media = kit.wallMediaNode(c.media_key, null);
    if (media) article.append(media);
  } else if (c.media_expired) {
    article.append(el('p', 'comment-note wall-media-gone', 'The attachment expired.'));
  }
  if (pending) {
    article.append(el('p', 'comment-note', 'Held for review. It will appear here once approved.'));
  } else if (quoteCtx?.topicId) {
    /* Quiet entry points for topic posts: React opens the ONE surface's bar,
       Reply runs quote-reply; ⋯ still holds everything else. */
    const acts = el('div', 'mc-acts');
    if (kit.state.myHash) {
      acts.append(btn('React', (e) => {
        e.stopPropagation();
        const r = (e.currentTarget as Element).getBoundingClientRect();
        kit.openActs({
          node: article, at: { x: r.left, y: r.top },
          react: { current: kit.reactMine('post', c.id), onPick: (em: string) => kit.reactSend('post', c.id, em) },
        });
      }));
    }
    const rep = btn('Reply', () => kit.quoteTake(c, quoteCtx));
    rep.addEventListener('mousedown', () => kit.quoteGrab(c));
    acts.append(rep);
    article.append(acts);
  }
  if (c.author_hash !== kit.MERECAT_BOT_HASH && kit.attachOg) {
    kit.attachOg(article, c.body, article.querySelector('.wall-media,.mc-acts'));
  }
  return article;
}

window.mcViews = window.mcViews || {};
window.mcViews.commentNode = commentNode;
