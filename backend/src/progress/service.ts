import type {
  LeaderboardMode,
  LeaderboardResponse,
  ProgressResponse,
  ProgressStats,
} from "@beagly/shared";
import type { Sql } from "../data/db.ts";
import { streaks } from "./streak.ts";

export interface ProgressDeps {
  game: Sql;
  now?: () => number;
  leaderboardTtlMs?: number;
  progressTtlMs?: number;
}

type Row = { predictions?: unknown; correct?: unknown; pnl?: unknown };

const statsOf = (r: Row | undefined): ProgressStats => {
  const predictions = Number(r?.predictions ?? 0);
  const correct = Number(r?.correct ?? 0);
  return {
    points: correct,
    predictions,
    correct,
    accuracy: predictions > 0 ? Math.round((correct / predictions) * 10_000) / 10_000 : null,
    pnl: String(r?.pnl ?? "0"),
  };
};

export const utcDay = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);

function cached<T>(ttlMs: number, max = 5_000) {
  const m = new Map<string, { at: number; v: Promise<T> }>();
  return (key: string, f: () => Promise<T>) => {
    const hit = m.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.v;
    const v = f();
    if (m.size >= max) m.clear();
    m.set(key, { at: Date.now(), v });
    v.catch(() => m.delete(key));
    return v;
  };
}

export function createProgress(deps: ProgressDeps) {
  const { game } = deps;
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const boards = cached<LeaderboardResponse>(deps.leaderboardTtlMs ?? 10_000);
  const players = cached<ProgressResponse>(deps.progressTtlMs ?? 5_000);

  function leaderboard(o: {
    period: "day" | "all";
    mode: LeaderboardMode;
    day?: string;
    limit: number;
  }): Promise<LeaderboardResponse> {
    const day = o.period === "day" ? (o.day ?? utcDay(now())) : null;
    return boards(`${o.period}:${o.mode}:${day}:${o.limit}`, async () => {
      const rows = await game`
        SELECT wallet, sum(predictions)::int AS predictions, sum(correct)::int AS correct,
          coalesce(sum(pnl), 0)::text AS pnl
        FROM leaderboard
        WHERE (${o.mode} = 'all' OR mode = ${o.mode})
          AND (${day}::date IS NULL OR day = ${day}::date)
        GROUP BY wallet
        ORDER BY sum(correct) DESC, coalesce(sum(pnl), 0) DESC, wallet
        LIMIT ${o.limit}`;
      return {
        period: o.period,
        mode: o.mode,
        day,
        rows: rows.map((r, i) => ({ rank: i + 1, wallet: r.wallet as string, ...statsOf(r) })),
        updatedAt: now(),
      };
    });
  }

  const rankCache = cached<Map<string, number>>(deps.leaderboardTtlMs ?? 10_000, 1);
  const ranks = () =>
    rankCache("all", async () => {
      const rows = await game`
        SELECT wallet FROM leaderboard
        GROUP BY wallet
        ORDER BY sum(correct) DESC, coalesce(sum(pnl), 0) DESC, wallet`;
      return new Map(rows.map((r, i) => [r.wallet as string, i + 1]));
    });

  function progress(wallet: string): Promise<ProgressResponse> {
    return players(wallet, async () => {
      const today = utcDay(now());
      const byMode = await game`
        SELECT mode, today, sum(predictions)::int AS predictions,
          sum(correct)::int AS correct, coalesce(sum(pnl), 0)::text AS pnl
        FROM (SELECT *, day = ${today}::date AS today FROM leaderboard WHERE wallet = ${wallet}) l
        GROUP BY mode, today`;
      const sum = (pick: (r: (typeof byMode)[number]) => boolean) => {
        const rows = byMode.filter(pick);
        return statsOf({
          predictions: rows.reduce((a, r) => a + Number(r.predictions), 0),
          correct: rows.reduce((a, r) => a + Number(r.correct), 0),
          pnl: rows.reduce((a, r) => a + BigInt(r.pnl as string), 0n).toString(),
        });
      };
      const picks = await game`
        SELECT correct FROM predictions WHERE wallet = ${wallet} ORDER BY settled_at, id`;
      const [rooms] = await game`
        SELECT count(*)::int AS played,
          count(*) FILTER (WHERE coalesce(rp.payout, 0) > r.entry)::int AS won
        FROM room_players rp JOIN rooms r USING (room_address)
        WHERE rp.wallet = ${wallet} AND r.status = 'finished'`;
      const rank = byMode.length > 0 ? ((await ranks()).get(wallet) ?? null) : null;
      return {
        wallet,
        allTime: sum(() => true),
        today: sum((r) => r.today === true),
        modes: { quick: sum((r) => r.mode === "quick"), royale: sum((r) => r.mode === "royale") },
        streak: streaks(picks.map((p) => p.correct === true)),
        rooms: { played: Number(rooms?.played ?? 0), won: Number(rooms?.won ?? 0) },
        rank,
      };
    });
  }

  return { leaderboard, progress };
}

export type Progress = ReturnType<typeof createProgress>;
