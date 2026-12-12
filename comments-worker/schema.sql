-- GENERATED — do not hand-edit. A concatenated snapshot of
-- comments-worker/migrations/ (the source of truth), for reference/grep.
-- Change the schema with a NEW migration + `make migrate`; regenerate with
-- `make schema-snapshot`. The 3 librarian D1s live in schema-librarian.sql.

-- 0000_baseline_comments — the reconciled baseline of the merecatholicity-comments D1
-- database, captured from the previously hand-applied schema.sql (all CREATE ... IF NOT
-- EXISTS, so applying it on the existing prod DB is a no-op that only records the ledger).
-- Managed by `wrangler d1 migrations` now: NEW schema changes = a NEW migrations/NNNN_*.sql,
-- never an edit here. `schema.sql` is a generated snapshot of this directory.

CREATE TABLE IF NOT EXISTS comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  page        TEXT NOT NULL,
  parent_id   INTEGER,
  title       TEXT,
  author_hash TEXT,
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','pending','deleted')),
  created_at  INTEGER NOT NULL,
  ip_hash     TEXT,
  edited_at   INTEGER,
  ai_verdict  TEXT,
  ip          TEXT,
  ua          TEXT,
  os          TEXT,
  tz          TEXT,
  lang        TEXT,
  locked      INTEGER,
  sticky      INTEGER,
  replies     INTEGER,
  last_at     INTEGER
);
CREATE INDEX IF NOT EXISTS comments_page_idx ON comments(page, status, id);

