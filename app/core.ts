/* app/core.js — the ONE bridge between the PureScript domain layer
   (purescript/output/, compiled by `make psbuild`) and the JavaScript UI.

   This file is the TRANSLATION MEMBRANE. PureScript values that don't cross a
   language boundary cleanly — ADTs, Maybe, Either — are erased HERE to the
   plain JS the classic docs/comments.js path and the Lit views expect:
     Maybe a      -> a | null
     Either e a   -> { ok:true, value } | { ok:false, error }
     data T = …   -> a discriminant string, or the already-rendered value
   Nothing exported from this file returns a raw PureScript constructor. Keep it
   tiny and audited; type safety lives inside PureScript, not here. See CLAUDE.md.
   The bundle exposes this as window.mcCore (app/shell.ts), which the classic
   client (docs/comments.js) reads unconditionally — its boot waits for it. */

import * as Rank from '../purescript/output/Domain.Rank/index.js';
import * as Scripture from '../purescript/output/Domain.Scripture/index.js';
import * as Profile from '../purescript/output/Domain.Profile/index.js';
import * as Faith from '../purescript/output/Domain.Faith/index.js';
import * as Pseudonym from '../purescript/output/Domain.Pseudonym/index.js';
import * as Dm from '../purescript/output/Domain.Dm/index.js';
import * as Reaction from '../purescript/output/Domain.Reaction/index.js';
import * as Notif from '../purescript/output/Domain.Notif/index.js';
import * as Access from '../purescript/output/Domain.Access/index.js';
import * as Live from '../purescript/output/Domain.Live/index.js';
import * as Pager from '../purescript/output/Domain.Pager/index.js';
import * as Board from '../purescript/output/Domain.Board/index.js';
import * as Emoji from '../purescript/output/Domain.Emoji/index.js';
import * as Route from '../purescript/output/Domain.Route/index.js';
import * as Auth from '../purescript/output/Domain.Auth/index.js';
import * as Mute from '../purescript/output/Domain.Mute/index.js';
import * as Blocked from '../purescript/output/Domain.Blocked/index.js';
import * as Compose from '../purescript/output/Domain.Compose/index.js';
import * as Handle from '../purescript/output/Domain.Handle/index.js';
import * as Links from '../purescript/output/Domain.Links/index.js';
import * as Media from '../purescript/output/Domain.Media/index.js';
import * as Call from '../purescript/output/Domain.Call/index.js';
import * as Wall from '../purescript/output/Domain.Wall/index.js';
import * as Turnstile from '../purescript/output/Domain.Turnstile/index.js';
import * as Comments from '../purescript/output/Domain.Comments/index.js';
import * as Merecat from '../purescript/output/Domain.Merecat/index.js';
import * as Cache from '../purescript/output/Domain.Cache/index.js';
import * as Ptr from '../purescript/output/Domain.Ptr/index.js';
import * as Tap from '../purescript/output/Domain.Tap/index.js';
import * as Ops from '../purescript/output/Domain.Ops/index.js';
import * as Wire from '../purescript/output/Domain.Wire/index.js';
import * as Maybe from '../purescript/output/Data.Maybe/index.js';

/* rankFor(n) -> label string. Erases the `Rank` ADT to the label the classic
   docs/comments.js rankFor returns. `n | 0` guarantees the Int the PS side
   expects (post counts are small non-negative integers). */
export const rankFor = (n: number): string => Rank.rankLabel(Rank.rankFor(n | 0));

/* rankLine(n) -> "<label> · <n> post(s)". */
export const rankLine = (n: number): string => Rank.rankLine(n | 0);

/* bibleSrc: the Scripture autolink regex fragment, byte-identical to the former
   richtext.js BIBLE.src (golden-tested), spliced into the inline-markdown regex. */
export const bibleSrc: string = Scripture.bibleSrc;

/* bookSlug(key) -> canonical KJV slug string, or null. `key` is an already-
   normalized reference (lowercase, whitespace runs collapsed) — the boundary op
   the caller does on the regex match. The PS `Maybe` is erased to `slug | null`
   here, at the one membrane. */
export const bookSlug = (key: string): string | null => Maybe.maybe(null)((s: string) => s)(Scripture.bookSlug(key));

/* verseParts(bookKey, ch, v1, v2) -> {slug, ch, v1, v2, href} | null. A VALIDATED
   reference (real book, chapter/verse ≥ 1, ordered range); href is the kjv.html#
   fragment. ch/v1/v2 come from the regex as strings; `| 0` coerces to Int, and a
   missing range end (v2 == null) stays null. PureScript `Nullable` maps straight
   to JS null/value, so no erasure is needed here. */
