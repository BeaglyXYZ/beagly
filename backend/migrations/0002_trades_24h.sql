-- First-24h trade features per card pool, from trades/range [T0, T0+24h).
-- Raw trades are not stored (≈1 KB each); the aggregate keeps its source and fetch time.
CREATE TABLE trades_24h_features (
  pool_address    text PRIMARY KEY,
  from_ts         bigint      NOT NULL,
  to_ts           bigint      NOT NULL,      -- inclusive, T0+24h−1s
  status          integer     NOT NULL,      -- status of the last page request
  pages           integer     NOT NULL,
  trades_fetched  integer     NOT NULL,
  complete        boolean     NOT NULL,      -- false: stopped at the page cap, counts are lower bounds
  features        jsonb,                     -- TradeFeatures, null when the first page failed
  source_endpoint text        NOT NULL,      -- path of the first page
  fetched_at      timestamptz NOT NULL
);