CREATE TABLE IF NOT EXISTS bans (
  hash       TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('author','ip')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_parent_idx ON comments(parent_id, status, id);
-- Author-scoped lookups: the post-history list and the per-member post count
-- (the rank ladder) both filter live board posts by author_hash.
CREATE INDEX IF NOT EXISTS comments_author_idx ON comments(author_hash, page, status);

CREATE TABLE IF NOT EXISTS trusted (
  hash       TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- Locked identities: a reversible account disable. A locked hash is logged out
-- and refused every keyed interaction until unlocked.
CREATE TABLE IF NOT EXISTS locks (
  hash       TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- Banned IP keys, normalized: a v4 address verbatim, a v6 address as its /64
-- prefix (e.g. 2605:59ca:39db:4308::/64), because a client's v6 interface id
-- rotates daily while the delegated /64 does not. Enforced by the worker for
-- logged-in/keyed requests only, never for cached anonymous reads.
CREATE TABLE IF NOT EXISTS ip_bans (
  ip         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- Every IP seen behind a posting identity, so the fingerprint drawer can show
-- and ban both families of a dual-stack user at once. source 'seen' is the
-- verified CF-Connecting-IP (unspoofable); 'claimed' is the other-family
-- address the browser reported from a single-family echo at post time. ip_key
-- is the normalized ban unit (matches ip_bans.ip); ip_display is a real
-- address actually seen, for the admin to read. Not a ledger: the drawer shows
-- only rows seen inside IP_SHOW_DAYS (14), the monthly cron deletes rows idle
-- past IP_KEEP_DAYS (30), and banned keys are exempt from both.
CREATE TABLE IF NOT EXISTS identity_ips (
  hash       TEXT NOT NULL,
  ip_key     TEXT NOT NULL,
  ip_display TEXT NOT NULL,
  family     INTEGER NOT NULL,
  source     TEXT NOT NULL CHECK (source IN ('seen','claimed')),
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  PRIMARY KEY (hash, ip_key)
);
CREATE INDEX IF NOT EXISTS identity_ips_hash_idx ON identity_ips(hash);

-- Direct messages: strictly 1v1, the pair stored in canonical order (a_hash is
-- the lexicographically lower of the two) so one UNIQUE row holds each pair.
-- last_sender keeps your own message from ever reading as unread to you, and
-- the per-side read_at stamps carry the unread state without a per-message flag.
-- a_cleared_at/b_cleared_at are the per-side "delete conversation" stamps: that
-- side sees only messages newer than its stamp (a fresh start), and when both
-- are set with no message past them the whole thread is purged. NULL = never
-- cleared = full history, so every preexisting thread is untouched.
CREATE TABLE IF NOT EXISTS dm_threads (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  a_hash       TEXT NOT NULL,
  b_hash       TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_at      INTEGER NOT NULL,
  last_sender  TEXT NOT NULL,
  msgs         INTEGER NOT NULL DEFAULT 0,
  a_read_at    INTEGER,
  b_read_at    INTEGER,
  a_cleared_at INTEGER,
  b_cleared_at INTEGER,
  -- ttl: disappearing-message lifetime in SECONDS for this conversation. The
  -- clock starts when the RECIPIENT opens a message. NULL = the app default
  -- (7 days). The per-conversation toggle sets 86400 (24h) / 604800 (7d) /
  -- 2592000 (30d); either party may change it and the last write wins for both.
  ttl          INTEGER,
  UNIQUE(a_hash, b_hash)
);
CREATE INDEX IF NOT EXISTS dm_threads_a_idx ON dm_threads(a_hash, last_at);
CREATE INDEX IF NOT EXISTS dm_threads_b_idx ON dm_threads(b_hash, last_at);

-- held = 1 is the shadow hold: a message sent while its sender stood blocked
-- by the recipient. The sender sees it as delivered in their own view; the
-- recipient never does, until an unblock releases it with its original time.
-- enc marks how body is encoded, so the server stays blind and the client knows
-- whether to decrypt: NULL/0 = legacy pre-E2E plaintext (render as-is); 1 = an
-- end-to-end-encrypted member message (body is an opaque "E1.<nonce>.<ct>" blob
-- the client decrypts with the pair's shared X25519 secret); 2 = a system /
-- automated plaintext notice, e.g. a topic-move notice authored by the server
-- (render as-is, labelled). Only enc = 1 is ciphertext; the server never reads
-- any of it. (Existing DBs: ALTER TABLE dms ADD COLUMN enc INTEGER;)
CREATE TABLE IF NOT EXISTS dms (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id   INTEGER NOT NULL,
  sender_hash TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  held        INTEGER,
  enc         INTEGER,
  -- Disappearing-message lifecycle. opened_at = when the RECIPIENT first opened
  -- this message (NULL until then). expires_at = the single shared instant the
  -- row is swept, identical for both sides so a message vanishes for both at
  -- once: created_at + backstop (30d) while unopened, then opened_at + thread
  -- ttl once opened. saved = 1 exempts it from expiry for BOTH (either party may
  -- save; a saved row carries expires_at NULL). media_key = the opaque random R2
  -- object id for a media message (the ciphertext blob; the AES key lives only
  -- inside the E2E body), media_size its ciphertext byte length. media_expired = 1
  -- once the 30-day HARD media cap (Domain.Dm.mediaMaxSeconds) has swept the media
  -- away even though the message itself survives (a saved text/caption keeps
  -- standing; the client renders a "media expired" placeholder in its place).
  -- (Existing DBs: ALTER TABLE dms ADD COLUMN media_expired INTEGER;)
  opened_at    INTEGER,
  expires_at   INTEGER,
  saved        INTEGER,
  media_key    TEXT,
  media_size   INTEGER,
  media_expired INTEGER
);
CREATE INDEX IF NOT EXISTS dms_thread_idx ON dms(thread_id, id);
CREATE INDEX IF NOT EXISTS dms_expires_idx ON dms(expires_at);

-- A block silently holds the blocked party's future messages to the owner.
-- The blocked party is never told; their sends read as delivered to them.
CREATE TABLE IF NOT EXISTS dm_blocks (
  owner_hash   TEXT NOT NULL,
  blocked_hash TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (owner_hash, blocked_hash)
);

-- Optional profile layer over the pseudonymous identity. The hash is the same
-- author_hash used everywhere else; a custom nick, when set, becomes the
-- primary display name while the assigned pseudonym stays the authoritative
-- identifier. Signature, when set, is appended under the author's posts.
CREATE TABLE IF NOT EXISTS profiles (
  hash       TEXT PRIMARY KEY,
  nick       TEXT,
  bio        TEXT,
  signature  TEXT,
  avatar     TEXT,
  faith      TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  -- Settings-gear preferences (Privacy & safety + Notifications). All keyed +
  -- private (never exposed on the public profile read). receipts_mode 'auto'/'off'
  -- gates read receipts reciprocally (off = send none AND see none). notify_reply/
  -- notify_mention/notify_dm are 1 (on, the default) / 0 (off), checked at delivery
  -- (dm off silences only the bell; the message + inbox badge still arrive). NULL =
  -- the default (receipts auto, all notifies on). See Domain.Prefs.
  -- (Existing DBs: ALTER TABLE profiles ADD COLUMN receipts_mode TEXT; +
  --  notify_reply/notify_mention/notify_dm INTEGER.)
  receipts_mode  TEXT,
  notify_reply   INTEGER,
  notify_mention INTEGER,
  notify_dm      INTEGER,
  -- Custom profile @handle: the public URL name (merecatholicity.com/@handle →
  -- profile.html?u=handle), stored lower-cased and unique, distinct from the
  -- free-form display `nick`. NULL = none (the URL falls back to ?u=<hash>). The
  -- format rules live in Domain.Handle; uniqueness is the index below.
  -- (Existing DBs: ALTER TABLE profiles ADD COLUMN handle TEXT;)
  handle         TEXT,
  -- Offsite links (public): a JSON object {website,x,facebook,instagram,tiktok} of
  -- already-normalized https URLs. Each is sanitized by Domain.Links before store
  -- (only http(s) URLs / normalized handle-URLs — never javascript:/data:), since
  -- the value is rendered as an href. NULL = none.
  -- (Existing DBs: ALTER TABLE profiles ADD COLUMN links TEXT;)
  links          TEXT
);
-- One holder per handle (case-insensitive: handles are stored already-lowered).
CREATE UNIQUE INDEX IF NOT EXISTS profiles_handle ON profiles(handle);

-- In-app notifications: one row per event for one recipient. kind 'reply' is a
-- new reply in a thread the recipient watches; 'mention' is an @mention; 'dm' is
-- a direct message (so a DM shows in the notifications list, not only the inbox
-- badge — coalesced to one unread row per sender, carrying topic_id/comment_id 0
-- and jumping to the conversation); 'wall' is a public-post mention or a comment
-- on your post (comment_id = the wall_posts id, jumps to ?post=<id>). The read
-- watermark is a single stamp (read_at NULL = unread), same idiom as the DM read
-- stamps; opening the notifications list stamps them all read. For reply/mention,
-- topic_id is the thread to open and comment_id the exact post to jump to.
-- (Adding a kind — 'wall', 'wall-like' — on an existing DB is a table rebuild:
-- SQLite cannot ALTER a CHECK, so create a new table with the widened CHECK, copy
-- rows, swap. 'wall'/'wall-like' carry comment_id = the wall post id.)
CREATE TABLE IF NOT EXISTS notifications (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_hash TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('reply','mention','dm','wall','wall-like')),
  topic_id       INTEGER NOT NULL,
  comment_id     INTEGER NOT NULL,
  actor_hash     TEXT,
  created_at     INTEGER NOT NULL,
  read_at        INTEGER
);
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications(recipient_hash, id);

-- Threads a member follows. A member auto-watches any thread they post in (topic
-- or reply) and may Watch/Unwatch by hand; every reply fans a 'reply'
-- notification to each watcher but the replier. One row per (member, thread).
CREATE TABLE IF NOT EXISTS watches (
  hash       TEXT NOT NULL,
  topic_id   INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (hash, topic_id)
);
CREATE INDEX IF NOT EXISTS watches_topic_idx ON watches(topic_id);

-- Full-text search over forum posts. An external-content FTS5 index over the
-- comments table's title/body: it stores only the search index, reading the
-- text back from comments by rowid, and the three triggers keep it in lockstep
-- with every insert, edit, and delete. porter stemming lets "conclude" find
-- "concluded"; unicode61 folds diacritics. The index mirrors ALL comments;
-- restricting to live forum rows is done at query time (handleSearch), so no
-- conditional triggers are needed. After creating this on an existing database,
-- run once to index the rows that predate the triggers:
--   INSERT INTO comments_fts(comments_fts) VALUES('rebuild');
CREATE VIRTUAL TABLE IF NOT EXISTS comments_fts USING fts5(
  title, body, content='comments', content_rowid='id', tokenize='porter unicode61'
);
CREATE TRIGGER IF NOT EXISTS comments_ai AFTER INSERT ON comments BEGIN
  INSERT INTO comments_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
CREATE TRIGGER IF NOT EXISTS comments_ad AFTER DELETE ON comments BEGIN
  INSERT INTO comments_fts(comments_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
CREATE TRIGGER IF NOT EXISTS comments_au AFTER UPDATE ON comments BEGIN
  INSERT INTO comments_fts(comments_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO comments_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;

-- Per-user board read state for "new since last visit". One row per thread the
-- member has read; topic_id = 0 is the "read everything up to read_at" floor,
-- set on a member's first arrival so a newcomer sees no wall of new, and reset
-- by "Mark all read". A thread reads as new when its last_at exceeds the reader's
-- read_at for it (or the floor). Mirrors the watches shape and the DM read_at
-- idiom. Orphan rows (vanished topics) are swept by the monthly cron.
CREATE TABLE IF NOT EXISTS thread_reads (
  hash     TEXT NOT NULL,
  topic_id INTEGER NOT NULL,
  read_at  INTEGER NOT NULL,
  PRIMARY KEY (hash, topic_id)
);
CREATE INDEX IF NOT EXISTS thread_reads_hash_idx ON thread_reads(hash);

-- Community reports of a post: one per member per post (UNIQUE). A report never
-- hides the post; it only surfaces it, with its count and reasons, in the
-- Activity audit's Reported queue for an admin to dismiss or delete. Orphan rows
-- (the reported comment gone) are swept by the monthly cron.
CREATE TABLE IF NOT EXISTS reports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id    INTEGER NOT NULL,
  reporter_hash TEXT NOT NULL,
  reason        TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE(comment_id, reporter_hash)
);
CREATE INDEX IF NOT EXISTS reports_comment_idx ON reports(comment_id);

-- The admin roster, the single source of truth for who is an admin. Every row is
-- an equal admin, each removable from the console (owners included). The
-- ADMIN_HASHES env var is only a bootstrap: it seeds this table on first use and
-- re-enables its hashes if the table is ever emptied, so the board can never lock
-- itself out. isAdminHash() reads this table; env counts only while it is empty.
CREATE TABLE IF NOT EXISTS admins (
  hash       TEXT PRIMARY KEY,
  added_by   TEXT,
  created_at INTEGER NOT NULL
);

-- Device push tokens for the mobile-notification landing pad. One row per token
-- (a member may have several devices); re-registering a token refreshes it.
-- deliverPush() reads these only when PUSH_ENABLED is on — until an app and a
-- provider (APNs/FCM/Web Push) exist, the table simply fills and is unused.
CREATE TABLE IF NOT EXISTS push_tokens (
  hash       TEXT NOT NULL,
  platform   TEXT NOT NULL,
  token      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (hash, token)
);
CREATE INDEX IF NOT EXISTS push_tokens_hash_idx ON push_tokens(hash);

-- Published X25519 public keys for the end-to-end-encrypted inbox. Each member
-- derives a keypair deterministically from the secret behind their identity
-- hash and publishes only the PUBLIC half here (POST /dm/pubkey, keyed). To send
-- a DM the client fetches the recipient's pubkey (served in /dm/thread) and
-- encrypts to it; the server never sees a private key and cannot derive one from
-- the hash it stores. pubkey is base64url of 32 bytes. Re-publishing is a no-op
-- (keygen is deterministic), so this upserts. Derived, not backed up.
CREATE TABLE IF NOT EXISTS dm_pubkeys (
  hash       TEXT PRIMARY KEY,
  pubkey     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER
);

-- End-to-end-encrypted DM media objects in the R2 bucket merecatholicity-dm-media
-- (binding MEDIA). key is a random opaque object id — no uploader/recipient in it
-- or in R2 metadata, so the bucket cannot be traced to who uploaded what — and the
-- stored bytes are client-encrypted ciphertext (AES-256-GCM, the key living only
-- inside the E2E message body). size is the ciphertext byte length (for the 10 GB
-- accounting). msg_id links the object to its dms row once the media message is
-- sent (NULL = uploaded-but-unsent, pruned as an orphan after an hour). The
-- object's lifetime follows its message: deleted on expiry / conversation-delete.
CREATE TABLE IF NOT EXISTS dm_media (
  key        TEXT PRIMARY KEY,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  msg_id     INTEGER
);
CREATE INDEX IF NOT EXISTS dm_media_msg_idx ON dm_media(msg_id);

-- Admin-tunable global platform settings: a growing key/value store the admin
-- console edits at runtime (mirroring the librarian's config table). Known keys:
-- media_enabled ('1'/'0'), media_max_bytes (per-upload cap), dm_default_ttl
-- (seconds), dm_backstop_days (unopened-message backstop), dm_media_bytes (the
-- sweep-maintained total R2 usage, display-only). A missing key = coded default.
CREATE TABLE IF NOT EXISTS app_settings (
  k          TEXT PRIMARY KEY,
  v          TEXT NOT NULL,
  updated_at INTEGER,
  updated_by TEXT
);

-- ---- Public posting: walls + the global feed ----------------------------------
-- A "wall" is a member's own stream of PUBLIC posts. You post only to your own
-- wall (author_hash IS the wall owner); a post shows on the author's wall AND in
-- the global feed. Unlike DMs these are public and UNencrypted, and they persist
-- INDEFINITELY unless the admin enables auto-prune (see app_settings wall_prune_*).
-- status mirrors comments: 'live' | 'pending' (held by the AI screen) | 'deleted'.
-- media_key/media_size point at an optional attachment in the WALLMEDIA bucket
-- (served publicly, same-origin). comments is a denormalized live-comment count.
CREATE TABLE IF NOT EXISTS wall_posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  author_hash TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  edited_at   INTEGER,
  status      TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','pending','deleted')),
  media_key   TEXT,
  media_size  INTEGER,
  comments    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS wall_posts_feed_idx ON wall_posts(created_at);
CREATE INDEX IF NOT EXISTS wall_posts_author_idx ON wall_posts(author_hash, created_at);

-- A comment on a public post (text + optional media). Any member may comment on
-- any post. Swept with its post by the prune / delete paths (no FK cascade in D1,
-- so deletes are explicit).
CREATE TABLE IF NOT EXISTS wall_comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id     INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','pending','deleted')),
  media_key   TEXT,
  media_size  INTEGER
);
CREATE INDEX IF NOT EXISTS wall_comments_post_idx ON wall_comments(post_id, id);

-- R2 accounting for public post/comment media (mirrors dm_media). key = the
-- opaque 'wall/<hex>' object id; ref_type 'post'|'comment' + ref_id link it (NULL
-- until the post/comment that carries it is saved; orphan-pruned after an hour).
CREATE TABLE IF NOT EXISTS wall_media (
  key        TEXT PRIMARY KEY,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  ref_type   TEXT,
  ref_id     INTEGER
);
CREATE INDEX IF NOT EXISTS wall_media_ref_idx ON wall_media(ref_type, ref_id);

-- A "like" on a public wall post: one per member per post. The composite PK makes
-- the toggle idempotent (like = INSERT OR IGNORE, unlike = DELETE on the full key)
-- and already indexes both hot paths — the per-post count (WHERE post_id=?) and the
-- "did I like it" point lookup — so no extra index is needed. Public and
-- unencrypted like the posts; the count is computed from this table, not stored.
-- Swept with its post (no FK cascade in D1 — deletes are explicit / orphan-pruned).
CREATE TABLE IF NOT EXISTS wall_likes (
  post_id     INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (post_id, author_hash)
);
-- 0001_shadowban_dm_edit — two moderation/UX additions.
--
-- 1) shadowbans: an admin "global mute" on an identity. A shadowbanned author
--    keeps posting normally (their posts store status='live', their submits
--    succeed) but their public content — forum topics/replies, page comments,
--    and wall posts/comments — is excluded from every OTHER reader's view, never
--    broadcast live, never notifies anyone, never reaches Discord or @merecat.
--    It is NOT a blockedReason (they are not logged out or refused), so they are
--    not really aware of it. Reversible: DELETE the row to un-mute. Separate from
--    `locks` (a visible account disable) and `dm_blocks` (a per-user DM hold).
CREATE TABLE IF NOT EXISTS shadowbans (
  hash       TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  added_by   TEXT
);

-- 2) DM per-message edit + delete(redact). DMs are end-to-end encrypted, so the
--    server stays blind: an EDIT simply replaces the opaque ciphertext body and
--    stamps edited_at (the client shows an "(edited)" marker). A DELETE is a
--    REDACT, not a hard delete: the body/media are cleared, redacted is set to 1,
--    and the row is KEPT with its original expires_at — so a "<redacted>" note
--    stands where the message was until the moment it would have expired anyway,
--    then the ordinary disappearing-message sweep removes it.
ALTER TABLE dms ADD COLUMN edited_at INTEGER;
ALTER TABLE dms ADD COLUMN redacted INTEGER;
-- Per-feed Discord webhook subscriptions.
-- Each row maps one of our own feed URLs (parsed to a normalized `scope`) to a
-- Discord channel webhook. When a fresh LIVE post matches the scope, the worker
-- posts an abbreviated embed to that Discord channel (event-driven, no polling).
-- Independent of the two coarse global webhooks in app_settings, which remain.
CREATE TABLE IF NOT EXISTS discord_hooks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  scope      TEXT NOT NULL,            -- 'topic:219' | 'cat:general' | 'page:/credo.html'
  feed_url   TEXT NOT NULL,            -- the feed URL the admin pasted (shown in the list)
  hook_url   TEXT NOT NULL,            -- the Discord webhook URL (validated by isDiscordWebhook)
  label      TEXT,                     -- optional friendly name
  created_at INTEGER NOT NULL,
  created_by TEXT                      -- admin hash that added it
);
CREATE INDEX IF NOT EXISTS discord_hooks_scope_idx ON discord_hooks (scope);
-- Read-only topics: an admin can mark a topic read-only so ordinary members
-- cannot post to it, while admins still can. Distinct from `locked` (which
-- closes a thread to EVERYONE). Used by the Mere Catholicity Journal, whose
-- entries are admin posts to one read-only topic.
ALTER TABLE comments ADD COLUMN readonly INTEGER DEFAULT 0;
-- Likes on public feed/wall COMMENTS (Facebook-style), the twin of wall_likes on
-- posts: one row per member per comment, composite PK makes the toggle idempotent
-- and indexes both hot paths (per-comment count, "did I like it"). Public and
-- unencrypted; the count is computed, not stored. Swept with its comment/post by
-- the delete/prune paths (no FK cascade in D1 — deletes are explicit).
CREATE TABLE IF NOT EXISTS wall_comment_likes (
  comment_id  INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (comment_id, author_hash)
);
-- Forum attachments + the wall-media emergency valve (media platform Phase A/D).
--
-- comments.media_key/media_size: one optional media object per board comment
-- (topic head or reply), riding the EXISTING wall media pipeline — the
-- wall_media table and the WALLMEDIA bucket — linked as ref_type = 'board'
-- (NOT 'comment', which means a wall comment). The columns are the denormalized
-- read-side pointer, exactly the shape wall_posts/wall_comments carry; NULL =
-- no attachment (every existing row). The FTS5 triggers reference title/body
-- and are untouched by ADD COLUMN.
--
-- media_expired on all three parent tables: stamped by enforceWallMediaCap's
-- 95% emergency valve when it must evict the oldest linked media, so the client
-- renders an honest placeholder instead of a broken tile (the dms.media_expired
-- precedent).
--
-- Additive only; safe to apply under the running worker.
ALTER TABLE comments ADD COLUMN media_key TEXT;
ALTER TABLE comments ADD COLUMN media_size INTEGER;
ALTER TABLE comments ADD COLUMN media_expired INTEGER;
ALTER TABLE wall_posts ADD COLUMN media_expired INTEGER;
ALTER TABLE wall_comments ADD COLUMN media_expired INTEGER;
-- Per-section media accounting (2026-08-02): which SECTION a wall_media upload
-- belongs to — 'wall' (the public feed + member walls) or 'board' (the
-- community forum). Stamped at upload from the route (/wall/media vs
-- /board/media), RE-STAMPED at claim/link time to follow the claiming parent,
-- so for every linked row ctx = 'board' ⇔ ref_type = 'board' and
-- ctx = 'wall' ⇔ ref_type ∈ ('post','comment'). ref_type stays the visibility
-- truth; ctx is the accounting dimension — per-section storage budgets,
-- purge-all, and age retention all scope on it. Readers COALESCE(ctx, 'wall')
-- for belt-and-braces robustness.
ALTER TABLE wall_media ADD COLUMN ctx TEXT;
UPDATE wall_media SET ctx = CASE WHEN ref_type = 'board' THEN 'board' ELSE 'wall' END;
CREATE INDEX IF NOT EXISTS wall_media_ctx_idx ON wall_media(ctx, created_at);
-- Mutes follow the member (like blocks): the client's device-local mute list
-- gains a server copy on the profiles row, merged by the client on load and
-- written through on every toggle. A JSON array of 64-hex hashes, capped
-- client-side and clamped server-side.
ALTER TABLE profiles ADD COLUMN muted TEXT;

-- Wall comments become editable by their author like posts (wall_posts carried
-- edited_at from the baseline; wall_comments lacked it).
ALTER TABLE wall_comments ADD COLUMN edited_at INTEGER;

-- Saved posts: the save-for-later idiom (DM save, merecat saved threads)
-- extended to the two main content surfaces. kind 'topic' refs a forum topic
-- id, kind 'wall' refs a wall post id. One row per member per item.
CREATE TABLE IF NOT EXISTS bookmarks (
  hash       TEXT    NOT NULL,
  kind       TEXT    NOT NULL CHECK (kind IN ('topic','wall')),
  ref        INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (hash, kind, ref)
);
-- Add 'merecat' to the notifications kind CHECK (the answer-ready bell: the
-- librarian finished a long generation while the asker was away). SQLite
-- cannot ALTER a CHECK, so this is the table-swap idiom the 'dm' kind used,
-- all rows preserved.
CREATE TABLE notifications_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_hash TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('reply','mention','dm','wall','wall-like','merecat')),
  topic_id       INTEGER NOT NULL,
  comment_id     INTEGER NOT NULL,
  actor_hash     TEXT,
  created_at     INTEGER NOT NULL,
  read_at        INTEGER
);
INSERT INTO notifications_new (id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at)
  SELECT id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications(recipient_hash, id);
