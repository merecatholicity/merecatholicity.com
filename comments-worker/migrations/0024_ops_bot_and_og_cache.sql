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