export const verseParts = (bookKey: string, ch: number | string, v1: number | string, v2?: number | string | null):
  { slug: string; ch: number; v1: number; v2: number; href: string } | null =>
  Scripture.verseParts(bookKey)((ch as number) | 0)((v1 as number) | 0)(v2 == null ? null : ((v2 as number) | 0));

/* profileLimits: the single source of the profile field caps { nick, bio, sig }
   (a plain PS record). The client profile editors read these for maxLength; the
   worker's MAX_* read the same source in Phase 6. Retires the drift where the
   admin editor capped bio at 1000 while the worker rejects over 500. */
export const profileLimits: { nick: number; bio: number; sig: number } = Profile.limits;
export const reservedNickError = (raw: string): string => Profile.reservedNickError(String(raw == null ? '' : raw));
export const opsBotNick: string = Ops.botNick;

/* handleValidate(raw) -> { ok, handle, error }: the custom @handle format rules
   (Domain.Handle), single-sourced with the worker. `ok` true carries the
   normalized (lower-cased) handle; false carries a discriminant error tag
   ('too_short'|'too_long'|'bad_chars'|'bad_start'|'bad_underscore'|'reserved').
   Already a plain record (erased inside PureScript), so no further work here.
   handleMax is the max length for the input's maxLength. */
export const handleValidate = (raw: string): { ok: boolean; handle: string; error: string } => Handle.validate(String(raw == null ? '' : raw));
export const handleMax: number = Handle.maxLen;

/* linkNormalize(platform, raw) -> { ok, url, error }: sanitize/normalize one
   offsite profile link (website/x/facebook/instagram/tiktok) to a safe https URL,
   single-sourced with the worker (Domain.Links). Already a plain record. */
export const linkNormalize = (platform: string, raw: string) => Links.normalize(String(platform == null ? '' : platform))(String(raw == null ? '' : raw));
export const linkPlatforms: ReadonlyArray<string> = Links.platforms;
/* Is a post's link ours (Domain.Links)? isOwnHost: the apex and every subdomain, so
   no off-site warning. isOwnSite: the apex or www, the pages this app serves. */
export const isOwnHost = (url: string): boolean => Links.isOwnHost(String(url == null ? '' : url));
export const isOwnSite = (url: string): boolean => Links.isOwnSite(String(url == null ? '' : url));

/* Faith declaration (Domain.Faith): the 9-tradition list and compact badge
   labels. Legacy codes ('nicene', 'indo-european') yield '' / false until
   re-picked. The drilldown schema, normalization, hydration, and profile view
   live in app/faith_kit.ts (Domain.FaithDetail), loaded lazily so the cold
   open stays tiny. */
export const faithLabel = (code: string): string =>
  Maybe.maybe('')((s: string) => s)(Faith.labelForCode(String(code == null ? '' : code)));
export const faiths: ReadonlyArray<{ code: string; label: string }> = Faith.faithList;
export const faithIsValidCode = (code: string): boolean => Faith.isValidCode(String(code == null ? '' : code));

/* displayName(hash) -> the "Adjective-Noun xxxx" pseudonym for an identity with
   no nick. Single-sources the ADJ/NOUN wordlists + derivation duplicated in
   comments.js and the worker (Phase 6). Returns a plain string. */
export const displayName: (hash: string) => string = Pseudonym.displayName;

/* DM lifetimes: dmTtlLabel(secs) -> the label ("24 hours"/"7 days"/"30 days"),
   coercing a missing/zero value to the 7-day default as the classic did.
   dmTtlOptions -> the ordered [{secs,label}] chooser. Single-sources the
   DM_TTLS the worker also holds (Phase 6). */
export const dmTtlLabel = (ttl: number | string): string => Dm.ttlLabel((Number(ttl) || Dm.defaultTtl) | 0);
export const dmTtlOptions: ReadonlyArray<{ secs: number; label: string }> = Dm.ttlOptions;

/* Reactions (Domain.Reaction, 2026-09-12; born in Domain.Dm 2026-09-10):
   quickReactions -> the press-and-hold bar's six; reaction(raw) -> the
   validated reaction (exactly one emoji, or a known custom-pack :token:
   lower-cased) or null — the Maybe erased HERE, the same rule every worker
   store runs (a DM's side, the public ledger); reactionTargets -> the public
   ledger's three targets ('post' | 'wall' | 'wallc'), isReactionTarget the
   membership test. The dm-prefixed names are the same values, kept for the
   DM client's call sites. Nullish input coerces to ''. */
export const quickReactions: ReadonlyArray<string> = Reaction.quickReactions;
export const reaction = (raw: string): string | null =>
  Maybe.maybe(null)((s: string) => s)(Reaction.normalizeReaction(String(raw == null ? '' : raw)));