-- Add 'call' to the notifications kind CHECK (the missed-call bell: someone
-- rang while the member was away — inserted coalesced by notifyCall, marked
-- read by the answer handler). SQLite cannot ALTER a CHECK, so this is the
-- table-swap idiom 'dm' and 'merecat' used, all rows preserved.
CREATE TABLE notifications_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_hash TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('reply','mention','dm','wall','wall-like','merecat','call')),
  topic_id       INTEGER NOT NULL,
  comment_id     INTEGER NOT NULL,
  actor_hash     TEXT,
  created_at     INTEGER NOT NULL,
  read_at        INTEGER
);
INSERT INTO notifications_new (id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at)
  SELECT id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications(recipient_hash, id);
-- Per-message DM likes: one flag per side of the canonical pair (a = lower
-- hash, b = higher — the dm_threads ordering). Metadata only, like opened_at:
-- the server never sees message plaintext. Dies with the row; no new sweeps.
ALTER TABLE dms ADD COLUMN liked_a INTEGER;
ALTER TABLE dms ADD COLUMN liked_b INTEGER;
-- The member-level voice-calls opt-out (the Settings gear's Privacy switch):
-- profiles.calls_ok NULL/1 = takes calls (the default), 0 = does not.
-- Enforced server-side in handleCallOffer with the SAME fake-success a
-- dm_block gets — a caller cannot tell "declined by preference" from
-- "did not pick up" (the standing indistinguishability law).
ALTER TABLE profiles ADD COLUMN calls_ok INTEGER;
-- Per-message DM reactions (2026-09-10): one emoji per side of the canonical
-- pair (a = lower hash, b = higher — the dm_threads ordering), the WhatsApp
-- press-and-hold picker in place of the 2026-08-03 heart. Metadata only, like
-- opened_at and liked_a/liked_b before it: the server never sees the message
-- plaintext, and the value is validated by the kernel (Domain.Dm.normalizeReaction
-- — exactly one emoji, or one of our own custom-pack :tokens:). Every old like
-- is carried forward as the ❤️ reaction (the same bytes as the quick bar's heart,
-- U+2764 U+FE0F); liked_a/liked_b are then left behind unread — the ledger is
-- additive and a column is never dropped. Dies with the row; no new sweeps.
ALTER TABLE dms ADD COLUMN react_a TEXT;
ALTER TABLE dms ADD COLUMN react_b TEXT;
UPDATE dms SET react_a = '❤️' WHERE COALESCE(liked_a, 0) = 1;
UPDATE dms SET react_b = '❤️' WHERE COALESCE(liked_b, 0) = 1;
-- Last seen (2026-09-11): the moment a member's last live socket closed, for
-- the "Last seen …" line beside Offline in a conversation header and on a
-- profile. Written by the BoardHub Durable Object alone — the one party that
-- knows a member's presence mode, which rides the socket's auth frame, never a
-- column: stamped at the last disconnect under "auto", and CLEARED whenever a
-- socket authenticates under "off" (appear offline), so a member who hides
-- their presence has no stamp to serve. NULL = never seen, or hidden.
ALTER TABLE profiles ADD COLUMN last_seen_at INTEGER;
-- Reactions on public posts (2026-09-12): the board's posts (topic heads,
-- replies and article-page comments — every row of `comments`), the feed's
-- posts and the feed's comments, in ONE ledger. One reaction per member per
-- target — any single emoji or one of our custom-pack tokens, validated by
-- Domain.Reaction.normalizeReaction exactly as a DM reaction is — so the
-- press-and-hold that a message answers to answers on every post too.
--
-- The feed's ❤️ likes are carried forward as the ❤️ reaction (U+2764 U+FE0F,
-- the quick bar's own bytes — the way 0012 carried the DM heart), and
-- wall_likes / wall_comment_likes are then left behind unread: the ledger
-- never drops a table. The composite key makes the toggle idempotent and
-- indexes both hot paths (the per-target tally and "what did I put"); the
-- author index serves the viewer's batched "mine" lookup.
CREATE TABLE IF NOT EXISTS reactions (
  target      TEXT NOT NULL CHECK (target IN ('post','wall','wallc')),
  target_id   INTEGER NOT NULL,
  author_hash TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (target, target_id, author_hash)
);
CREATE INDEX IF NOT EXISTS reactions_author_idx ON reactions(author_hash, target, target_id);
INSERT OR IGNORE INTO reactions (target, target_id, author_hash, emoji, created_at)
  SELECT 'wall', post_id, author_hash, '❤️', created_at FROM wall_likes;
