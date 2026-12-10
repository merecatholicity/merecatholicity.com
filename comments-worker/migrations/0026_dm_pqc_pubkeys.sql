-- dm_pqc_pubkeys (2026-12-10)
-- Additive post-quantum hybrid DM public key (IETF X-Wing / MLKEM768-X25519:
-- 1,216 raw bytes = 1,622 unpadded base64url chars), published alongside the
-- permanent classical X25519 `pubkey` so historical E1/E3 envelopes and mixed
-- active/dormant conversations continue working seamlessly.
ALTER TABLE dm_pubkeys ADD COLUMN pq_pubkey TEXT;
