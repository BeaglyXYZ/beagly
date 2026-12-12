-- Dataset pipeline, core tables: API call ledger, discovery, pools, token info, hourly OHLCV.
-- Every table lives in the schema chosen by the connection's search_path (default `dataset`).
-- Every stored value keeps the endpoint it came from and when it was fetched.

CREATE TABLE api_calls (
  id          bigserial PRIMARY KEY,
  run_id      text        NOT NULL,
  task        text        NOT NULL,          -- discover | ohlcv | token_info | trades | liquidity | live_test ...
  endpoint    text        NOT NULL,          -- path template, e.g. /onchain/networks/solana/pools/{pool}/ohlcv/hour
  path        text        NOT NULL,          -- concrete path + query string, never the key
  status      integer     NOT NULL,          -- HTTP status, 0 for a network error
  ms          integer     NOT NULL,
  credits     integer     NOT NULL,          -- 1 for a successful call, 0 otherwise
  attempt     integer     NOT NULL,
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_calls_run_idx ON api_calls (run_id);
CREATE INDEX api_calls_task_idx ON api_calls (task);

-- One row per megafilter page fetched, so discovery is resumable and never refetches a page.
CREATE TABLE discovery_pages (
  dex             text        NOT NULL,
  window_start    timestamptz NOT NULL,      -- absolute pool_created_at window, [start, end)
  window_end      timestamptz NOT NULL,
  page            integer     NOT NULL,
  hour_min        integer     NOT NULL,      -- the relative params actually sent
  hour_max        integer     NOT NULL,
  status          integer     NOT NULL,
  n_pools         integer     NOT NULL,
  n_kept          integer     NOT NULL,
  source_endpoint text        NOT NULL,
  fetched_at      timestamptz NOT NULL,
  PRIMARY KEY (dex, window_start, page)
);

CREATE TABLE pools (
  pool_address           text PRIMARY KEY,
  dex                    text        NOT NULL,
  base_token             text        NOT NULL,
  quote_token            text        NOT NULL,
  pool_name              text,                 -- real name: never on an unrevealed card
  base_symbol            text,
  quote_symbol           text,
  base_coingecko_coin_id text,
  pool_created_at        timestamptz NOT NULL, -- T0
  launch_week            date        NOT NULL, -- Monday (UTC) of the T0 week, for stratification
  discovery_window_start timestamptz NOT NULL,
  -- Values as of discovery time ("today"). Reveal-only, never on a card.
  now_snapshot           jsonb       NOT NULL,
  source_endpoint        text        NOT NULL,
  fetched_at             timestamptz NOT NULL
);
CREATE INDEX pools_dex_idx ON pools (dex);

-- Token info, fetched only for launchpad pools to follow a graduation to its destination pool.
-- Everything here is a current value: reveal-only.
CREATE TABLE token_info (
  token              text PRIMARY KEY,
  status             integer     NOT NULL,
  launchpad_details  jsonb,
  migrated_pool      text,
  migrated_at        timestamptz,
  source_endpoint    text        NOT NULL,
  fetched_at         timestamptz NOT NULL
);

-- One row per OHLCV request made (also when the response was empty), for idempotency.
CREATE TABLE ohlcv_fetches (
  pool_address     text        NOT NULL,     -- the card's pool
  series_pool      text        NOT NULL,     -- the pool the candles belong to (itself, or the migration destination)
  before_timestamp bigint      NOT NULL,
  status           integer     NOT NULL,
  n_candles        integer     NOT NULL,
  source_endpoint  text        NOT NULL,
  fetched_at       timestamptz NOT NULL,
  PRIMARY KEY (pool_address, series_pool)
);

CREATE TABLE ohlcv_hourly (
  pool_address    text             NOT NULL,
  series_pool     text             NOT NULL,
  ts              bigint           NOT NULL,  -- candle start, unix seconds
  open            double precision NOT NULL,
  high            double precision NOT NULL,
  low             double precision NOT NULL,
  close           double precision NOT NULL,
  volume_usd      double precision NOT NULL,
  source_endpoint text             NOT NULL,
  fetched_at      timestamptz      NOT NULL,
  PRIMARY KEY (pool_address, series_pool, ts)
);