export const reactionTargets: ReadonlyArray<string> = Reaction.targets;
export const isReactionTarget = (t: string): boolean => Reaction.isTarget(String(t == null ? '' : t));
/* jumboEmoji(text) -> true when a message is one to three emoji and nothing
   else (a known pack token counts as one): the bubble shows them big, as a
   phone's own messenger does (2026-12-12). Takes a string: the caller
   coerces (bytes are budgeted in the eager chunk). */
export const jumboEmoji: (s: string) => boolean = Reaction.jumboEmoji;
export const dmQuickReactions = quickReactions;
export const dmReaction = reaction;
/* dmReplyExcerpt(s) -> the quote a reply carries of the message it answers;
   dmReplySentinel -> the U+0001 that opens a reply envelope inside the E2E
   plaintext. */
export const dmReplyExcerpt = (s: string): string => Dm.replyExcerpt(String(s == null ? '' : s));
export const dmReplySentinel: string = Dm.replySentinel;

/* Conversations with members (Domain.Dm, 2026-09-13): dmMaxMembers the cap,
   dmTypingFanCap how many a typing signal may reach, dmInboxAvatars the
   collage's size, dmGroupName(raw) -> the stored name or null (the Maybe
   erased HERE), dmEnc the `enc` marks and dmEnvTags the body prefixes,
   dmMembersEqual(a, b) the roster equality a sealed message is checked
   against, dmSysLine(body) -> {tag, hashes, name} | null (a system line read
   back; null = not one), dmSysLineText(body, actor, nameOf) -> its sentence
   ('' when not one), dmSysAddLine/dmSysLeaveLine/dmSysNameLine the grammar
   written, dmForwardedLabel the forward's small line, dmTally(rows) the
   pill's cells, dmReadByAll(createdAt, me, members) the ✓✓ rule (members as
   the wire gives them: hash, read_at, left_at), dmMemberHue(hash) -> 0..7.
   Every string input coerces nullish to ''; every array input to []. */
const strList = (a: any): string[] => (Array.isArray(a) ? a : []).map((x: any) => String(x == null ? '' : x));
export const dmMaxMembers: number = Dm.maxMembers;
export const dmTypingFanCap: number = Dm.typingFanCap;
export const dmInboxAvatars: number = Dm.inboxAvatars;
export const dmGroupNameMax: number = Dm.groupNameMax;
export const dmPlainMaxChars: number = Dm.plainMaxChars;
export const dmGroupName = (raw: string): string | null =>
  Maybe.maybe(null)((s: string) => s)(Dm.normalizeGroupName(String(raw == null ? '' : raw)));
export const dmEnc = { plain: Dm.encPlain as number, pair: Dm.encPair as number, system: Dm.encSystem as number, sealed: Dm.encSealed as number };
export const dmEnvTags = { pair: Dm.envPairTag as string, sealed: Dm.envSealedTag as string };
export const dmMembersEqual = (a: any, b: any): boolean => Dm.membersEqual(strList(a))(strList(b));
export const dmSysLine = (body: string): { tag: string; hashes: string[]; name: string } | null =>
  Maybe.maybe(null)(Dm.sysLineTag)(Dm.parseSysLine(String(body == null ? '' : body)));
export const dmSysLineText = (body: string, actor: string, nameOf: (h: string) => string): string =>
  Maybe.maybe('')(Dm.sysLineText(String(actor == null ? '' : actor))((h: string) => String(nameOf(h) == null ? '' : nameOf(h))))(Dm.parseSysLine(String(body == null ? '' : body)));
export const dmSysAddLine = (hashes: any): string => Dm.sysAddLine(strList(hashes));
export const dmSysLeaveLine: string = Dm.sysLeaveLine;
export const dmSysNameLine = (name: string): string => Dm.sysNameLine(String(name == null ? '' : name));
export const dmMissedCallLine: string = Dm.missedCallLine;
export const dmForwardedLabel: string = Dm.forwardedLabel;
export const dmTally = (rows: any): { e: string; n: number }[] =>
  Dm.tallyReactions((Array.isArray(rows) ? rows : []).map((r: any) => ({ hash: String((r && r.hash) || ''), emoji: String((r && r.emoji) || '') })).filter((r: any) => r.emoji));
export const dmReadByAll = (createdAt: number, me: string, members: any): boolean =>
  Dm.readByAll((Number(createdAt) || 0) | 0)(String(me == null ? '' : me))((Array.isArray(members) ? members : []).map((m: any) => ({
    hash: String((m && m.hash) || ''), readAt: (Number(m && m.read_at) || 0) | 0, leftAt: (Number(m && m.left_at) || 0) | 0 })));
