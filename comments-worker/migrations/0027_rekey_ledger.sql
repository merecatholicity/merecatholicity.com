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
