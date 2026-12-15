CREATE TABLE sponsored_sessions (
  id          bigserial PRIMARY KEY,
  wallet      text   NOT NULL,
  ip          text   NOT NULL,
  signature   text   NOT NULL UNIQUE,
  status      text   NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed', 'unknown', 'rejected')),
  created_at  bigint NOT NULL
);
CREATE INDEX sponsored_sessions_wallet_idx ON sponsored_sessions (wallet, created_at);
CREATE INDEX sponsored_sessions_ip_idx ON sponsored_sessions (ip, created_at);
CREATE INDEX sponsored_sessions_created_idx ON sponsored_sessions (created_at);