export const dmMemberHue = (hash: string): number => Dm.memberHue(String(hash == null ? '' : hash));

/* Notifications (Domain.Notif, 2026-09-12): the sentence a row reads and the
   door it opens, from the wire's own fields (kind, actor_nick, actor_hash,
   topic_title, topic_id, comment_id) — the one map the classic list, the
   member-page list and the bell sheet all render from. notifHasSnippet(kind)
   says whether an excerpt may stand under the sentence (never for the E2E
   kinds). Missing fields coerce to '' / 0. */
const notifItem = (it: any) => ({
  kind: String((it && it.kind) || ''),
  who: Notif.who(String((it && it.actor_nick) || ''))(String((it && it.actor_hash) || '')),
  topicTitle: String((it && it.topic_title) || ''),
  topicId: Number(it && it.topic_id) | 0,
  commentId: Number(it && it.comment_id) | 0,
  actor: String((it && it.actor_hash) || ''),
});
export const notifKinds: ReadonlyArray<string> = Notif.kinds;
export const notifLabel = (it: any): string => Notif.label(notifItem(it));
export const notifHref = (it: any): string => Notif.href(notifItem(it));
export const notifHasSnippet = (kind: string): boolean => Notif.hasSnippet(String(kind == null ? '' : kind));

/* Post permission predicates (Domain.Access): pure UI authorization over the
   author hash, the viewer's hash, the bot hash, and admin-ness. canInteract =
   DM/mute; canReport = interact & !admin; canEdit = own|admin (2026-09-12);
   canDelete = own|admin.
   Nullish hashes coerce to '' (a keyless viewer). Server authority unchanged. */
export const canInteract = (author: string, me: string, bot: string): boolean => Access.canInteract(author || '')(me || '')(bot || '');
export const canReport = (author: string, me: string, bot: string, isAdmin: boolean): boolean => Access.canReport(author || '')(me || '')(bot || '')(!!isAdmin);
export const canEdit = (author: string, me: string, isAdmin?: boolean): boolean => Access.canEdit(author || '')(me || '')(!!isAdmin);
export const canDelete = (author: string, me: string, isAdmin: boolean): boolean => Access.canDelete(author || '')(me || '')(!!isAdmin);

/* Live-forum pure decisions (Domain.Live). topicCompare(a,b) is the category
   sort comparator (stickies first, then recency) for Array.sort; replyPage
   (total, per) is the 1-based page a reply lands on. The DOM effects stay in
   the views. */
export const topicCompare = (a: { sticky?: number; last?: number }, b: { sticky?: number; last?: number }): number =>
  Live.topicCompare({ sticky: Number(a.sticky || 0), last: Number(a.last || 0) })({ sticky: Number(b.sticky || 0), last: Number(b.last || 0) });
export const replyPage = (total: number, per: number): number => Live.replyPage(total | 0)(per | 0);

/* pagerItems(total, per, active) -> the page-bar window as plain cells
   [{gap, n, active}]: page 1, the last page, the active page's neighbours, with
   one-page gaps filled and wider gaps an ellipsis; [] for a single page. Single-
   sources the windowing the util.js href pager and the member.js button pager
   both computed. The cells are already plain records, so no erasure. */
export const pagerItems = (total: number, per: number, active: number): Array<{ gap: boolean; n: number; active: boolean }> => Pager.pagerItems(total | 0)(per | 0)(active | 0);

/* Board categories (Domain.Board), single-sourced with the worker. boardCatRows
   = the display rows [key,label,blurb,(linkText,linkHref)] the client CATS held;
   boardCatKeys = the key order (the worker's BOARD_CATS); adminCat = the back
   room's board key. Already plain arrays/string, so no erasure. */
export const boardCatRows: ReadonlyArray<ReadonlyArray<string>> = Board.catRows;
export const boardCatKeys: ReadonlyArray<string> = Board.catKeys;
export const adminCat: string = Board.adminCat;

/* Emoji data (Domain.Emoji), single-sourced with the worker's /config copy.
   emojiPacks = { memes:[[code,path]…], pepe:[…] } (the image packs); the
   standard ~250-emoji set stays client-only. emojiNamedTokens = the space-
   separated "name emoji …" alias source the client pairs into NAMED_EMOJI.
   Both already plain, so no erasure. */
/* the packs are [token, src] pairs; the compiled literal types as string[][], so the
   tuple shape is asserted here, in the membrane, once */
type EmojiPack = Array<[string, string]>;
export const emojiPacks: { memes: EmojiPack; pepe: EmojiPack } = Emoji.packs as { memes: EmojiPack; pepe: EmojiPack };
export const emojiNamedTokens: string = Emoji.namedTokens;

