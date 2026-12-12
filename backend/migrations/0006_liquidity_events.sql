-- LP remove events for PumpSwap and Meteora DAMM v2 pools (the only DEXes tracked, since May 2026).
-- Events newer than T0+30d are not kept (they are "today" and outside every horizon).
CREATE TABLE liquidity_fetches (
  pool_address    text PRIMARY KEY,
  kind            text        NOT NULL,      -- the kind filter sent ('remove')
  status          integer     NOT NULL,
  pages           integer     NOT NULL,
  covers_t0       boolean     NOT NULL,      -- paging reached T0 or the end: first-24h counts are exact
  oldest_ts       bigint,
  n_events_kept   integer     NOT NULL,
  error           text,
  source_endpoint text        NOT NULL,
  fetched_at      timestamptz NOT NULL
);

CREATE TABLE liquidity_events (
  pool_address    text             NOT NULL,
  event_id        text             NOT NULL,
  ts              bigint           NOT NULL,
  kind            text             NOT NULL,
  base_amount     double precision,
  quote_amount    double precision,
  volume_usd      double precision,
  source_endpoint text             NOT NULL,
  fetched_at      timestamptz      NOT NULL,
  PRIMARY KEY (pool_address, event_id)
);
