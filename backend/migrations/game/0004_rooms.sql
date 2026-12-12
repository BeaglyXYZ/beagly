ALTER TABLE rooms ALTER COLUMN room_id TYPE numeric(20, 0);
ALTER TABLE rooms ADD COLUMN closed_at bigint;
ALTER TABLE rooms ADD COLUMN started_at bigint;
CREATE INDEX rooms_active_idx ON rooms (room_address) WHERE closed_at IS NULL;

CREATE TABLE room_picks (
  room_address    text     NOT NULL REFERENCES rooms (room_address) ON DELETE CASCADE,
  draw_id         numeric(20, 0) NOT NULL,
  player_account  text     NOT NULL,
  side            smallint NOT NULL CHECK (side IN (0, 1)),
  salt            text     NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$'),
  commit_tx       text     NOT NULL,
  created_at      bigint   NOT NULL,
  PRIMARY KEY (room_address, draw_id, player_account)
);

CREATE TABLE room_rounds (
  room_address  text     NOT NULL REFERENCES rooms (room_address) ON DELETE CASCADE,
  round         integer  NOT NULL CHECK (round > 0),
  set_id        integer  NOT NULL,
  leaf_index    integer  NOT NULL,
  alive         integer  NOT NULL,
  revealed      integer  NOT NULL,
  picks         integer  NOT NULL,
  settle_tx     text     NOT NULL,
  sent_at       bigint   NOT NULL,
  status        text     NOT NULL CHECK (status IN ('pending', 'confirmed')),
  settled_at    bigint,
  PRIMARY KEY (room_address, round),
  CHECK ((status = 'confirmed') = (settled_at IS NOT NULL))
);