/* parseRoute(get) -> {tag, s, n}: the forum's URL→view decision (Domain.Route),
   the priority ladder comments.js route() ran. `get` is URLSearchParams.get
   (name -> string|null). The `topic` and `t` params' Number()+isInteger
   coercion runs HERE at the JS boundary (those quirks belong in JS); the id or
   null is passed in, and PS decides the route. The ADT is erased to {tag, s, n} inside PS. */
export const parseRoute = (get: (k: string) => string | null): { tag: string; s: string; n: number } => {
  const topicRaw = get('topic');
  const topicNum = Number(topicRaw);
  const topic = (topicRaw != null && Number.isInteger(topicNum) && topicNum > 0) ? topicNum : null;
  const tRaw = get('t');
  const tNum = Number(tRaw);
  const t = (tRaw != null && Number.isInteger(tNum) && tNum > 0) ? tNum : null;   // a conversation by id: the same gate as topic
  return Route.routeTag(Route.parseRoute({
    ipbans: get('ipbans'), settings: get('settings'), admins: get('admins'),
    admin: get('admin'), discord: get('discord'), shadowbans: get('shadowbans'), usage: get('usage'), merecatadmin: get('merecatadmin'), merecatthread: get('merecatthread'),
    merecatthreads: get('merecatthreads'), merecat: get('merecat'), feed: get('feed'),
    notifications: get('notifications'), inbox: get('inbox'), users: get('users'), q: get('q'),
    t, dm: get('dm'), me: get('me'), profile: get('profile'), post: get('post'),
    audit: get('audit'), topic, cat: get('cat'),
  }));
};

/* Auth classification (Domain.Auth): the reader's identity state as one typed
   decision. authIsAdmin(sig) is the isAdmin() logic (server authority once the
   profile loads, else server-or-hint); authIsMember(sig) is key && hash;
   authGate(sig) -> "pass"|"deny"|"wait" is the admin-page guard. `sig` carries
   the raw state signals; each is coerced to Boolean at this membrane. */
const authSignals = (s: Record<string, unknown>) => ({
  hasKey: !!s.hasKey, hasHash: !!s.hasHash, profileLoaded: !!s.profileLoaded,
  myAdmin: !!s.myAdmin, hint: !!s.hint,
});
export const authIsAdmin = (s: Record<string, unknown>): boolean => Auth.isAdmin(authSignals(s));
export const authIsMember = (s: Record<string, unknown>): boolean => Auth.isMember(authSignals(s));
export const authGate = (s: Record<string, unknown>): string => Auth.gate(authSignals(s));
/* authKeyStrength(key) -> 'generated' | 'strong' | 'weak' (Domain.Auth.keyStrength):
   the identity key's shape. authKeyWarning(key) is the sentence the sign-in
   ASKS on a weak key and '' otherwise — a question, never a refusal, because
   the key IS the account and there is no rotation road yet, so refusing a
   pasted weak key would lock an existing member out of their own history on a
   new device. The refusal is the server's, on a WRITE (Domain.Auth.keyRefusal,
   read by the worker's own gate); this is the half a reader sees first. */
export const authKeyStrength = (key: unknown): string => Auth.keyStrengthTag(Auth.keyStrength(key == null ? '' : String(key)));
export const authKeyAcceptable = (key: unknown): boolean => Auth.keyAcceptable(key == null ? '' : String(key));
export const authKeyWarning = (key: unknown): string => Auth.keyWarning(key == null ? '' : String(key));

/* Mute (Domain.Mute): a client-only list of hashes whose posts collapse for this
   reader. isMuted(bot, hash, list) is bot-exempt non-empty membership;
   toggleMute(hash, list) -> {list, added} for the caller to persist. */
export const isMuted = (bot: string, hash: string, list: string[]): boolean => Mute.isMuted(bot || '')(hash || '')(list || []);
export const toggleMute = (hash: string, list: string[]): { list: string[]; added: boolean } => Mute.toggleMute(hash || '')(list || []);

/* blockedMessage(reason): the flash-banner string for a moderation-block code
   (Domain.Blocked; 'ipban' -> network-banned, else identity-locked). */
export const blockedMessage = (reason: string): string => Blocked.messageFor(reason || '');

/* mentionsIn(text, picks) -> the mention hashes to send: the @-picks whose token
   still stands in the body, deduped, in order (Domain.Compose; collectMentions).
   `picks` is [{token, hash}]. Returns a plain string array. */
export const mentionsIn = (text: string, picks: Array<{ token: string; hash: string }>): string[] => Compose.mentionsIn(text || '')(picks || []);

