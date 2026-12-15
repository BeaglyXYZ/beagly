CREATE TABLE sponsored_withdrawals (
  id          bigserial PRIMARY KEY,
  wallet      text   NOT NULL,
  ip          text   NOT NULL,
  signature   text   NOT NULL UNIQUE,
  status      text   NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed', 'unknown', 'rejected')),
  created_at  bigint NOT NULL
);
CREATE INDEX sponsored_withdrawals_wallet_idx ON sponsored_withdrawals (wallet, created_at);
CREATE INDEX sponsored_withdrawals_ip_idx ON sponsored_withdrawals (ip, created_at);
CREATE INDEX sponsored_withdrawals_created_idx ON sponsored_withdrawals (created_at);
