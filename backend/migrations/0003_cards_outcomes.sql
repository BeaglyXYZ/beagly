-- Cards (what the player sees, T0+24h only) and outcomes (labels per rule version).
CREATE TABLE cards (
  pool_address    text PRIMARY KEY,
  base_token      text        NOT NULL,     -- for one-card-per-token selection; never served
  venue           text        NOT NULL,
  t0              bigint      NOT NULL,
  launch_week     date        NOT NULL,
  qualifies       boolean     NOT NULL,     -- first-24h volume ≥ $10k and ≥ 12 active hours
  volume_24h_usd  double precision NOT NULL,
  active_hours    integer     NOT NULL,
  has_trades      boolean     NOT NULL,
  has_liquidity   boolean     NOT NULL,
  features        jsonb       NOT NULL,     -- CardFeatures, passed assertNoLeak
  snapshot_json   text        NOT NULL,     -- canonical JSON bytes of features
  snapshot_sha256 text        NOT NULL,     -- hex, goes into the card meta hash
  sources         jsonb       NOT NULL,     -- [{part, endpoint, fetched_at}] for "tap a number"
  computed_at     timestamptz NOT NULL
);
CREATE INDEX cards_qualifies_idx ON cards (qualifies, venue);

CREATE TABLE outcomes (
  pool_address      text        NOT NULL REFERENCES cards (pool_address) ON DELETE CASCADE,
  rule_version      text        NOT NULL,   -- e.g. R7v1
  rule_code         integer     NOT NULL,   -- u16 in the card meta hash
  horizon_days      integer     NOT NULL,
  label             text        NOT NULL CHECK (label IN ('RUG', 'RUN')),
  p0                double precision NOT NULL,
  p_end             double precision NOT NULL,
  ratio             double precision NOT NULL,
  daily_volumes     jsonb       NOT NULL,   -- oldest first
  price_hit         boolean     NOT NULL,
  volume_hit        boolean     NOT NULL,
  horizon_ts        bigint      NOT NULL,
  source_endpoint   text        NOT NULL,   -- OHLCV request(s) the label was computed from
  source_fetched_at timestamptz NOT NULL,
  computed_at       timestamptz NOT NULL,
  PRIMARY KEY (pool_address, rule_version)
);
CREATE INDEX outcomes_rule_label_idx ON outcomes (rule_version, label);