/* Media platform settings (Domain.Media), single-sourced with the worker's
   upload/claim gates. mediaDefaults = the settings record the admin overrides
   (byte values as Numbers — 2 GB+ exceeds Int); the clamps bound admin-supplied
   values; parse/serializeKinds round-trip the stored kinds masks (canonical
   image,video,audio order); kindOfKey parses an R2 key `wall/<i|v|a>/<64hex>`
   strictly (the claim-time mask enforcement); the MIME helpers carry the exact
   whitelist (case-insensitive, ;codecs stripped). Maybe erased to value|null. */
export const mediaDefaults: { imageMaxBytes: number; videoMaxBytes: number; audioMaxBytes: number; audioMaxSeconds: number;
  kindsDm: string; kindsWall: string; kindsBoard: string; capDmBytes: number; capWallBytes: number; capBoardBytes: number;
  autocompress: boolean; scanWall: boolean; scanBoard: boolean; voiceDm: boolean; voiceWall: boolean; voiceBoard: boolean;
  retentionWallDays: number; retentionBoardDays: number } = Media.defaults;
export const mediaClampKindBytes = (n: number): number => Media.clampKindBytes(Number(n) || 0);
export const mediaClampAudioSeconds = (n: number): number => Media.clampAudioSeconds(Number(n) || 0);
export const mediaClampCapBytes = (n: number): number => Media.clampCapBytes(Number(n) || 0);
export const mediaParseKinds = (mask: string): string[] => Media.parseKinds(String(mask == null ? '' : mask));
export const mediaSerializeKinds = (kinds: string[]): string => Media.serializeKinds(kinds || []);
export const mediaKindLetter = (kind: string): string | null => Maybe.maybe(null)((s: string) => s)(Media.kindLetter(kind || ''));
export const mediaLetterKind = (letter: string): string | null => Maybe.maybe(null)((s: string) => s)(Media.letterKind(letter || ''));
export const mediaKindOfKey = (key: string): string | null => Maybe.maybe(null)((s: string) => s)(Media.kindOfKey(key || ''));
export const mediaMimesFor = (kind: string): string[] => Media.mimesFor(kind || '');
export const mediaMimeAllowed = (kind: string, mime: string): boolean => Media.mimeAllowed(kind || '')(mime || '');
export const mediaKindOfMime = (mime: string): string | null => Maybe.maybe(null)((s: string) => s)(Media.kindOfMime(mime || ''));
export const mediaAcceptFor = (kinds: string[]): string => Media.acceptFor(kinds || []);
export const mediaMaxBytesFor = (kind: string, limits: { image: number; video: number; audio: number }): number | null =>
  Maybe.maybe(null)((n: number) => n)(Media.maxBytesFor(kind || '')({
    image: Number(limits && limits.image) || 0,
    video: Number(limits && limits.video) || 0,
    audio: Number(limits && limits.audio) || 0,
  }));

/* Voice-call state machine (Domain.Call): the 1v1 call lifecycle both ends
   run. The membrane speaks string tags only — callStep(tag, reason, event)
   returns the next {state, reason}; the ADT never crosses. Ended is absorbing,
   Timeout is a no-op in Active (a stale ring timer can never kill a live
   call), and there is deliberately no socket-close event. */
const CALL_STATES: Record<string, unknown> = {
  Idle: Call.Idle.value, Outgoing: Call.Outgoing.value, Incoming: Call.Incoming.value,
  Connecting: Call.Connecting.value, Active: Call.Active.value,
};
const CALL_EVENTS: Record<string, unknown> = {
  Place: Call.Place.value, Ring: Call.Ring.value, Answer: Call.Answer.value,
  RemoteAnswer: Call.RemoteAnswer.value, Connected: Call.Connected.value,
  HangUp: Call.HangUp.value, RemoteEnd: Call.RemoteEnd.value,
  LocalDecline: Call.LocalDecline.value, RemoteDecline: Call.RemoteDecline.value,
  RemoteBusy: Call.RemoteBusy.value, Timeout: Call.Timeout.value,
  Failure: Call.Failure.value, Taken: Call.Taken.value,
  IdleHangUp: Call.IdleHangUp.value,
};
const callStateOf = (tag: string, reason: string): any =>
  tag === 'Ended' ? Call.Ended.create(String(reason || '')) : (CALL_STATES[tag] || Call.Idle.value);
