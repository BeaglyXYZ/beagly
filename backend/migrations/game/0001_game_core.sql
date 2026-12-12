CREATE TABLE players (
  wallet          text PRIMARY KEY,
  player_account  text        NOT NULL UNIQUE,
  first_seen_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE deals (
  deal_address  text PRIMARY KEY,
  wallet        text           NOT NULL REFERENCES players (wallet),
  set_id        integer        NOT NULL,
  seq           bigint         NOT NULL,
  stake         numeric(20, 0) NOT NULL CHECK (stake >= 0),
  cards         integer[]      NOT NULL DEFAULT '{}',
  expires_at    bigint,
  request_tx    text,
  draw_tx       text,
  created_at    timestamptz    NOT NULL DEFAULT now(),
  UNIQUE (wallet, seq)
);

CREATE TABLE rooms (
  room_address    text PRIMARY KEY,
  room_id         bigint         NOT NULL UNIQUE,
  set_id          integer        NOT NULL,
  private         boolean        NOT NULL,
  code_hash       text CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  creator         text           NOT NULL,
  entry           numeric(20, 0) NOT NULL CHECK (entry >= 0),
  max_players     smallint       NOT NULL CHECK (max_players BETWEEN 2 AND 16),
  rounds_max      smallint       NOT NULL CHECK (rounds_max > 0),
  pick_time_secs  integer        NOT NULL CHECK (pick_time_secs > 0),
  starts_at       bigint         NOT NULL,
  status          text           NOT NULL CHECK (status IN ('open', 'running', 'finished', 'cancelled')),
  create_tx       text,
  created_at      timestamptz    NOT NULL DEFAULT now(),
  CHECK (private = (code_hash IS NOT NULL))
);
CREATE INDEX rooms_status_idx ON rooms (status, starts_at);

CREATE TABLE room_players (
  room_address      text           NOT NULL REFERENCES rooms (room_address) ON DELETE CASCADE,
  wallet            text           NOT NULL REFERENCES players (wallet),
  join_tx           text,
  joined_at         bigint         NOT NULL,
  eliminated_round  integer,
  payout            numeric(20, 0),
  PRIMARY KEY (room_address, wallet)
);

CREATE TABLE predictions (
  id            bigserial PRIMARY KEY,
  mode          text           NOT NULL CHECK (mode IN ('quick', 'royale')),
  wallet        text           NOT NULL REFERENCES players (wallet),
  set_id        integer        NOT NULL,
  leaf_index    integer        NOT NULL,
  side          smallint       NOT NULL CHECK (side IN (0, 1)),
  outcome       smallint       NOT NULL CHECK (outcome IN (0, 1)),
  correct       boolean        GENERATED ALWAYS AS (side = outcome) STORED,
  stake         numeric(20, 0) NOT NULL DEFAULT 0 CHECK (stake >= 0),
  payout        numeric(20, 0) NOT NULL DEFAULT 0 CHECK (payout >= 0),
  deal_address  text REFERENCES deals (deal_address),
  room_address  text REFERENCES rooms (room_address),
  round         integer,
  tx            text           NOT NULL,
  settled_at    bigint         NOT NULL,
  UNIQUE (wallet, set_id, leaf_index),
  CHECK ((mode = 'quick') = (deal_address IS NOT NULL)),
  CHECK ((mode = 'royale') = (room_address IS NOT NULL AND round IS NOT NULL))
);
CREATE INDEX predictions_day_idx ON predictions (mode, settled_at);

CREATE TABLE revealed_leaves (
  set_id       integer NOT NULL,
  leaf_index   integer NOT NULL,
  revealed_at  bigint  NOT NULL,
  tx           text    NOT NULL,
  PRIMARY KEY (set_id, leaf_index)
);

CREATE TABLE admin_log (
  id            bigserial PRIMARY KEY,
  admin_wallet  text        NOT NULL,
  action        text        NOT NULL,
  params        jsonb       NOT NULL DEFAULT '{}',
  status        text        NOT NULL CHECK (status IN ('prepared', 'confirmed', 'failed')),
  tx            text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION admin_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_log is append-only';
END $$;
CREATE TRIGGER admin_log_append_only BEFORE UPDATE OR DELETE ON admin_log
  FOR EACH ROW EXECUTE FUNCTION admin_log_append_only();

CREATE VIEW leaderboard AS
  SELECT mode, wallet,
    (to_timestamp(settled_at) AT TIME ZONE 'UTC')::date AS day,
    count(*)::int AS predictions,
    count(*) FILTER (WHERE correct)::int AS correct,
    sum(payout - stake) AS pnl
  FROM predictions
  GROUP BY mode, wallet, day;
