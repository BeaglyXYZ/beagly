CREATE TABLE faucet_claims (
  id          bigserial PRIMARY KEY,
  wallet      text           NOT NULL,
  ip          text           NOT NULL,
  amount      numeric(20, 0) NOT NULL CHECK (amount > 0),
  signature   text           NOT NULL UNIQUE,
  status      text           NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed', 'unknown')),
  created_at  bigint         NOT NULL
);
CREATE INDEX faucet_claims_wallet_idx ON faucet_claims (wallet, created_at);
CREATE INDEX faucet_claims_ip_idx ON faucet_claims (ip, created_at);