export function callStep(tag: string, reason: string, eventTag: string): { state: string; reason: string } {
  const ev = CALL_EVENTS[String(eventTag || '')];
  if (!ev) return { state: String(tag || 'Idle'), reason: String(reason || '') };
  const next = Call.step(ev)(callStateOf(String(tag || 'Idle'), String(reason || '')));
  return { state: Call.stateTag(next), reason: Call.endReason(next) };
}
export const callInCall = (tag: string): boolean => !!Call.inCall(callStateOf(String(tag || 'Idle'), ''));
export const callRingSecs: number = Call.ringTimeoutSecs;
export const callSetupSecs: number = Call.setupTimeoutSecs;
export const callIdleDefaultSecs: number = Call.idleDefaultSecs;
export const callIdleClampSecs = (n: number): number => Call.idleClampSecs(Math.floor(Number(n) || Call.idleDefaultSecs));
export const callVoiceFloor: number = Call.voiceFloor;
export const callGlareWins = (me: string, other: string): boolean => Call.glareWins(String(me || ''))(String(other || ''));
/* The call log (Domain.Call, 2026-09-13): the event line a call leaves in the
   conversation. callLine(body) -> {tag, secs} | null reads a system word back
   (null = not a call's line); callLineText(body, mine) -> the sentence this
   side reads ('' when not one; mine = I placed the call); callLineMissed(body,
   mine) -> whether it is a miss for this reader (the missed tint);
   callDuration(secs) -> "12 min". callEndReasons is what /call/end accepts. */
export const callLine = (body: string): { tag: string; secs: number } | null =>
  Maybe.maybe(null)((l: any) => ({ tag: Call.callLineTag(l), secs: Call.callLineSecs(l) }))(Call.parseCallLine(String(body == null ? '' : body)));
export const callLineText = (body: string, mine: boolean): string =>
  Maybe.maybe('')(Call.callLineText(!!mine))(Call.parseCallLine(String(body == null ? '' : body)));
export const callLineMissed = (body: string, mine: boolean): boolean =>
  Maybe.maybe(false)(Call.callLineMissedFor(!!mine))(Call.parseCallLine(String(body == null ? '' : body)));
export const callDuration = (secs: number): string => Call.durationLabel(Math.max(0, Math.floor(Number(secs) || 0)));
export const callEndReasons: string[] = Call.endReasons;

/* The social layer's global switch (Domain.Wall). The client reads the LIVE
   state from /config; this is the rule for the raw stored app_settings string,
   which only the admin settings box ever sees — same polarity as the worker, so
   the checkbox and the server can never disagree about what '0' means. */
export const wallEnabledDefault: boolean = Wall.enabledDefault;
export const wallEnabledFrom = (v: any): boolean => Wall.enabledFrom(v == null ? '' : String(v));
/* The verification rule (Domain.Turnstile), read by the admin settings box.
   Absent reads as ON — the same polarity as the social switch, and for the
   same reason: getting it backwards puts every phone back in front of a
   challenge that takes the page down. */
export const turnstileSkipFrom = (v: any): boolean => Turnstile.skipFrom(v == null ? '' : String(v));

/* opsIsEmailAddress(v): the alerts' address rule (Domain.Ops.isEmailAddress —
   the contact form's shape, no empty label). The Platform settings panel
   refuses a typo before the round trip; the worker's settings door is the
   authority and applies the same rule. */
export const opsIsEmailAddress = (v: unknown): boolean => Ops.isEmailAddress(v == null ? '' : String(v).trim());

/* Comments sections (Domain.Comments): the site's own writings that may carry
   one (DETECTED from content/ and the Makefile by scripts/writings.py into the
   generated Domain.Writings — a new article or book lists itself), the CSV
   rule for which are open, the journal switch's polarity (only a
   literal '1' — the OPPOSITE of the social switch, on purpose: these ship
   closed), and the permalink path for a page key ('journal:<id>' → the
   article). The client reads the LIVE state from /config; these are the admin
   settings box's and the audit's rules over the raw stored values. */
export const commentablePages: ReadonlyArray<{ path: string; title: string; kind: string }> = Comments.commentablePages;
export const commentablePaths: ReadonlyArray<string> = Comments.commentablePaths;
export const commentsParseEnabledPages = (csv: any): string[] => Comments.parseEnabledPages(csv == null ? '' : String(csv));
export const commentsSerializeEnabledPages = (paths: string[]): string => Comments.serializeEnabledPages(paths || []);
export const commentsPageEnabled = (csv: any, path: string): boolean => Comments.pageEnabled(csv == null ? '' : String(csv))(String(path || ''));
export const commentsJournalFrom = (v: any): boolean => Comments.journalEnabledFrom(v == null ? '' : String(v));
export const commentsPageHref = (page: any): string => Comments.pageHref(String(page || ''));

/* The librarian's reasoning ladder (Domain.Merecat), read by the reader's
   selector and the admin dials. The server clamps every ask; these are the
   client's courtesy copies of the same rule. */
