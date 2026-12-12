ALTER TABLE rooms ADD COLUMN finished_at bigint;
ALTER TABLE rooms ADD CONSTRAINT rooms_finished_at_check
  CHECK ((status = 'finished') = (finished_at IS NOT NULL));

CREATE OR REPLACE VIEW leaderboard AS
  SELECT mode, wallet, day,
    sum(n)::int AS predictions,
    sum(ok)::int AS correct,
    sum(pnl) AS pnl
  FROM (
    SELECT mode, wallet, (to_timestamp(settled_at) AT TIME ZONE 'UTC')::date AS day,
      1 AS n, correct::int AS ok,
      CASE WHEN mode = 'quick' THEN payout - stake ELSE 0 END AS pnl
    FROM predictions
    UNION ALL
    SELECT 'royale', rp.wallet, (to_timestamp(r.finished_at) AT TIME ZONE 'UTC')::date,
      0, 0, coalesce(rp.payout, 0) - r.entry
    FROM room_players rp JOIN rooms r USING (room_address)
    WHERE r.status = 'finished'
  ) x
  GROUP BY mode, wallet, day;