INSERT OR IGNORE INTO reactions (target, target_id, author_hash, emoji, created_at)
  SELECT 'wallc', comment_id, author_hash, '❤️', created_at FROM wall_comment_likes;

-- A reaction is a notification too: 'react' (a board post — topic_id the
-- thread, comment_id the post), 'wall-react' (comment_id the feed post,
-- topic_id the feed comment, or 0 for the post itself) and 'dm-react'
-- (comment_id the message; jumps to the conversation, landing on it). The
-- word is always "reacted" — never the emoji, never "liked". SQLite cannot
-- ALTER a CHECK, so this is the table-swap idiom 'dm', 'merecat' and 'call'
-- used, all rows preserved; the kind list is Domain.Notif.kinds.
CREATE TABLE notifications_new (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_hash TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('reply','mention','dm','wall','wall-like','merecat','call','react','wall-react','dm-react')),
  topic_id       INTEGER NOT NULL,
  comment_id     INTEGER NOT NULL,
  actor_hash     TEXT,
  created_at     INTEGER NOT NULL,
  read_at        INTEGER
);
INSERT INTO notifications_new (id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at)
  SELECT id, recipient_hash, kind, topic_id, comment_id, actor_hash, created_at, read_at FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications(recipient_hash, id);
-- The pending-call store (2026-09-12): a call's offer, kept for the ring so a
-- callee whose app was closed can still answer it — the push that rang their
-- phone opens the app with the call's id, the app asks for the offer, rings,
-- and answers; before this the offer lived only on the live socket, and a
-- callee without one could only ever be told of a missed call. One row per
-- call (the caller mints the id): who called whom, the SDP offer (≤32 KB,
-- transient — a call is answered or missed within the minute), when; stamped
-- answered_at by /call/answer and missed_at by the miss (the caller's
-- /call/end on no answer, or the hourly sweep's backstop), which is what
-- makes recording a miss idempotent. Rows go a day later. Not a call log:
-- the missed call's record is the thread's own line and the bell.
CREATE TABLE IF NOT EXISTS calls_pending (
  call        TEXT PRIMARY KEY,
  from_hash   TEXT NOT NULL,
  to_hash     TEXT NOT NULL,
  sdp         TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  answered_at INTEGER,
  missed_at   INTEGER
);
CREATE INDEX IF NOT EXISTS calls_pending_to_idx ON calls_pending(to_hash, created_at);
-- 0016_dm_members (2026-09-13): ONE member model for every conversation, the
-- per-member reaction ledger, the per-message sealed keys of envelope v2, and
-- the media reference ledger behind forwarding. A pair is a thread with two
-- member rows; a group is a thread with up to Domain.Dm.maxMembers. The six
-- pair columns of dm_threads are carried across NULLABLE and left behind
-- unread (0012's rule: the ledger is additive, a column is never dropped) —
-- only their NOT NULL forces the table-swap idiom 0008/0009/0014 used.
-- Order matters: every backfill that needs a_hash/b_hash runs BEFORE the drop.

-- 1. The thread, rebuilt. kind 0 = pair, 1 = group — deliberately without a
--    CHECK: the Notif kind lock reads the newest migration that constrains a
--    kind column, and this one is not about bells. pair_key = lower||'|'||higher,
--    NULL for a group (a UNIQUE index treats NULLs as distinct), which
--    replaces UNIQUE(a_hash, b_hash) as the one-thread-per-pair rule.
CREATE TABLE dm_threads_new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         INTEGER NOT NULL DEFAULT 0,
  pair_key     TEXT,
  name         TEXT,
  created_at   INTEGER NOT NULL,
  created_by   TEXT,
  last_at      INTEGER NOT NULL,
  last_sender  TEXT NOT NULL,
  msgs         INTEGER NOT NULL DEFAULT 0,
  ttl          INTEGER,
  a_hash       TEXT,      -- legacy, unread after 0016
  b_hash       TEXT,      -- legacy
  a_read_at    INTEGER,   -- legacy
  b_read_at    INTEGER,   -- legacy
  a_cleared_at INTEGER,   -- legacy
  b_cleared_at INTEGER    -- legacy
);
INSERT INTO dm_threads_new (id, kind, pair_key, name, created_at, created_by, last_at, last_sender, msgs, ttl,
                            a_hash, b_hash, a_read_at, b_read_at, a_cleared_at, b_cleared_at)
  SELECT id, 0, a_hash || '|' || b_hash, NULL, created_at, NULL, last_at, last_sender, msgs, ttl,
         a_hash, b_hash, a_read_at, b_read_at, a_cleared_at, b_cleared_at FROM dm_threads;
-- The AUTOINCREMENT high-water mark: a copy sets the new table's sequence to
-- the MAX id copied, not to the old seq, so a deleted thread's id would be
-- minted again (its stray messages and backfilled bells would re-attach to a
-- stranger's thread). A sentinel row at the old seq, then deleted, carries
-- the mark portably (no write to sqlite_sequence itself).
INSERT INTO dm_threads_new (id, kind, created_at, last_at, last_sender, msgs)
  SELECT seq, 0, 0, 0, '', 0 FROM sqlite_sequence
  WHERE name = 'dm_threads' AND seq > (SELECT COALESCE(MAX(id), 0) FROM dm_threads_new);
DELETE FROM dm_threads_new WHERE last_sender = '' AND created_at = 0;

-- 2. Members. left_at NULL = current; joined_at is what a member sees from
--    (>=, so the "X added Y" line written in the same second is theirs);
--    read_at / cleared_at are the per-member stamps a_/b_ used to carry.
CREATE TABLE IF NOT EXISTS dm_members (
  thread_id  INTEGER NOT NULL,
  hash       TEXT NOT NULL,
  joined_at  INTEGER NOT NULL,
  left_at    INTEGER,
  read_at    INTEGER,
  cleared_at INTEGER,
  added_by   TEXT,
  PRIMARY KEY (thread_id, hash)
);
CREATE INDEX IF NOT EXISTS dm_members_hash_idx ON dm_members(hash, left_at);
INSERT OR IGNORE INTO dm_members (thread_id, hash, joined_at, read_at, cleared_at)
  SELECT id, a_hash, created_at, a_read_at, a_cleared_at FROM dm_threads;
INSERT OR IGNORE INTO dm_members (thread_id, hash, joined_at, read_at, cleared_at)
  SELECT id, b_hash, created_at, b_read_at, b_cleared_at FROM dm_threads;

-- 3. Reactions: one per member per message; react_a/react_b carried across
--    (dated by the message — the columns never said when) and left unread.
CREATE TABLE IF NOT EXISTS dm_reactions (
  msg_id     INTEGER NOT NULL,
  hash       TEXT NOT NULL,
  emoji      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (msg_id, hash)
);
INSERT OR IGNORE INTO dm_reactions (msg_id, hash, emoji, created_at)
  SELECT m.id, t.a_hash, m.react_a, m.created_at FROM dms m JOIN dm_threads t ON t.id = m.thread_id
  WHERE m.react_a IS NOT NULL AND m.react_a != '';
INSERT OR IGNORE INTO dm_reactions (msg_id, hash, emoji, created_at)
  SELECT m.id, t.b_hash, m.react_b, m.created_at FROM dms m JOIN dm_threads t ON t.id = m.thread_id
  WHERE m.react_b IS NOT NULL AND m.react_b != '';

-- 4. Envelope v2: the message's content key K, sealed once per member (a
--    nacl.box to the member's published key) and served to that member alone.
--    A member added later has no row for earlier words — no history. Dies
--    with the message.
CREATE TABLE IF NOT EXISTS dm_keys (
  msg_id  INTEGER NOT NULL,
  hash    TEXT NOT NULL,
  sealed  TEXT NOT NULL,
  PRIMARY KEY (msg_id, hash)
);

-- 5. Media references: a forwarded attachment is not re-uploaded, so one R2
--    object may be named by several messages in several threads and lives
--    until the LAST reference goes (releaseMediaRefs). dm_media.msg_id
--    retires, unread, never dropped.
CREATE TABLE IF NOT EXISTS dm_media_refs (
  key    TEXT NOT NULL,
  msg_id INTEGER NOT NULL,
  PRIMARY KEY (key, msg_id)
);
CREATE INDEX IF NOT EXISTS dm_media_refs_msg_idx ON dm_media_refs(msg_id);
INSERT OR IGNORE INTO dm_media_refs (key, msg_id) SELECT media_key, id FROM dms WHERE media_key IS NOT NULL;
INSERT OR IGNORE INTO dm_media_refs (key, msg_id) SELECT key, msg_id FROM dm_media WHERE msg_id IS NOT NULL;

-- 6. Who saved it (Snapchat names the saver).
ALTER TABLE dms ADD COLUMN saved_by TEXT;

-- 7. The swap, then the indexes the readers use.
DROP TABLE dm_threads;
ALTER TABLE dm_threads_new RENAME TO dm_threads;
CREATE UNIQUE INDEX IF NOT EXISTS dm_threads_pair_idx ON dm_threads(pair_key);
CREATE INDEX IF NOT EXISTS dm_threads_last_idx ON dm_threads(last_at);
-- The legacy pair uniqueness, kept one deploy: the worker built before this
-- migration upserts a pair with ON CONFLICT(a_hash, b_hash), and the ledger is
-- applied BEFORE the deploy — a failed deploy must leave it able to write.
-- NULLs are distinct here too, so groups (NULL a_hash/b_hash) never collide.
CREATE UNIQUE INDEX IF NOT EXISTS dm_threads_ab_idx ON dm_threads(a_hash, b_hash);

-- 8. Bells by thread: a DM bell names its conversation in topic_id now (0 =
--    unbackfilled legacy, still cleared by actor one deploy). A reaction's
--    bell takes its message's thread; the rest the pair's.
UPDATE notifications SET topic_id = (SELECT thread_id FROM dms WHERE dms.id = notifications.comment_id)
  WHERE kind = 'dm-react' AND topic_id = 0 AND EXISTS (SELECT 1 FROM dms WHERE dms.id = notifications.comment_id);
UPDATE notifications SET topic_id = (
    SELECT t.id FROM dm_threads t WHERE t.pair_key = CASE WHEN recipient_hash < actor_hash
      THEN recipient_hash || '|' || actor_hash ELSE actor_hash || '|' || recipient_hash END)
  WHERE kind IN ('dm','dm-react','call') AND topic_id = 0 AND actor_hash IS NOT NULL AND EXISTS (
    SELECT 1 FROM dm_threads t WHERE t.pair_key = CASE WHEN recipient_hash < actor_hash
      THEN recipient_hash || '|' || actor_hash ELSE actor_hash || '|' || recipient_hash END);
-- The call log (2026-09-13): a call's outcome is recorded ONCE into the
-- conversation as a muted event line — missed, declined, or answered with its
-- length — the way every major chat app does it. `ended_at` is the lock: the
-- first report of an end (from either party, or the hourly sweep's backstop)
-- stamps it and writes the line; every later report changes nothing.
-- `outcome` names what was recorded ('missed' | 'declined' | 'answered' |
-- 'failed'); an answered call's length is ended_at - answered_at. missed_at
-- stays what it was (the miss's own stamp, and the pre-0017 rows' lock).
ALTER TABLE calls_pending ADD COLUMN ended_at INTEGER;
ALTER TABLE calls_pending ADD COLUMN outcome TEXT;
-- Turnstile's record, made real (2026-09-17). `isEstablished` — the rule that
-- spares an identity the challenge (Domain.Turnstile), and the gate on uploads,
-- calls and the first DM — read "has a profiles row, a comment or a wall post".
-- But since 2026-09-16 a profiles row is what ANY keyed read leaves behind
-- (registerMember), so a fresh key became "established" by reading the board
-- once, and the challenge asked nothing of anyone: 54 rows stood where 8
-- identities had ever posted or saved a profile.
--
-- `verified_at` is the record the rule always meant: the second an identity
-- passed a Cloudflare challenge (verifyTurnstile stamps it on siteverify's yes).
-- NULL = never passed one.
ALTER TABLE profiles ADD COLUMN verified_at INTEGER;

-- The backfill keeps every existing member exempt: a challenge stands behind
-- each of these acts already (a post, a feed post, a DM send and the profile
-- save are all Turnstile-gated), so nobody who has ever written here is asked
-- again. A bare row — "has read something" — is deliberately NOT covered, nor
-- is a published DM key (the client publishes one on every hop).
UPDATE profiles SET verified_at = created_at
WHERE verified_at IS NULL AND (
  nick IS NOT NULL OR bio IS NOT NULL OR signature IS NOT NULL
  OR avatar IS NOT NULL OR handle IS NOT NULL OR links IS NOT NULL
  OR EXISTS (SELECT 1 FROM comments   c WHERE c.author_hash = profiles.hash)
  OR EXISTS (SELECT 1 FROM wall_posts w WHERE w.author_hash = profiles.hash)
  OR EXISTS (SELECT 1 FROM dms        m WHERE m.sender_hash = profiles.hash)
);

-- The headless kit's own identities (webtest/.testkeys), whose hashes are the
-- public HIDDEN_HASHES var: no browser driven by a script can solve a
-- challenge, so the write suites would stop dead. Stamping them is a fact
-- about them, not a rule — nothing in the worker reads a list of hashes to
-- decide this, and each still needs its KEY, which lives only on the owner's
-- box. Rotating a test key means stamping the new hash (webtest/POLICY.md).
UPDATE profiles SET verified_at = created_at
WHERE verified_at IS NULL AND hash IN (
  '2a2f97abc4dd1649ef31bb815f6181dcee63b76963cb73cd8fe15b77bf53a681',
  '431230bb0b4e1fab7e2299b612b21bbcc7cf54016b56389d9ac30d1ef70dabf8',
  'ff116db3c9e37db220330232046fddff87119e0339d668469ee911597536ddb0'
);
-- retire_pair_columns (2026-10-17). Additive is not forever: four entries of
-- tests/_support/retirements.json fell due on 2026-10-14, each a column or a
-- table nothing has read since the member model (0016) and the reactions
-- ledgers (0012, 0014) replaced it. The owner chose to retire them (the
-- 2026-10-15 nightly thread); the daily backup of 2026-10-16 stands behind it.
--
-- What goes is what NO worker touches, this one or the one it replaces: the
-- ledger is applied BEFORE `wrangler deploy`, so for those seconds the old
-- worker is still serving, and a column it still writes must outlive it. The
-- three it writes (dm_threads.a_hash / b_hash on a pair's first word and on a
-- rekey; dm_media.msg_id, NULL on every upload) stop being written by this
-- deploy and are dropped by the NEXT migration — their own ledger entry.
--
-- SQLite refuses to drop an indexed column, so each index goes first.

-- 1. A pair's per-side stamps: dm_members holds read_at / cleared_at per member.
--    The legacy pair uniqueness goes too: its one reader was the pre-0016
--    worker's ON CONFLICT(a_hash, b_hash), and pair_key's own unique index is
--    the one-room-per-pair rule.
DROP INDEX IF EXISTS dm_threads_ab_idx;
ALTER TABLE dm_threads DROP COLUMN a_read_at;
ALTER TABLE dm_threads DROP COLUMN b_read_at;
ALTER TABLE dm_threads DROP COLUMN a_cleared_at;
ALTER TABLE dm_threads DROP COLUMN b_cleared_at;

-- 2. A pair's per-side reaction and heart: dm_reactions holds one per member.
ALTER TABLE dms DROP COLUMN react_a;
ALTER TABLE dms DROP COLUMN react_b;
ALTER TABLE dms DROP COLUMN liked_a;
ALTER TABLE dms DROP COLUMN liked_b;

-- 3. The message an object belonged to: dm_media_refs names every message that
--    shares it. The index goes now (nothing reads by msg_id); the column next.
DROP INDEX IF EXISTS dm_media_msg_idx;

-- 4. The feed's likes, frozen since 0014 carried each across as a ❤️ reaction.
DROP TABLE IF EXISTS wall_likes;
DROP TABLE IF EXISTS wall_comment_likes;
-- retire_legacy_writes (2026-10-19). The second half of 0019: the three
-- legacy columns that 0019 stopped writing but could not drop, because the
-- worker it replaced still wrote them while the ledger ran ahead of `wrangler
-- deploy`. 0019's worker is the one deployed now and names none of them
-- (tests/worker/migration_0019.test.ts), so nothing serving reads or writes
-- what goes here, before this deploy or after it. The owner chose to drop them
-- (the 2026-10-15 nightly thread).
--
-- Nothing is lost: a pair's two hashes are its pair_key ('a|b', backfilled by
-- 0016 and written on every first word since), and every media object's
-- message is a dm_media_refs row (0016 copied each msg_id there). The indexes
-- on all three went in 0019.

-- 1. A pair's two sides: dm_members holds the members, pair_key the pair.
ALTER TABLE dm_threads DROP COLUMN a_hash;
ALTER TABLE dm_threads DROP COLUMN b_hash;

-- 2. An object's messages: dm_media_refs names every message an object
--    serves (forwards included); the object dies with its last reference.
ALTER TABLE dm_media DROP COLUMN msg_id;
-- 0021: read the DM bells from before 0016 (2026-11-16).
-- Since 0016 every DM bell (a message, a reaction, a missed call) names its
-- conversation in topic_id. A bell from before carries 0 and was matched by its
-- sender, a legacy clause the retirement ledger set for 2026-11-16. Two such
-- bells still stood unread in October. Reading them here lets the clause go:
-- after this, opening a conversation reads its bells by the thread alone.
UPDATE notifications SET read_at = CAST(strftime('%s', 'now') AS INTEGER)
 WHERE kind IN ('dm', 'dm-react', 'call') AND topic_id = 0 AND read_at IS NULL;
-- 0022: index the DM media ledger by upload time (2026-12-03).
-- The hourly sweep reads dm_media by age twice, for the retention cap (objects
-- uploaded before the cap) and for orphans (objects past the 15-minute window
-- that nothing names). Both read `created_at < ?`, and without an index each
-- read walked the whole ledger. Additive: an index, nothing dropped.
CREATE INDEX IF NOT EXISTS dm_media_created_idx ON dm_media(created_at);
-- profile_faith_detail (2026-12-08)
ALTER TABLE profiles ADD COLUMN faith_detail TEXT;
-- ops_bot_and_og_cache (2026-12-10)
-- 1. Persistent Open Graph link-preview cache for public surfaces (forum, feed,
--    member walls). Private DMs never read or write this table.
CREATE TABLE IF NOT EXISTS og_cache (
  url_hash    TEXT PRIMARY KEY,
  url         TEXT NOT NULL,
  ok          INTEGER NOT NULL DEFAULT 0,
  title       TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  site_name   TEXT NOT NULL DEFAULT '',
  domain      TEXT NOT NULL DEFAULT '',
  image_url   TEXT,
  image_ok    INTEGER NOT NULL DEFAULT 0,
  fetched_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS og_cache_fetched_idx ON og_cache(fetched_at);

-- 2. Dedicated System notices bot identity (decoupled from merecat, so
--    automated health, backup, and usage notices arrive even when merecat is off).
INSERT INTO profiles (hash, nick, bio, signature, faith, created_at, updated_at)
VALUES (
  'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77',
  'System notices',
  'Automated health, backup, and usage notices for site administrators.',
  NULL,
  NULL,
  CAST(strftime('%s', 'now') AS INTEGER),
  CAST(strftime('%s', 'now') AS INTEGER)
)
ON CONFLICT(hash) DO UPDATE SET
  nick = excluded.nick,
  bio = excluded.bio,
  updated_at = excluded.updated_at;

-- 3. Idempotently migrate any existing automated alert DM threads and
--    notifications from MERECAT_BOT to OPS_BOT.
UPDATE dm_members
SET hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
WHERE hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc'
  AND NOT EXISTS (
    SELECT 1 FROM dm_members x
    WHERE x.thread_id = dm_members.thread_id
      AND x.hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
  );
DELETE FROM dm_members
WHERE hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc';

UPDATE dms
SET sender_hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
WHERE sender_hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc';

UPDATE dm_threads
SET last_sender = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
WHERE last_sender = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc';

UPDATE dm_reactions
SET hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
WHERE hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc'
  AND NOT EXISTS (
    SELECT 1 FROM dm_reactions x
    WHERE x.msg_id = dm_reactions.msg_id
      AND x.hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
  );
DELETE FROM dm_reactions
WHERE hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc';

UPDATE notifications
SET actor_hash = 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
WHERE actor_hash = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc'
  AND kind IN ('dm', 'dm-react', 'call');

UPDATE dm_threads
SET pair_key = (
  SELECT CASE
    WHEN m.hash < 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
      THEN m.hash || '|cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
    ELSE 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77|' || m.hash
  END
  FROM dm_members m
  WHERE m.thread_id = dm_threads.id
    AND m.hash != 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
  LIMIT 1
)
WHERE (substr(pair_key, 1, 65) = 'efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc|'
    OR substr(pair_key, -65) = '|efb94d8de69dc537e2bba1facbd9db3f849f3927593488d19c07629ce35f54cc')
  AND EXISTS (
    SELECT 1 FROM dm_members m
    WHERE m.thread_id = dm_threads.id
      AND m.hash != 'cf665e6aeeb0f3aa4bb9915aa8fc8e8f10a2686d5474135196adc9b9f9860d77'
  );
-- post_og_choice (2026-12-10)
-- Persist the author's link-preview choice on public posts and comments:
--   NULL      : automatic resolution (pick highest-information card in body)
--   ''        : explicitly dismissed via × (display no social preview)
--   'http...' : canonical URL pinned from body at post/edit time
ALTER TABLE comments ADD COLUMN og_url TEXT;
ALTER TABLE wall_posts ADD COLUMN og_url TEXT;
ALTER TABLE wall_comments ADD COLUMN og_url TEXT;
-- dm_pqc_pubkeys (2026-12-10)
-- Additive post-quantum hybrid DM public key (IETF X-Wing / MLKEM768-X25519:
-- 1,216 raw bytes = 1,622 unpadded base64url chars), published alongside the
-- permanent classical X25519 `pubkey` so historical E1/E3 envelopes and mixed
-- active/dormant conversations continue working seamlessly.
ALTER TABLE dm_pubkeys ADD COLUMN pq_pubkey TEXT;
-- 0027_rekey_ledger (2026-12-11)
-- Permanently revoke rotated account hashes across both comments D1 and
-- librarian LIBDB, and record LIBDB chat/usage transfer state so rotation is
-- retryable before reporting completion.
CREATE TABLE IF NOT EXISTS rekey_ledger (
  old_hash     TEXT PRIMARY KEY,
  new_hash     TEXT NOT NULL,
  lib_migrated INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rekey_ledger_new_idx ON rekey_ledger(new_hash, lib_migrated);
