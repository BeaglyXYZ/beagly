CREATE TABLE sponsored_deposits (
  id              bigserial PRIMARY KEY,
  wallet          text           NOT NULL,
  ip              text           NOT NULL,
  player_account  text           NOT NULL,
  amount          numeric(20, 0) NOT NULL CHECK (amount > 0),
  creates_account boolean        NOT NULL,
  signature       text           NOT NULL UNIQUE,
  status          text           NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed', 'unknown', 'rejected')),
  created_at      bigint         NOT NULL,
  -- Upper bound of the tx blockhash's last valid block height: after it, a tx not seen never lands.
  last_valid_block_height bigint NOT NULL
);
CREATE UNIQUE INDEX sponsored_deposits_one_creation ON sponsored_deposits (wallet)
  WHERE creates_account AND status IN ('pending', 'confirmed', 'unknown');
CREATE INDEX sponsored_deposits_wallet_idx ON sponsored_deposits (wallet, created_at);
CREATE INDEX sponsored_deposits_ip_idx ON sponsored_deposits (ip, created_at);
