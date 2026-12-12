-- Card sets (Practice / Quick / Royale) and their Merkle leaves. Not published onchain yet.
-- Salts are HMAC-SHA256(SALT_MASTER_KEY, set_id u32 LE || leaf_index u32 LE) and stay backend-only.
CREATE TABLE card_sets (
  set_id        integer PRIMARY KEY,
  kind          text        NOT NULL CHECK (kind IN ('practice', 'quick', 'royale')),
  rule_version  text        NOT NULL,
  rule_code     integer     NOT NULL,
  seed          text        NOT NULL,
  leaf_count    integer     NOT NULL,
  depth         integer     NOT NULL,
  n_rug         integer     NOT NULL,
  n_run         integer     NOT NULL,
  merkle_root   text        NOT NULL,      -- hex
  params        jsonb       NOT NULL,
  published_tx  text,                      -- set when published through @beagly/client
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE card_set_leaves (
  set_id          integer NOT NULL REFERENCES card_sets (set_id) ON DELETE CASCADE,
  leaf_index      integer NOT NULL,
  pool_address    text    NOT NULL REFERENCES cards (pool_address),
  outcome         smallint NOT NULL CHECK (outcome IN (0, 1)),  -- 1 = RUG
  snapshot_sha256 text    NOT NULL,
  meta_hash       text    NOT NULL,
  salt            text    NOT NULL,
  leaf_hash       text    NOT NULL,
  proof           jsonb   NOT NULL,        -- hex siblings, bottom up
  PRIMARY KEY (set_id, leaf_index)
);
-- A card belongs to at most one set, so Practice, Quick and Royale never share a card.
CREATE UNIQUE INDEX card_set_leaves_pool_idx ON card_set_leaves (pool_address);
