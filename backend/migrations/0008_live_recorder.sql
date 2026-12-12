-- Live recorder (issue #15): new Solana pools are registered as they are born (WebSocket
-- OnchainNewToken, or the megafilter poll), snapshotted at T0+24h (token info, top holders,
-- OHLCV, trades), and settled at T0+7d (R6v1, the answer) and T0+30d (R7v1, "what came after").
-- Settled cards are promoted into `cards` / `outcomes` (origin 'live') so card sets and the
-- Detective use them like any other card. All state is here, so the worker resumes after a restart.

CREATE TABLE live_pools (
  pool_address    text PRIMARY KEY,
  token_address   text        NOT NULL,     -- the new token (never served before the reveal)
  token_name      text,                     -- reveal-only
  token_symbol    text,                     -- reveal-only
  dex             text,                     -- null until pool info is read (WebSocket events carry none)
  t0              bigint      NOT NULL,     -- pool creation, unix seconds
  origin          text        NOT NULL CHECK (origin IN ('ws', 'poll')),
  event_type      text        NOT NULL,     -- dex_new | launchpad_graduated | megafilter
  from_pool       text,                     -- launchpad pool a graduated token came from
  source_endpoint text        NOT NULL,     -- 'wss:OnchainNewToken' or the megafilter path
  received_at     timestamptz NOT NULL,
  -- waiting_24h → recorded_24h → carded (waiting for result) → settled_7d → settled_30d
  -- terminal: ignored | not_qualifying | missed | failed
  stage           text        NOT NULL DEFAULT 'waiting_24h',
  stage_reason    text,
  attempts        integer     NOT NULL DEFAULT 0,  -- failed attempts at the current stage
  next_due_at     bigint,                   -- unix seconds; null for terminal stages
  last_error      text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_pools_due_idx ON live_pools (next_due_at) WHERE next_due_at IS NOT NULL;
CREATE INDEX live_pools_stage_idx ON live_pools (stage);

-- What was read while the pool was 24 hours old. Raw responses are not kept: only the fields the
-- card and the reveal use, each with its endpoint and fetch time.
CREATE TABLE live_snapshots (
  pool_address    text PRIMARY KEY REFERENCES live_pools (pool_address) ON DELETE CASCADE,
  t0              bigint      NOT NULL,
  at24h           jsonb       NOT NULL,     -- At24h (null fields = unknown)
  at24h_sources   jsonb       NOT NULL,     -- [At24hSource]
  token_info      jsonb,                    -- security / holder / GT fields of token info, as read
  top_holders     jsonb,                    -- summary: n, n_lp, top10 shares, last_updated_at
  pool_info       jsonb,                    -- dex, base/quote token, pool_created_at, reserve, fdv at T0+24h
  precheck        jsonb,                    -- OHLCV features so far, the reason a pool was dropped
  recorded_at     timestamptz NOT NULL
);

-- The card, built once the last hourly candle of the card window has closed.
CREATE TABLE live_cards (
  pool_address    text PRIMARY KEY REFERENCES live_pools (pool_address) ON DELETE CASCADE,
  qualifies       boolean     NOT NULL,
  p0              double precision NOT NULL,  -- never served before the reveal
  features        jsonb       NOT NULL,     -- CardFeatures + at24h, passed assertNoLeak with live provenance
  snapshot_json   text        NOT NULL,
  snapshot_sha256 text        NOT NULL,
  sources         jsonb       NOT NULL,     -- [{part, endpoint, fetched_at}]
  built_at        timestamptz NOT NULL
);

CREATE TABLE live_outcomes (
  pool_address      text NOT NULL REFERENCES live_pools (pool_address) ON DELETE CASCADE,
  rule_version      text        NOT NULL,
  rule_code         integer     NOT NULL,
  horizon_days      integer     NOT NULL,
  label             text        NOT NULL CHECK (label IN ('RUG', 'RUN')),
  p0                double precision NOT NULL,
  p_end             double precision NOT NULL,
  ratio             double precision NOT NULL,
  daily_volumes     jsonb       NOT NULL,
  price_hit         boolean     NOT NULL,
  volume_hit        boolean     NOT NULL,
  horizon_ts        bigint      NOT NULL,
  series            jsonb       NOT NULL,   -- hourly candles [ts,o,h,l,c,v] from T0 to the horizon, for the reveal chart
  source_endpoint   text        NOT NULL,
  source_fetched_at timestamptz NOT NULL,
  computed_at       timestamptz NOT NULL,
  PRIMARY KEY (pool_address, rule_version)
);

-- Worker bookkeeping (last WebSocket event, last poll) for gap filling after a restart.
CREATE TABLE live_state (
  key        text PRIMARY KEY,
  value      jsonb       NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Where a card came from. Historical cards are built by `data:build`; live cards are promoted at
-- the T0+7d settle and never rebuilt by it (it only reads `pools`).
ALTER TABLE cards ADD COLUMN origin text NOT NULL DEFAULT 'historical'
  CHECK (origin IN ('historical', 'live'));
