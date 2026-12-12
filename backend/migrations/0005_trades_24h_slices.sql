-- Trades are sampled as the newest page (≤ 300) of each 6-hour slice of [T0, T0+24h): measured on
-- 92 qualifying pools, 64 had over 3,000 trades in 24h, so full paging cost ≈ 8 calls per card and
-- still only covered the last hours. method says how a row was fetched; slices keeps per-slice
-- counts and completeness.
ALTER TABLE trades_24h_features ADD COLUMN method text NOT NULL DEFAULT 'paged';
ALTER TABLE trades_24h_features ADD COLUMN slices jsonb;