export const merecatEffortLadder: string[] = Merecat.effortLadder;
export const merecatEffortParse = (fallback: string, v: any): string => Merecat.effortParse(fallback)(v == null ? '' : String(v));
export const merecatEffortClamp = (cap: string, level: string): string => Merecat.effortClamp(cap)(level);
export const merecatEffortLabel = (level: string): string => Merecat.effortLabel(level);
export const merecatReasoningOnFrom = (v: any): boolean => Merecat.reasoningOnFrom(v == null ? '' : String(v));
export const merecatReasoningDefaults: { on: boolean; deflt: string; max: string; mention: string } = Merecat.reasoningDefaults;
/* The librarian's AI budget guard (Domain.Merecat): the resting values and
   the line's parser, read by the admin dials. The worker decides every ask;
   the note a resting librarian shows rides the wire, so the client composes
   no text of its own. */
export const merecatQuotaGuardDefaults: { on: boolean; pct: number } = Merecat.quotaGuardDefaults;
export const merecatQuotaGuardPctFrom = (v: any): number => Merecat.quotaGuardPctFrom(v == null ? '' : String(v));
/* merecat's master switch (Domain.Merecat): closed unless a literal '1' is stored. */
export const merecatSwitchOnFrom = (v: unknown): boolean => Merecat.switchOnFrom(v == null ? '' : String(v));

/* The disk cache's policy (Domain.Cache). `classify` is erased to its tag here
   — 'fresh' | 'stale' | 'expired' — because the store is imperative JS and a PS
   constructor would read as a truthy object on the other side of the boundary.
   `persistable` is the privacy rule: it refuses every /dm/ read, so end-to-end
   plaintext cannot reach localStorage even if a future call site asks it to. */
export const cacheClassify = (age: number, ttl: number): string =>
  Cache.freshnessTag(Cache.classify(Number(age) || 0)(Number(ttl) || 0));
export const cachePersistable = (key: string): boolean => Cache.persistable(String(key || ''));
export const cacheStaleMaxMs: number = Cache.staleMaxMs;
/* An unread count may be painted only while it is fresh (Domain.Cache.badgeShows):
   the chrome asks this before it draws a badge from a stored number. */
export const cacheBadgeShows = (age: number): boolean => Cache.badgeShows(Number(age) || 0);
export const cacheBadgeTtlMs: number = Cache.badgeTtlMs;
export const cacheMaxBytes: number = Cache.maxBytes;
export const cacheSchema: number = Cache.schema;

/* The lists the wire promises (Domain.Wire, 2026-09-17): the listed fields a
   JSON answer breaks — present, and neither a list nor null. The URL may be
   absolute or relative; its query and trailing slash are not the route. A
   refusal (`ok: false`) or a non-object promises nothing. The store and the
   classic transport refuse an answer this names, so a view says "could not be
   loaded" instead of reading a broken list as an empty one. */
export const wireBroken = (method: string, url: string, json: unknown): string[] => {
  if (!json || typeof json !== 'object' || Array.isArray(json) || (json as { ok?: unknown }).ok === false) return [];
  const path = String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  const j = json as Record<string, unknown>;
  const kind = (f: string): string => (!Object.prototype.hasOwnProperty.call(j, f) ? 'absent'
    : j[f] === null ? 'null' : Array.isArray(j[f]) ? 'list' : 'other');
  return Wire.brokenFields(String(method || 'GET').toUpperCase())(path)(kind);
};

/* Pull-to-refresh (Domain.Ptr). The Stage ADT is erased to its tag for the
   same reason every other one is: a PS constructor reads as a truthy object on
   the JS side, so `if (stage)` would always be true. */
export const ptrTravel = (dy: number): number => Ptr.travel(Number(dy) || 0);
export const ptrStage = (t: number): string => Ptr.stageTag(Ptr.stage(Number(t) || 0));
export const ptrThreshold: number = Ptr.threshold;
export const ptrEscalates = (n: number, sinceFirst: number): boolean =>
  Ptr.escalates(Math.floor(Number(n) || 0))(Number(sinceFirst) || 0);

/* A press on the fixed chrome (Domain.Tap): was the finger's lift a tap, a
   drag or a hold? The Verdict ADT is erased to its tag, as every ADT is here. */
export const tapExcursion = (dx: number, dy: number): number => Tap.excursion(Number(dx) || 0)(Number(dy) || 0);
export const tapVerdict = (far: number, ms: number): string => Tap.verdictTag(Tap.verdict(Number(far) || 0)(Number(ms) || 0));
export const tapEchoMs: number = Tap.echoMs;
