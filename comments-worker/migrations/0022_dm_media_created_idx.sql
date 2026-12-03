-- 0022: index the DM media ledger by upload time (2026-12-03).
-- The hourly sweep reads dm_media by age twice, for the retention cap (objects
-- uploaded before the cap) and for orphans (objects past the 15-minute window
-- that nothing names). Both read `created_at < ?`, and without an index each
-- read walked the whole ledger. Additive: an index, nothing dropped.
CREATE INDEX IF NOT EXISTS dm_media_created_idx ON dm_media(created_at);
