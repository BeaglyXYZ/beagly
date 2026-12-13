CREATE INDEX predictions_wallet_idx ON predictions (wallet, settled_at, id);
CREATE INDEX room_players_wallet_idx ON room_players (wallet);
